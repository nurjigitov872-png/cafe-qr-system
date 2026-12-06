const express = require("express");
const telegram = require("../utils/smartTelegram");
const { publishFulfillableOrder, fulfillmentFilter } = require("../utils/finikFulfillment");
const bcrypt = require("bcryptjs");
const crypto = require("node:crypto");
const mongoose = require("mongoose");
const Order = require("../models/Order");
const Courier = require("../models/Courier");
const DeliverySettings = require("../models/DeliverySettings");
const { requireAdmin, requireOrderAccess, signToken, verifyToken } = require("../middleware/auth");
const { orderNow } = require("../utils/orderTiming");
const { BookingError } = require("../utils/bookingTime");
const { InvalidOrder } = require("../utils/orderPricing");
const service = require("../utils/delivery");
const payments = require("../utils/paymentService");
const roadRoute = require("../utils/roadRouting").createRoadRouter();
const geocoder = require("../utils/deliveryGeocoder").createDeliveryGeocoder();

const router = express.Router();
const usernamePattern = /^[a-z0-9][a-z0-9_.-]{2,39}$/;
const loginAttempts = new Map();
const dummy = bcrypt.hashSync(crypto.randomBytes(16).toString("hex"), 10);

router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  if (!service.deliveryEnabled()) return res.sendStatus(404);
  if (!req.app.get("deliveryReady")) return res.status(503).json({ code: "unavailable" });
  next();
});
router.param("id", (req, res, next, id) => service.objectId.test(id) ? next() : res.status(404).json({ code: "missing" }));

function handle(action) {
  return async (req, res) => {
    try { await action(req, res); }
    catch (error) {
      if (error instanceof BookingError) return res.status(error.status).json({ code: error.code });
      if (error instanceof InvalidOrder) return res.status(400).json({ code: "invalid" });
      if (error.code === 11000) return res.status(409).json({ code: "conflict" });
      console.warn("Delivery request failed.");
      res.status(500).json({ code: "unavailable" });
    }
  };
}

function emit(req, order, kind, kitchenEvent) {
  const io = req.app.get("io");
  const signal = { orderId: String(order._id) };
  io?.to(["admin", "order:" + order._id]).emit(kind, signal);
  if (kitchenEvent) io?.to(["admin", "kitchen"]).emit(kitchenEvent, service.view(order));
}

async function courierOnly(req, res, next) {
  try {
    const claims = verifyToken(req.get("Authorization")?.match(/^Bearer (\S+)$/i)?.[1]);
    if (claims.role !== "courier" || !service.objectId.test(claims.sub) || !Number.isSafeInteger(claims.version)) return res.sendStatus(403);
    const session = claims.version === 0
      ? { $or: [{ sessionVersion: 0 }, { sessionVersion: { $exists: false } }] }
      : { sessionVersion: claims.version };
    const courier = await Courier.findOne({ _id: claims.sub, active: true, ...session });
    if (!courier) return res.sendStatus(403);
    req.courier = courier;
    next();
  } catch { res.sendStatus(401); }
}

router.get("/zone", handle(async (req, res) => {
  const { center, radiusKm, demo } = await service.settings();
  res.json({ center, radiusKm, demo, gpsEnabled: service.gpsEnabled(), reverseGeocoding: geocoder.enabled() });
}));

router.post("/quote", handle(async (req, res) => res.json(service.quote(service.position(req.body?.point), await service.settings()))));

router.post("/reverse-geocode", handle(async (req, res) => {
  if (!geocoder.enabled()) return res.sendStatus(404);
  const point = service.position(req.body?.point);
  service.quote(point, await service.settings());
  const address = await geocoder.reverse(point, req.body?.language);
  return address ? res.json(address) : res.sendStatus(204);
}));

router.post("/orders", handle(async (req, res) => {
  const { order, created } = await service.checkout(req.body, req.get("Idempotency-Key"), orderNow(req), req.app.get("restaurantOrderHours"), req.telegramCustomerId);
  if (created) {
    await publishFulfillableOrder(order, async () => {
      emit(req, order, "delivery:updated", "order:new");
      await req.app.get("customerTelegram")?.publish("order.new", order);
      void telegram.publish("order.new", order);
    });
  }
  res.status(created ? 201 : 200).json({ order: service.view(order), orderToken: signToken({ role: "customer" }, order._id) });
}));

router.get("/orders/:id", requireOrderAccess, handle(async (req, res) => {
  const order = await Order.findOne({ _id: req.params.id, channel: "delivery" }).select("+deliveryContact +deliveryGps +deliveryCode");
  if (!order) throw new BookingError(404, "missing");
  const owner = req.auth.role === "customer";
  const active = !["delivered", "cancelled"].includes(order.deliveryState);
  res.json({
    ...service.view(order),
    ...(owner && active && order.deliveryContact && { destination: service.decodeContact(order.deliveryContact).point }),
    ...(owner && ["picked_up", "en_route"].includes(order.deliveryState) && { deliveryCode: order.deliveryCode }),
    tracking: service.tracking(order, await service.settings()),
  });
}));

router.get("/orders/:id/live-map", requireOrderAccess, handle((req, res) => liveMap(res, {
  _id: req.params.id, deliveryState: "en_route", deliveryActive: true,
})));

router.get("/courier/orders/:id/live-map", courierOnly, handle((req, res) => liveMap(res, {
  _id: req.params.id, courierId: req.courier._id, deliveryState: "en_route", deliveryActive: true,
})));

router.get("/admin/orders/:id/live-map", requireAdmin, handle((req, res) => liveMap(res, {
  _id: req.params.id, deliveryState: { $in: ["unassigned", ...service.activeStates] },
})));

async function liveMap(res, scope) {
  if (!service.gpsEnabled()) return res.sendStatus(404);
  const order = await Order.findOne({ channel: "delivery", ...scope })
    .select("_id deliveryState deliveryDemo +deliveryContact +deliveryGps");
  if (!order || !order.deliveryContact) return res.sendStatus(404);
  const config = await service.settings();
  const destination = service.position(service.decodeContact(order.deliveryContact).point);
  const tracking = service.tracking(order, config, destination);
  const timestamp = +new Date(tracking?.updatedAt);
  const age = Date.now() - timestamp;
  const fresh = age >= -5000 && age <= 30_000;
  const route = fresh ? await roadRoute(String(order._id), tracking, destination) : null;
  const observedAt = new Date();
  const routeCurrent = fresh && +observedAt - timestamp <= 30_000;
  res.json({ center: config.center, destination, tracking, route: routeCurrent ? route : null, observedAt, demo: Boolean(order.deliveryDemo) });
}

router.patch("/orders/:id/cancel", requireOrderAccess, handle(async (req, res) => {
  const order = await service.cancel(req.params.id, req.auth.role === "customer");
  await req.app.get("customerTelegram")?.publish("order.status", order);
  void telegram.publish("order.status", order);
  emit(req, order, "delivery:updated", "order:updated");
  res.json(service.view(order));
}));

router.get("/admin/settings", requireAdmin, handle(async (req, res) => res.json(await service.settings())));
router.put("/admin/settings", requireAdmin, handle(async (req, res) => {
  const config = service.validateSettings(req.body);
  await DeliverySettings.updateOne({ _id: "current" }, { $set: config });
  res.json(config);
}));

router.post("/admin/provider-preview", requireAdmin, handle(async (req, res) => {
  const provider = req.body?.provider;
  if (!["internal", "yandex", "glovo"].includes(provider)) throw new BookingError(400, "invalid_provider");
  const config = await service.settings();
  res.json(service.quote(service.position(req.body?.point), config, provider));
}));

router.get("/admin/orders", requireAdmin, handle(async (req, res) => {
  const filter = req.query.state;
  const states = ["unassigned", ...service.activeStates, "delivered", "cancelled"];
  if (filter && !states.includes(filter)) throw new BookingError(400, "invalid");
  if (req.query.dashboard === "true") return dashboard(req, res, filter);
  const orders = await Order.find({ ...fulfillmentFilter, channel: "delivery", ...(filter && { deliveryState: filter }) })
    .select("+deliveryGps +deliveryContact").sort({ createdAt: -1 }).limit(100);
  const config = await service.settings();
  res.json(orders.map(order => ({ ...service.view(order), tracking: service.tracking(order, config) })));
}));

function dashboardOrder(order) {
  const provider = order.payment?.provider;
  return {
    ...service.view(order),
    paymentProvider: provider,
    paymentStatus: order.payment ? payments.effectiveStatus(order.payment, order.status) : order.paymentStatus,
    paymentDemo: payments.providers[provider]?.demo === true,
  };
}

async function dashboard(req, res, state) {
  const page = Number(req.query.page ?? 0);
  const { sort, courier, search, phase } = req.query;
  if (!Number.isSafeInteger(page) || page < 0 || page > 10000 ||
      (courier && (typeof courier !== "string" || !service.objectId.test(courier)))) {
    throw new BookingError(400, "invalid");
  }
  const base = { ...fulfillmentFilter, channel: "delivery" };
  const match = { ...base, ...(state && { deliveryState: state }), ...(courier && { courierId: courier }) };
  if (!state && phase === "active") match.deliveryState = { $in: ["unassigned", ...service.activeStates] };
  if (!state && phase === "history") match.deliveryState = { $in: ["delivered", "cancelled"] };
  if (typeof search === "string" && search.trim()) {
    const term = search.trim().replace(/^[#№]/, "");
    match.$expr = /^[a-f0-9]{1,24}$/i.test(term)
      ? { $regexMatch: { input: { $toString: "$_id" }, regex: term.toLowerCase() } }
      : { $eq: [1, 0] };
  }
  const sorts = { oldest: { createdAt: 1, _id: 1 }, highest: { totalAmount: -1, _id: -1 }, lowest: { totalAmount: 1, _id: -1 } };
  const orderBy = typeof sort === "string" && Object.hasOwn(sorts, sort) ? sorts[sort] : { createdAt: -1, _id: -1 };
  const trackingOn = service.gpsEnabled();
  const [orders, stats, live, config] = await Promise.all([
    Order.find(match).sort(orderBy).skip(page * 25).limit(26),
    Order.aggregate([{ $match: base }, { $group: {
      _id: { courier: "$courierId", delivery: "$deliveryState", order: "$status" },
      count: { $sum: 1 },
    } }]),
    trackingOn ? Order.find({ ...base, deliveryState: { $in: ["unassigned", ...service.activeStates] } })
      .select("+deliveryGps +deliveryContact").sort({ "deliveryGps.updatedAt": -1, _id: -1 }).limit(101) : [],
    service.settings(),
  ]);
  res.json({
    orders: orders.slice(0, 25).map(dashboardOrder),
    next: orders.length > 25, stats, gpsEnabled: trackingOn,
    live: live.slice(0, 100).map(order => ({
      _id: order._id, courierId: order.courierId, deliveryDemo: order.deliveryDemo,
      tracking: service.tracking(order, config),
    })),
    moreLive: live.length > 100,
  });
}

router.patch("/admin/orders/:id/assign", requireAdmin, handle(async (req, res) => {
  const order = await service.assign(req.params.id, req.body?.courierId, req.body?.revision);
  void telegram.publish("courier.assigned", order);
  emit(req, order, "delivery:updated");
  res.json(service.view(order));
}));

router.get("/admin/couriers", requireAdmin, handle(async (req, res) => {
  const [couriers, busy] = await Promise.all([Courier.find().sort({ name: 1 }), Order.distinct("courierId", { deliveryActive: true })]);
  const assigned = new Set(busy.map(String));
  res.json(couriers.map(({ _id, name, username, active }) => ({ _id, name, username, active, busy: assigned.has(String(_id)) })));
}));

async function hashCourierPassword(password) {
  if (typeof password !== "string" || password.length < 12 || Buffer.byteLength(password) > 72) {
    throw new BookingError(400, "invalid");
  }
  return bcrypt.hash(password, 12);
}

async function courierInput(body, creating) {
  const name = service.text(body?.name, 80, true);
  const username = service.text(body?.username, 40, true).toLowerCase();
  if (!usernamePattern.test(username)) throw new BookingError(400, "invalid");
  const password = body?.password;
  if (creating || (password !== undefined && password !== "")) {
    return { name, username, passwordHash: await hashCourierPassword(password) };
  }
  return { name, username };
}

router.post("/admin/couriers", requireAdmin, handle(async (req, res) => {
  const courier = await Courier.create(await courierInput(req.body, true));
  res.status(201).json({ _id: courier._id, name: courier.name, username: courier.username, active: true });
}));
router.put("/admin/couriers/:id", requireAdmin, handle(async (req, res) => {
  const update = await courierInput(req.body, false);
  const courier = await Courier.findByIdAndUpdate(req.params.id, {
    $set: update, ...(update.passwordHash && { $inc: { sessionVersion: 1 } }),
  }, { new: true });
  if (!courier) throw new BookingError(404, "missing");
  if (update.passwordHash) loginAttempts.delete(courier.username);
  res.json({ _id: courier._id, name: courier.name, username: courier.username, active: courier.active });
}));

router.patch("/admin/couriers/:id/password", requireAdmin, handle(async (req, res) => {
  const passwordHash = await hashCourierPassword(req.body?.password);
  const courier = await Courier.findByIdAndUpdate(req.params.id, {
    $set: { passwordHash }, $inc: { sessionVersion: 1 },
  }).select("username");
  if (!courier) throw new BookingError(404, "missing");
  loginAttempts.delete(courier.username);
  res.sendStatus(204);
}));

router.post("/admin/couriers/:id/activate", requireAdmin, handle(async (req, res) => {
  const courier = await Courier.findByIdAndUpdate(req.params.id, { $set: { active: true } });
  if (!courier) throw new BookingError(404, "missing");
  res.sendStatus(204);
}));

router.delete("/admin/couriers/:id", requireAdmin, handle(async (req, res) => {
  await mongoose.connection.transaction(async session => {
    const courier = await Courier.findOneAndUpdate({ _id: req.params.id, active: true }, {
      $set: { active: false }, $inc: { sessionVersion: 1, assignmentVersion: 1 },
    }, { session });
    if (!courier) throw new BookingError(404, "missing");
    if (await Order.exists({ courierId: courier._id, deliveryActive: true }).session(session)) throw new BookingError(409, "courier_busy");
  });
  res.sendStatus(204);
}));

router.post("/courier/login", handle(async (req, res) => {
  const username = typeof req.body?.username === "string" ? req.body.username.trim().toLowerCase() : "";
  const password = req.body?.password;
  if (!usernamePattern.test(username) || typeof password !== "string" || !password || Buffer.byteLength(password) > 72) return res.sendStatus(401);
  const now = Date.now();
  for (const [key, value] of loginAttempts) if (value.until <= now) loginAttempts.delete(key);
  const attempts = loginAttempts.get(username) ?? { count: 0, until: now + 900_000 };
  if (attempts.count >= 6 || (!loginAttempts.has(username) && loginAttempts.size >= 1000)) return res.sendStatus(429);
  attempts.count++;
  loginAttempts.set(username, attempts);
  const courier = await Courier.findOne({ username, active: true }).select("+passwordHash");
  const valid = await bcrypt.compare(password, courier?.passwordHash ?? dummy);
  if (!valid || !courier) return res.sendStatus(401);
  loginAttempts.delete(username);
  res.json({ token: signToken({ role: "courier", version: courier.sessionVersion }, courier._id, "8h"), name: courier.name });
}));

router.get("/courier/orders", courierOnly, handle(async (req, res) => {
  const match = { channel: "delivery", courierId: req.courier._id };
  if (req.query.view === "history") return courierHistory(req, res, match);
  if (req.query.view === "dashboard") return courierDashboard(req, res, match);
  const [orders, delivered, cancelled] = await Promise.all([
    Order.find(match).select("+deliveryContact").sort({ deliveryActive: -1, updatedAt: -1 }).limit(100),
    Order.countDocuments({ ...match, deliveryState: "delivered" }),
    Order.countDocuments({ ...match, deliveryState: "cancelled" }),
  ]);
  res.json({
    name: req.courier.name, gpsEnabled: service.gpsEnabled(), delivered, cancelled,
    orders: orders.map(order => ({
      ...service.view(order),
      ...(order.deliveryActive && order.deliveryContact && { contact: service.decodeContact(order.deliveryContact) }),
    })),
  });
}));

function bishkekDayStart() {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bishkek", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  return new Date(day + "T00:00:00+06:00");
}

const dayMs = 86400000;
const completedAt = { $ifNull: ["$deliveredAt", "$updatedAt"] };

async function courierDashboard(req, res, match) {
  const gpsEnabled = service.gpsEnabled();
  const today = bishkekDayStart();
  const [orders, delivered, cancelled, todayDelivered, config] = await Promise.all([
    Order.find({ ...match, deliveryActive: true }).select("+deliveryContact +deliveryGps"),
    Order.countDocuments({ ...match, deliveryState: "delivered" }),
    Order.countDocuments({ ...match, deliveryState: "cancelled" }),
    Order.countDocuments({ ...match, deliveryState: "delivered",
      $expr: { $and: [{ $gte: [completedAt, today] }, { $lt: [completedAt, new Date(+today + dayMs)] }] },
    }),
    gpsEnabled ? service.settings() : null,
  ]);
  res.json({
    name: req.courier.name, active: true, gpsEnabled,
    activeCount: orders.length, delivered, cancelled, todayDelivered,
    orders: orders.map(order => {
      const contact = order.deliveryContact ? service.decodeContact(order.deliveryContact) : null;
      return {
        ...dashboardOrder(order),
        ...(contact && { contact: {
          name: contact.name, phone: contact.phone, address: contact.address, house: contact.house,
          apartment: contact.apartment, entrance: contact.entrance, floor: contact.floor, comment: contact.comment,
        } }),
        tracking: gpsEnabled ? service.tracking(order, config) : undefined,
      };
    }),
  });
}

async function courierHistory(req, res, mine) {
  const page = Number(req.query.page ?? 0);
  const days = Number(req.query.days ?? 7);
  const { state, search } = req.query;
  if (!Number.isSafeInteger(page) || page < 0 || page > 10000 || ![1, 7, 30].includes(days) ||
      (state && !["delivered", "cancelled"].includes(state))) throw new BookingError(400, "invalid");
  const today = +bishkekDayStart();
  const conditions = [
    { $gte: [completedAt, new Date(today - (days - 1) * dayMs)] },
    { $lt: [completedAt, new Date(today + dayMs)] },
  ];
  if (typeof search === "string" && search.trim()) {
    const term = search.trim().replace(/^[#№]/, "");
    conditions.push(/^[a-f0-9]{1,24}$/i.test(term)
      ? { $regexMatch: { input: { $toString: "$_id" }, regex: term.toLowerCase() } } : { $eq: [1, 0] });
  }
  const orders = await Order.find({
    ...mine, deliveryState: state || { $in: ["delivered", "cancelled"] }, $expr: { $and: conditions },
  }).sort({ updatedAt: -1, _id: -1 }).skip(page * 20).limit(21);
  res.json({
    orders: orders.slice(0, 20).map(order => ({
      ...dashboardOrder(order), completedAt: order.deliveredAt ?? order.updatedAt,
    })),
    next: orders.length > 20,
  });
}

router.patch("/courier/orders/:id/state", courierOnly, handle(async (req, res) => {
  const code = typeof req.body?.code === "string" ? req.body.code.trim().toUpperCase() : undefined;
  const order = await service.advance(req.params.id, req.courier._id, req.body?.state, code);
  if (["en_route", "delivered"].includes(order.deliveryState)) {
    const event = "courier." + order.deliveryState;
    await req.app.get("customerTelegram")?.publish(event, order);
    void telegram.publish(event, order);
  }
  emit(req, order, "delivery:updated", "order:updated");
  res.json(service.view(order));
}));

router.patch("/courier/orders/:id/gps", courierOnly, handle(async (req, res) => {
  if (!service.gpsEnabled()) return res.sendStatus(404);
  const point = service.position(req.body);
  const now = new Date();
  const active = {
    _id: req.params.id, channel: "delivery", courierId: req.courier._id, deliveryActive: true, deliveryState: "en_route",
  };
  const intervalMs = 4_000;
  const order = await Order.findOneAndUpdate({
    ...active, $or: [
      { deliveryGps: { $exists: false } }, { "deliveryGps.updatedAt": { $lte: new Date(+now - intervalMs) } },
    ],
  }, { $set: { deliveryGps: { ...point, updatedAt: now } } }, { new: true, timestamps: false });
  if (!order) {
    if (!(await Order.exists(active))) throw new BookingError(409, "tracking_inactive");
    res.set("Retry-After", String(intervalMs / 1000));
    throw new BookingError(429, "gps_rate_limited");
  }
  emit(req, order, "delivery:gps");
  res.sendStatus(204);
}));

module.exports = router;
