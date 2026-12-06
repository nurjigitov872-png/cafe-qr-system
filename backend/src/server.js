// Validate before importing database/Telegram/push modules or opening a listener.
const { initializeEnvironment } = require("./config/environment");
const { diagnostic } = require("./config/environmentDiagnostic");
function main() {
  let config;
  try { config = initializeEnvironment(); }
  catch (error) {
    console.error(diagnostic(error));
    process.exitCode = 1;
    return;
  }
  startServer(config);
}
function startServer(config) {
  const express = require("express");
  const mongoose = require("mongoose");
  const cors = require("cors");
  const http = require("http");
  const { Server } = require("socket.io");
  const { checkTelegramConfig } = require("./utils/telegram");
  if (config.appEnv !== "staging" || !require("./utils/smartTelegram").enabled()) checkTelegramConfig();

  // Optional process-local DNS for Atlas SRV lookups; does not change Windows DNS.
  const mongoDnsServers = String(process.env.MONGO_DNS_SERVERS || "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  if (mongoDnsServers.length) {
    try {
      require("node:dns").setServers(mongoDnsServers);
    } catch {
      console.error("MongoDB configuration error: invalid MONGO_DNS_SERVERS.");
      process.exit(1);
    }
  }


  const productRoutes = require("./routes/productRoutes");
  const orderRoutes = require("./routes/orderRoutes");
  const authRoutes = require("./routes/authRoutes");
  const waiterCallRoutes = require("./routes/waiterCallRoutes");

  const { getSecret } = require("./middleware/auth");
  try { getSecret(); } catch {
    console.error("JWT_SECRET is required; backend startup refused.");
    process.exit(1);
  }

  const app = express();
  const server = http.createServer(app);

  const allowedOrigins = config.allowedOrigins;

  app.use(
    cors({
      origin: function (origin, callback) {
        if (!origin) return callback(null, true);

        if (allowedOrigins.includes(origin)) {
          return callback(null, true);
        }

        return callback(new Error("CORS not allowed"));
      },
      credentials: true,
    })
  );

  const paymentsEnabled = config.appEnv === "staging" && require("./utils/paymentPolicy").enabled();
  if (paymentsEnabled) app.use("/api/payments", require("./routes/paymentRoutes"));
  const smartTelegram = config.appEnv === "staging" ? require("./utils/smartTelegram") : null;
  if (smartTelegram?.enabled()) app.use("/api/smart-telegram", require("./routes/smartTelegramRoutes"));
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  const customerConfig = config.appEnv === "staging" && process.env.CUSTOMER_TELEGRAM_ENABLED === "true"
    ? require("./config/customerTelegram").customerTelegramConfig(process.env, allowedOrigins) : null;
  const customerTelegram = customerConfig ? require("./utils/customerTelegram").createCustomerTelegram(customerConfig) : null;
  if (customerTelegram) {
    app.use("/api/customer-telegram", (req, res, next) => app.get("customerTelegram") ? next() : res.sendStatus(503), customerTelegram.router);
    app.post(["/api/orders", "/api/checkout/pickup", "/api/delivery/orders", "/api/reservations", "/api/reservations/waiting-list"], customerTelegram.identity);
    app.get("/api/reservations/telegram/current", customerTelegram.identity);
  }

  const io = new Server(server, {
    cors: {
      origin: allowedOrigins,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
      credentials: true,
    },
  });

  const { socketAuth, connectSocket } = require("./utils/notificationPolicy");
  const { createNotifications } = require("./utils/notifications");
  io.use(socketAuth);
  app.set("notifications", createNotifications(io));
  app.set("io", io);

  app.get("/", (req, res) => {
    res.json({
      success: true,
      message: "Cafe QR backend is running",
    });
  });

  app.use("/api/notifications", require("./routes/notificationRoutes"));
  app.use("/api/auth", authRoutes);
  app.use("/api/products", productRoutes);
  app.use("/api/orders", orderRoutes);
  app.use("/api/waiter-calls", waiterCallRoutes);
  const deliveryActive = config.appEnv === "staging" && process.env.DELIVERY_ENABLED === "true";
  if (deliveryActive) app.use("/api/delivery", require("./routes/deliveryRoutes"));
  const pickupActive = config.appEnv === "staging" && process.env.PICKUP_ENABLED === "true";
  if (pickupActive) app.use("/api/checkout/pickup", require("./routes/pickupRoutes"));
  const reservationsEnabled = config.appEnv === "staging" && process.env.RESERVATIONS_ENABLED === "true";
  if (reservationsEnabled) app.use("/api/reservations", require("./routes/reservationRoutes"));

  io.on("connection", connectSocket);

  const PORT = config.port;

  mongoose
    .connect(config.mongoUri, { serverSelectionTimeoutMS: 15000 })
    .then(async () => {
      console.log("MongoDB connected");

      if (reservationsEnabled) {
        try {
          const reservations = require("./utils/reservations");
          await reservations.initializeReservations();
          await reservations.maintainReservations();
          app.set("reservationsReady", true);
        } catch {
          console.warn("Reservations unavailable. Check the contact key, MongoDB transactions and indexes.");
        }
      }

      if (pickupActive) {
        try {
          await require("./utils/pickup").initializePickup();
          app.set("pickupReady", true);
        } catch {
          console.warn("Pickup unavailable. Check the pickup contact key and MongoDB indexes.");
        }
      }

      if (deliveryActive) {
        try {
          await require("./utils/delivery").initializeDelivery();
          app.set("deliveryReady", true);
        } catch {
          console.warn("Delivery unavailable. Check the contact key, indexes and MongoDB transactions.");
        }
      }

      if (paymentsEnabled) {
        try {
          await require("./routes/paymentRoutes").initializePayments();
          app.set("paymentsReady", true);
        } catch {
          console.warn("Smart payments unavailable. Check MongoDB payment indexes.");
        }
        if (app.get("paymentsReady")) {
          try { await require("./utils/finikWorker").startFinikWorker(app); }
          catch { console.warn("Finik unavailable. Check staging configuration and MongoDB transactions."); }
        }
      }

      if (smartTelegram?.enabled()) {
        try { await smartTelegram.start(); }
        catch { console.warn("[Smart Telegram] Could not start queue worker."); }
      }

      if (customerTelegram) {
        try {
          await customerTelegram.start();
          app.set("customerTelegram", customerTelegram);
        } catch {
          console.warn("Customer Telegram unavailable. Check MongoDB indexes.");
        }
      }

      server.listen(PORT, config.host, () => {
        console.log(`Server running on port ${PORT}`);
      });
    })
    .catch((err) => {
      // Raw driver errors may contain connection details. Log fixed guidance only.
      const dnsFailure = ["querySrv", "queryTxt"].includes(err.syscall);
      const authFailure = err.code === 18;
      console.error(
        "MongoDB connection failed:",
        dnsFailure
          ? "DNS lookup failed. Check MONGO_DNS_SERVERS and the Atlas hostname."
          : authFailure
            ? "Authentication failed. Check database credentials privately."
            : "Check database availability, network access, and Atlas IP Access List."
      );
      process.exit(1);
    });
}
if (require.main === module) main();
module.exports = { main };
