const { randomUUID } = require("node:crypto");
const Order = require("../models/Order");
const { origins, markReady } = require("./finikCheckout");

async function startFinikWorker(app) {
  if (!origins()) return;
  const topology = await Order.db.db.admin().command({ hello: 1 });
  if (!topology.setName && topology.msg !== "isdbgrid") throw new Error("Finik requires MongoDB transactions");
  const outbox = Order.db.collection("finik_order_outbox");
  const events = Order.db.collection("finik_webhook_events");
  await outbox.createIndex({ status: 1, nextAttemptAt: 1 });
  await events.createIndex({ receivedAt: -1 });
  await Order.db.collection("finik_settings").createIndex({ updatedAt: -1 });
  await Order.db.collection("finik_test_payments").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 86400 });
  await Order.collection.createIndex({ "payment.provider": 1, "payment.status": 1, "payment.expiresAt": 1 });
  let running = false;
  async function tick() {
    if (running) return;
    running = true;
    try {
      const now = new Date();
      await Order.updateMany({
        status: "awaiting_payment", "payment.provider": "finik", "payment.status": "pending", "payment.expiresAt": { $lte: now },
      }, { $set: { status: "payment_expired", "payment.status": "expired" } });
      for (let count = 0; count < 20; count++) {
        const lease = randomUUID();
        const event = await outbox.findOneAndUpdate({
          status: { $in: ["queued", "sending"] }, nextAttemptAt: { $lte: now },
        }, { $set: { status: "sending", lease, nextAttemptAt: new Date(Date.now() + 30_000) } },
        { returnDocument: "after", sort: { nextAttemptAt: 1 } });
        if (!event) break;
        const order = await Order.findOne({ _id: event.orderId, "payment.provider": "finik", "payment.status": "paid" });
        if (order && order.status !== "cancelled") {
          const audiences = order.channel ? ["admin", "kitchen"] : ["admin", "kitchen", "waiter"];
          app.get("io")?.to(audiences).emit("order:new", order);
          app.get("io")?.to("order:" + order._id).emit("order:updated", { orderId: String(order._id) });
          if (order.channel === "delivery") app.get("io")?.to("admin").emit("delivery:updated", { orderId: String(order._id) });
        }
        await outbox.updateOne({ _id: event._id, lease }, { $set: { status: "done", deliveredAt: new Date() },
          $unset: { lease: "", nextAttemptAt: "" } });
      }
    } catch { console.warn("Finik outbox processing failed."); }
    finally { running = false; }
  }
  const timer = setInterval(tick, 3000);
  timer.unref();
  app.set("finikReady", true);
  markReady();
  void tick();
  return () => clearInterval(timer);
}

module.exports = { startFinikWorker };
