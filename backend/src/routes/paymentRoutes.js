const express = require("express");
const qr = require("../utils/demoPaymentQr");
const Order = require("../models/Order");
const { getSecret, requireAdmin, requireOrderAccess } = require("../middleware/auth");
const telegram = require("../utils/smartTelegram");
const policy = require("../utils/paymentPolicy");

const router = express.Router();
const projection = "_id channel status payment";
const noHistory = "_id channel status payment.id payment.amount payment.currency payment.provider payment.status payment.expiresAt";
const pending = ["pending", "preparing", "ready", "served"];
const validId = /^[a-f0-9]{24}$/i;
const sourceStatuses = { paid: "pending", failed: "pending", expired: "pending", cancelled: "pending", refunded: "paid" };

function view(order, history = false) {
  const { payment, channel, _id } = order;
  const status = policy.effectiveStatus(payment, order.status);
  return {
    orderId: _id, channel: channel || "qr", id: payment.id, amount: payment.amount,
    currency: payment.currency, provider: payment.provider, status,
    demo: policy.providers[payment.provider].demo, expiresAt: payment.expiresAt,
    orderCancelled: order.status === "cancelled",
    ...(history && { history: payment.history }),
  };
}

const effectiveStatus = {
  $cond: [{ $ne: ["$payment.status", "pending"] }, "$payment.status",
    { $switch: { branches: [
      { case: { $eq: ["$status", "cancelled"] }, then: "cancelled" },
      { case: { $and: [
        { $eq: [{ $type: "$payment.expiresAt" }, "date"] }, { $lte: ["$payment.expiresAt", "$$NOW"] },
      ] }, then: "expired" },
    ], default: "pending" } }],
};

function handle(action) {
  return async (req, res) => {
    try { await action(req, res); }
    catch (error) {
      if (error?.code === 11000) return res.sendStatus(409);
      console.warn("Smart payment request failed.");
      res.status(500).json({ code: "unavailable" });
    }
  };
}

router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  if (!policy.enabled()) return res.sendStatus(404);
  if (!req.app.get("paymentsReady")) return res.sendStatus(503);
  next();
});

router.post("/demo/webhook/:provider", express.raw({ type: "application/json", limit: "8kb", inflate: false }), handle(async (req, res) => {
  const provider = req.params.provider;
  if (!policy.validProvider(provider) || !policy.providers[provider].demo) return res.sendStatus(404);
  const event = policy.providers[provider].verifyWebhook(provider, req.body, req.get("X-Payment-Timestamp"),
    req.get("X-Payment-Signature"), process.env.SMART_PAYMENT_DEMO_WEBHOOK_SECRET);
  if (!event) return res.sendStatus(401);
  const match = { "payment.id": event.paymentId, "payment.provider": provider,
    "payment.amount": event.amount, "payment.currency": event.currency };
  const source = sourceStatuses[event.status];
  const now = new Date();
  const update = await Order.findOneAndUpdate({
    ...match, "payment.status": source, "payment.history.eventId": { $ne: event.eventId },
    ...(source === "pending" && { status: { $in: pending } }),
    ...(source === "pending" && event.status !== "expired" && { "payment.expiresAt": { $gt: now } }),
  }, {
    $set: { "payment.status": event.status },
    $push: { "payment.history": { eventId: event.eventId, status: event.status, at: now, source: "demo" } },
  }, { new: true }).select(noHistory);
  if (update) {
    if (event.status === "paid") void telegram.publish("payment.paid", update);
    return res.sendStatus(204);
  }
  const replay = await Order.exists({ ...match, "payment.history": { $elemMatch: { eventId: event.eventId, status: event.status } } });
  return res.sendStatus(replay ? 204 : 409);
}));

router.use(express.json({ limit: "8kb" }));
router.use("/demo/qr", (_req, res, next) => {
  res.set("Referrer-Policy", "no-referrer");
  next();
});

async function qrOrder(req, res) {
  const token = qr.parse(req.get("Authorization"));
  if (!token) {
    res.sendStatus(401);
    return null;
  }
  const order = await Order.findOne({ "payment.id": token.id, "payment.provider": { $in: qr.providers } }).select(noHistory);
  if (!order || !qr.verify(token, order.payment, getSecret())) {
    res.sendStatus(401);
    return null;
  }
  if (policy.effectiveStatus(order.payment, order.status) !== "pending") {
    res.sendStatus(410);
    return null;
  }
  return order;
}

router.get("/demo/qr", handle(async (req, res) => {
  const order = await qrOrder(req, res);
  if (order) res.json(qr.publicView(order.payment));
}));

router.post("/demo/qr", handle(async (req, res) => {
  const order = await qrOrder(req, res);
  if (!order) return;
  const now = new Date();
  const { id, provider, amount, currency, expiresAt } = order.payment;
  const settled = await Order.findOneAndUpdate({
    _id: order._id, status: { $in: pending }, "payment.status": "pending", "payment.id": id,
    "payment.provider": provider, "payment.amount": amount, "payment.currency": currency,
    "payment.expiresAt": { $eq: expiresAt, $gt: now },
  }, {
    $set: { "payment.status": "paid" },
    $push: { "payment.history": { status: "paid", at: now, source: "demo_qr" } },
  }, { new: true }).select(noHistory);
  if (!settled) return res.sendStatus(410);
  void telegram.publish("payment.paid", settled);
  res.json(qr.publicView(settled.payment));
}));
router.param("id", (req, res, next, id) => validId.test(id) ? next() : res.sendStatus(404));

router.get("/admin", requireAdmin, handle(async (req, res) => {
  const page = Number(req.query.page ?? 0);
  if (!Number.isSafeInteger(page) || page < 0 || page > 10000) return res.sendStatus(400);
  const match = { "payment.id": { $exists: true } };
  const [orders, totals] = await Promise.all([
    Order.find(match).select(projection).sort({ _id: -1 }).skip(page * 50).limit(51).lean(),
    Order.aggregate([{ $match: match }, { $group: {
      _id: { status: effectiveStatus, provider: "$payment.provider" },
      count: { $sum: 1 }, amount: { $sum: "$payment.amount" },
    } }]),
  ]);
  res.json({ payments: orders.slice(0, 50).map(order => view(order, true)), totals, next: orders.length > 50 });
}));

router.post("/admin/:id/cash", requireAdmin, handle(async (req, res) => {
  const match = { _id: req.params.id, "payment.provider": "cash" };
  const order = await Order.findOneAndUpdate({ ...match, status: { $in: pending }, "payment.status": "pending" }, {
    $set: { "payment.status": "paid", paymentStatus: "paid" },
    $push: { "payment.history": { status: "paid", at: new Date(), source: "staff", actor: req.auth.sub } },
  }, { new: true }).select(noHistory);
  if (order) {
    void telegram.publish("payment.paid", order);
    return res.json(view(order));
  }
  const alreadyPaid = await Order.findOne({ ...match, "payment.status": "paid" }).select(noHistory);
  return alreadyPaid ? res.json(view(alreadyPaid)) : res.sendStatus(409);
}));

router.get("/orders/:id", requireOrderAccess, handle(async (req, res) => {
  const order = await Order.findById(req.params.id).select(noHistory);
  if (!order?.payment?.id) return res.sendStatus(404);
  const payment = view(order);
  if (payment.status === "pending" && qr.providers.includes(payment.provider) && payment.expiresAt) {
    payment.qrToken = qr.issue(order.payment, getSecret());
  }
  res.json(payment);
}));

router.put("/orders/:id/provider", requireOrderAccess, handle(async (req, res) => {
  const { provider } = req.body || {};
  if (!policy.checkoutProviders.includes(provider)) return res.sendStatus(400);
  const match = { _id: req.params.id, "payment.id": { $exists: true } };
  // Lock the choice on its first change to prevent stale provider events from being accepted.
  const order = await Order.findOneAndUpdate({
    ...match, status: { $in: pending }, "payment.provider": "cash", "payment.status": "pending",
    "payment.providerLocked": { $ne: true },
  }, { $set: {
    "payment.provider": provider, "payment.providerLocked": true,
    ...(policy.providers[provider].demo && { "payment.expiresAt": new Date(Date.now() + policy.demoLifetime) }),
    paymentMethod: provider === "cash" ? "cash" : "online",
  } }, { new: true }).select(noHistory);
  if (order) return res.json(view(order));
  const same = await Order.findOne({ ...match, "payment.provider": provider }).select(noHistory);
  return same ? res.json(view(same)) : res.sendStatus(409);
}));

async function initializePayments() {
  await Order.collection.createIndex({ qrPaymentRequest: 1 }, { unique: true, sparse: true });
  await Order.collection.createIndex({ "payment.id": 1 }, { unique: true, sparse: true });
  await Order.collection.createIndex({ "payment.history.eventId": 1 }, {
    unique: true, partialFilterExpression: { "payment.history.eventId": { $exists: true } },
  });
}

module.exports = router;
module.exports.initializePayments = initializePayments;
