const express = require("express");
const qr = require("../utils/demoPaymentQr");
const { BookingError } = require("../utils/bookingTime");
const Order = require("../models/Order");
const { getSecret, requireAdmin, requireOrderAccess } = require("../middleware/auth");
const telegram = require("../utils/smartTelegram");
const policy = require("../utils/paymentService");
const finik = require("../utils/finikCheckout");
const { settleFinikWebhook } = require("../utils/finikSettlement");

const router = express.Router();
const projection = "_id channel status payment createdAt";
const noHistory = "_id channel orderType status tableNumber totalAmount deliveryFee deliveryDemo createdAt updatedAt payment.id payment.amount payment.currency payment.provider payment.status payment.expiresAt payment.recipient payment.qrAsset";
const pending = policy.activeOrders;
const manual = "mbank_manual";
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
    ...(payment.provider === "finik" && { retryAvailable: status === "expired" && payment.finikDispatched !== true }),
    ...(payment.provider === manual && { recipient: payment.recipient, qrAvailable: policy.manualEnabled() && status === "pending" && !!payment.qrAsset }),
    ...(history && { history: payment.history ?? [], createdAt: order.createdAt ?? _id.getTimestamp?.() }),
  };
}

const effectiveStatus = {
  $cond: [{ $and: [{ $in: ["$payment.status", ["pending", "review"]] }, { $eq: ["$status", "cancelled"] }] }, "cancelled",
    { $cond: [{ $ne: ["$payment.status", "pending"] }, "$payment.status",
    { $switch: { branches: [
      { case: { $and: [
        { $eq: [{ $type: "$payment.expiresAt" }, "date"] }, { $lte: ["$payment.expiresAt", "$$NOW"] },
      ] }, then: "expired" },
    ], default: "pending" } }] }],
};

function handle(action) {
  return async (req, res) => {
    try { await action(req, res); }
    catch (error) {
      if (error instanceof BookingError) return res.status(error.status).json({ code: error.code });
      if (error?.code === 11000) return res.status(409).json({ code: error.keyPattern?.["payment.history.bankTransaction"] ? "duplicate_payment_transaction" : "conflict" });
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

router.post("/finik/webhook", express.raw({ type: "application/json", limit: "16kb", inflate: false }), handle(async (req, res) => {
  const origin = finik.origins();
  if (!origin || !req.app.get("finikReady")) return res.sendStatus(503);
  if (req.originalUrl.includes("?")) return res.sendStatus(400);
  const result = await settleFinikWebhook(req.headers, req.body, origin.backend.host);
  res.sendStatus(result === "invalid" ? 401 : 200);
}));

router.post("/demo/webhook/:provider", express.raw({ type: "application/json", limit: "8kb", inflate: false }), handle(async (req, res) => {
  const provider = req.params.provider;
  if (!policy.validProvider(provider) || !policy.providers[provider].verifyWebhook) return res.sendStatus(404);
  const event = policy.providers[provider].verifyWebhook(provider, req.body, req.get("X-Payment-Timestamp"),
    req.get("X-Payment-Signature"), process.env.SMART_PAYMENT_DEMO_WEBHOOK_SECRET);
  if (!event) return res.sendStatus(401);
  const match = { "payment.id": event.paymentId, "payment.provider": provider,
    "payment.amount": event.amount, "payment.currency": event.currency };
  const source = sourceStatuses[event.status];
  const now = new Date();
  const update = await policy.transition(Order, {
    ...match, "payment.status": source, "payment.history.eventId": { $ne: event.eventId },
    ...(source === "pending" && { status: { $in: pending } }),
    ...(source === "pending" && event.status !== "expired" && { "payment.expiresAt": { $gt: now } }),
  }, event.status, { eventId: event.eventId, source: "demo" }).select(noHistory);
  if (update) {
    if (["paid", "failed"].includes(event.status)) void telegram.publish("payment." + event.status, update);
    return res.sendStatus(204);
  }
  const replay = await Order.exists({ ...match, "payment.history": { $elemMatch: { eventId: event.eventId, status: event.status } } });
  return res.sendStatus(replay ? 204 : 409);
}));

router.use("/admin/integrations", express.json({ limit: "16kb" }), require("./finikAdminRoutes"));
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
  const settled = await policy.transition(Order, {
    _id: order._id, status: { $in: pending }, "payment.status": "pending", "payment.id": id,
    "payment.provider": provider, "payment.amount": amount, "payment.currency": currency,
    "payment.expiresAt": { $eq: expiresAt, $gt: now },
  }, "paid", { source: "demo_qr" }).select(noHistory);
  if (!settled) return res.sendStatus(410);
  void telegram.publish("payment.paid", settled);
  res.json(qr.publicView(settled.payment));
}));
router.param("id", (req, res, next, id) => validId.test(id) ? next() : res.sendStatus(404));

const requireManual = (_req, res, next) => policy.manualEnabled() ? next() : res.sendStatus(404);

async function sendImage(res, assetId) {
  const bytes = await policy.settings.image(assetId);
  if (!bytes) return res.sendStatus(404);
  res.set("X-Content-Type-Options", "nosniff").type("png").send(bytes);
}

router.get("/options", handle(async (req, res) => {
  const { mode } = await policy.settings.current();
  res.json({ mbankProvider: mode === "manual" ? manual : "mbank", finik: Boolean(req.app.get("finikReady") && await finik.configured()) });
}));

router.post("/orders/:id/finik", requireOrderAccess, handle(async (req, res) => {
  if (req.auth.role !== "customer" || !req.app.get("finikReady")) return res.sendStatus(403);
  res.json({ url: await finik.start(req.params.id) });
}));

router.get("/admin/settings", requireManual, requireAdmin, handle(async (_req, res) => {
  res.json(policy.settings.view(await policy.settings.current()));
}));
router.put("/admin/settings", requireManual, requireAdmin, handle(async (req, res) => {
  res.json(await policy.settings.update(req.body, req.auth.sub));
}));
router.get("/admin/settings/image", requireManual, requireAdmin, handle(async (_req, res) => {
  await sendImage(res, (await policy.settings.current()).assetId);
}));
const parseImage = express.raw({ type: "application/octet-stream", limit: "512kb", inflate: false });
router.put("/admin/settings/image", requireManual, requireAdmin, (req, res, next) => {
  parseImage(req, res, error => {
    if (!error) return next();
    res.status(error.status === 413 ? 413 : 400).json({ code: "invalid_payment_image" });
  });
},
  handle(async (req, res) => res.json(await policy.settings.upload(req.body, req.auth.sub))));
router.delete("/admin/settings/image", requireManual, requireAdmin, handle(async (req, res) => {
  res.json(await policy.settings.remove(req.auth.sub));
}));

router.get("/orders/:id/manual-qr", requireManual, requireOrderAccess, handle(async (req, res) => {
  const order = await Order.findById(req.params.id).select(noHistory);
  if (!order || order.payment?.provider !== manual || policy.effectiveStatus(order.payment, order.status) !== "pending") {
    return res.sendStatus(404);
  }
  await sendImage(res, order.payment.qrAsset);
}));

router.post("/orders/:id/report", requireManual, requireOrderAccess, handle(async (req, res) => {
  const order = await policy.manualReport(Order, req.params.id).select(noHistory);
  if (order) {
    void telegram.publish("payment.review", order);
    return res.json(view(order));
  }
  const current = await Order.findOne({ _id: req.params.id, "payment.provider": manual }).select(noHistory);
  if (!current || policy.effectiveStatus(current.payment, current.status) !== "review") return res.sendStatus(409);
  res.json(view(current));
}));

router.post("/admin/:id/decision", requireManual, requireAdmin, handle(async (req, res) => {
  const order = await policy.manualDecision(Order, req.params.id, req.body, req.auth.sub).select(noHistory);
  if (!order) return res.sendStatus(409);
  if (order.payment.status === "paid") await req.app.get("customerTelegram")?.publish("payment.paid", order);
  void telegram.publish(order.payment.status === "paid" ? "payment.paid" : "payment.rejected", order);
  res.json(view(order));
}));

router.get("/admin", requireAdmin, handle(async (req, res) => {
  const page = Number(req.query.page ?? 0);
  if (!Number.isSafeInteger(page) || page < 0 || page > 10000) return res.sendStatus(400);
  const match = { "payment.id": { $exists: true } };
  const { provider, status, channel, sort, search } = req.query;
  const includeSummary = req.query.summary !== "false";
  const conditions = [];
  if (typeof provider === "string" && Object.hasOwn(policy.providers, provider)) {
    conditions.push({ "payment.provider": provider === "mbank" ? { $in: ["mbank", manual] } : provider });
  }
  if (policy.statuses.includes(status)) conditions.push({ $expr: { $eq: [effectiveStatus, status] } });
  if (channel === "qr") conditions.push({ channel: { $nin: ["pickup", "delivery"] } });
  if (["pickup", "delivery"].includes(channel)) conditions.push({ channel });
  if (typeof search === "string" && search.trim()) {
    const term = search.trim().slice(0, 80).replace(/^#/, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const query = new RegExp(term, "i");
    conditions.push({ $or: [
      { "payment.id": query },
      { $expr: { $regexMatch: { input: { $toString: "$_id" }, regex: query } } },
    ] });
  }
  const sorts = {
    newest: { createdAt: -1, _id: -1 }, oldest: { createdAt: 1, _id: 1 },
    highest: { "payment.amount": -1, _id: -1 }, lowest: { "payment.amount": 1, _id: -1 },
  };
  const orderBy = typeof sort === "string" && Object.hasOwn(sorts, sort) ? sorts[sort] : { _id: -1 };
  const filtered = conditions.length ? { ...match, $and: conditions } : match;
  const [orders, totals, daily] = await Promise.all([
    Order.find(filtered).select(projection).sort(orderBy).skip(page * 50).limit(51).lean(),
    includeSummary ? Order.aggregate([{ $match: match }, { $group: {
      _id: { status: effectiveStatus, provider: "$payment.provider" },
      count: { $sum: 1 }, amount: { $sum: "$payment.amount" },
    } }]) : [],
    includeSummary ? Order.aggregate([
      { $match: { ...match, "payment.status": "paid" } },
      { $project: {
        amount: "$payment.amount", provider: "$payment.provider",
        paidAt: { $max: { $map: {
          input: { $filter: { input: { $ifNull: ["$payment.history", []] }, as: "event", cond: { $eq: ["$$event.status", "paid"] } } },
          as: "event", in: "$$event.at",
        } } },
      } },
      { $match: { paidAt: { $gte: new Date(Date.now() - 30 * 86400000) } } },
      { $group: {
        _id: { day: { $dateToString: { date: "$paidAt", format: "%Y-%m-%d", timezone: "Asia/Bishkek" } }, provider: "$provider" },
        amount: { $sum: "$amount" },
      } },
    ]) : [],
  ]);
  const markDemo = bucket => ({ ...bucket, demo: policy.providers[bucket._id.provider]?.demo === true });
  res.json({ payments: orders.slice(0, 50).map(order => view(order, true)),
    totals: totals.map(markDemo), daily: daily.map(markDemo), next: orders.length > 50 });
}));

router.post("/admin/:id/cash", requireAdmin, handle(async (req, res) => {
  const match = { _id: req.params.id, "payment.provider": "cash" };
  const order = await policy.transition(Order, { ...match, status: { $in: pending }, "payment.status": "pending" },
    "paid", { source: "staff", actor: req.auth.sub }, "paid").select(noHistory);
  if (order) {
    await req.app.get("customerTelegram")?.publish("payment.paid", order);
    void telegram.publish("payment.paid", order);
    return res.json(view(order));
  }
  const alreadyPaid = await Order.findOne({ ...match, "payment.status": "paid" }).select(noHistory);
  return alreadyPaid ? res.json(view(alreadyPaid)) : res.sendStatus(409);
}));

router.get("/orders/:id", requireOrderAccess, handle(async (req, res) => {
  const order = await Order.findById(req.params.id).select(noHistory + " payment.finikDispatched payment.finikUrl");
  if (!order?.payment?.id) return res.sendStatus(404);
  const payment = view(order);
  if (payment.status === "pending" && qr.providers.includes(payment.provider) && payment.expiresAt) {
    payment.qrToken = qr.issue(order.payment, getSecret());
  }
  if (payment.status === "pending" && payment.provider === "finik" && req.auth.role === "customer" && order.payment.finikUrl) {
    payment.url = order.payment.finikUrl;
  }
  res.json(payment);
}));

router.put("/orders/:id/provider", requireOrderAccess, handle(async (req, res) => {
  const { provider } = req.body || {};
  if (!policy.checkoutProviders.includes(provider)) return res.sendStatus(400);
  if (provider === "mbank" && (await policy.settings.current()).mode === "manual") return res.sendStatus(409);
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
  if (policy.manualEnabled()) await Order.collection.createIndex({ "payment.history.bankTransaction": 1 }, {
    unique: true, partialFilterExpression: { "payment.history.bankTransaction": { $exists: true } },
  });
  await Order.collection.createIndex({ qrPaymentRequest: 1 }, { unique: true, sparse: true });
  await Order.collection.createIndex({ "payment.id": 1 }, { unique: true, sparse: true });
  await Order.collection.createIndex({ "payment.history.eventId": 1 }, {
    unique: true, partialFilterExpression: { "payment.history.eventId": { $exists: true } },
  });
}

module.exports = router;
module.exports.initializePayments = initializePayments;
