const express = require("express");
const bcrypt = require("bcryptjs");
const { randomUUID } = require("node:crypto");
const Order = require("../models/Order");
const { requireAdmin } = require("../middleware/auth");
const { createFinikPayment } = require("../utils/finikWebSdk");
const { encryptCredentials } = require("../utils/finikCredentials");
const finik = require("../utils/finikCheckout");

const router = express.Router();
let nextAuthorization = 0;
router.use(requireAdmin, (req, res, next) => {
  if (req.auth.sub !== process.env.FINIK_SUPER_ADMIN_USERNAME) return res.sendStatus(403);
  if (!req.app.get("finikReady")) return res.sendStatus(503);
  next();
});

function handle(action) {
  return async (req, res) => {
    try { await action(req, res); }
    catch {
      console.warn("Finik integration center operation failed.");
      res.sendStatus(502);
    }
  };
}

async function reauthorize(req, res, next) {
  const password = req.body?.password;
  const hash = process.env.FINIK_SUPER_ADMIN_PASSWORD_HASH;
  if (typeof password !== "string" || !password || Buffer.byteLength(password) > 72 ||
      !/^\$2[aby]\$(1[01234])\$[./A-Za-z0-9]{53}$/.test(hash || "")) return res.sendStatus(403);
  if (Date.now() < nextAuthorization) return res.sendStatus(429);
  nextAuthorization = Date.now() + 1500;
  if (!await bcrypt.compare(password, hash)) return res.sendStatus(403);
  next();
}

router.get("/", handle(async (req, res) => {
  const page = req.query.page === undefined ? 0 : Number(req.query.page);
  if (!Number.isSafeInteger(page) || page < 0 || page > 2000) return res.sendStatus(400);
  const skip = page * 50;
  const match = { "payment.provider": "finik" };
  const [settings, events, orders, totals, usable] = await Promise.all([
    finik.settings().findOne({ _id: "beta" }, { projection: { encrypted: 0 } }),
    Order.db.collection("finik_webhook_events").find({}).sort({ receivedAt: -1, _id: -1 }).skip(skip).limit(51).toArray(),
    Order.find(match).select("status channel payment.id payment.status payment.amount payment.currency payment.expiresAt updatedAt")
      .sort({ updatedAt: -1, _id: -1 }).skip(skip).limit(51).lean(),
    Order.aggregate([{ $match: match }, { $group: { _id: "$payment.status", count: { $sum: 1 }, amount: { $sum: "$payment.amount" } } }]),
    finik.configured(false),
  ]);
  res.json({ enabled: settings?.enabled === true && Boolean(usable), configured: Boolean(usable),
    options: settings?.options, updatedAt: settings?.updatedAt, events: events.slice(0, 50), orders: orders.slice(0, 50),
    totals, next: events.length > 50 || orders.length > 50 });
}));

router.put("/credentials", reauthorize, handle(async (req, res) => {
  const values = req.body?.credentials || {};
  let encrypted;
  try { encrypted = encryptCredentials(values); } catch { return res.sendStatus(400); }
  const options = {
    FINIK_API_URL: values.FINIK_API_URL, FINIK_CREATE_API_MODE: values.FINIK_CREATE_API_MODE,
    FINIK_PLATFORM_MANAGED_MERCHANTS: values.FINIK_PLATFORM_MANAGED_MERCHANTS,
    FINIK_WEBHOOK_SIGNATURE_HEADER: values.FINIK_WEBHOOK_SIGNATURE_HEADER,
  };
  await finik.settings().updateOne({ _id: "beta" }, { $set: { encrypted, options, enabled: false, updatedAt: new Date() } }, { upsert: true });
  res.sendStatus(204);
}));

router.put("/enabled", reauthorize, handle(async (req, res) => {
  if (typeof req.body.enabled !== "boolean") return res.sendStatus(400);
  if (req.body.enabled && !await finik.configured(false)) return res.sendStatus(409);
  await finik.settings().updateOne({ _id: "beta", encrypted: { $exists: true } }, { $set: { enabled: req.body.enabled, updatedAt: new Date() } });
  res.sendStatus(204);
}));

router.post("/test", reauthorize, handle(async (_req, res) => {
  const credentials = await finik.configured(false);
  if (!credentials) return res.sendStatus(409);
  const { backend, frontend } = finik.origins();
  const id = randomUUID();
  const expiresAt = Date.now() + finik.lifetime;
  await Order.db.collection("finik_test_payments").insertOne({ _id: id, expiresAt: new Date(expiresAt), amount: 100 });
  const url = await createFinikPayment(credentials, { id, amount: 100, currency: "KGS", expiresAt }, {
    webhook: new URL("/api/payments/finik/webhook", backend).href,
    redirect: new URL("/admin/payment-integrations", frontend).href,
  });
  res.json({ url, paymentId: id });
}));

module.exports = router;
