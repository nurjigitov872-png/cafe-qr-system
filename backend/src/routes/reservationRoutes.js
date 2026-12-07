const express = require("express");
const DiningTable = require("../models/DiningTable");
const FloorPlan = require("../models/FloorPlan");
const Reservation = require("../models/Reservation");
const TableSlot = require("../models/TableSlot");
const ReservationWait = require("../models/ReservationWait");
const { requireAdmin, signToken, verifyToken } = require("../middleware/auth");
const { BookingError, dayStart, timeOptions, slotsFor, checkInOpensAt } = require("../utils/bookingTime");
const { createReservation, changeReservation, expireReservations, encryptContact, revealContact,
  reservationIdentity, planKey } = require("../utils/reservations");
const { publicTable, reservationDetails, ticketFor, ticketId } = require("../utils/reservationDetails");
const { updateLayout, zonesFor } = require("../utils/reservationLayout");

const router = express.Router();
const DAY = 86400_000;
const safeId = /^[a-f0-9]{24}$/i;

router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  if (!req.app.get("reservationsReady")) return res.status(503).json({ code: "unavailable" });
  next();
});

function handle(action) {
  return async (req, res) => {
    try { await action(req, res); }
    catch (error) {
      if (error instanceof BookingError) return res.status(error.status).json({ code: error.code });
      console.warn("Reservation request failed.");
      res.status(500).json({ code: "unavailable" });
    }
  };
}

function view(record, owner = false) {
  const { _id, tableNumber, guestCount, startsAt, endsAt, status, holdUntil, occasion, preorder } = record;
  return { id: String(_id), tableNumber, guestCount, startsAt, endsAt, status, holdUntil, occasion, preorder,
    checkInOpensAt: checkInOpensAt(startsAt),
    ...(owner && ["pending", "confirmed", "arrived"].includes(status) && { ticket: ticketFor(_id) }) };
}

function requireReservation(req, role = "reservation") {
  if (!safeId.test(req.params.id)) throw new BookingError(404, "missing");
  try {
    const claims = verifyToken(req.get("Authorization")?.match(/^Bearer (\S+)$/i)?.[1]);
    if (claims.role === role && claims.sub === req.params.id) return;
  } catch { /* Invalid token. */ }
  throw new BookingError(403, "forbidden");
}

function contactFields(body) {
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const phone = typeof body.phone === "string" ? body.phone.trim() : "";
  if (!name || name.length > 80 || /[\u0000-\u001f]/.test(name) ||
      !/^\+?[\d ()-]{7,24}$/.test(phone) || !/^\d{7,15}$/.test(phone.replace(/\D/g, ""))) {
    throw new BookingError(400, "invalid");
  }
  return { name, phone };
}

async function currentPlan() {
  return FloorPlan.findOne({ key: planKey }).lean();
}

function guests(value) {
  const count = Number(value);
  if (!/^\d+$/.test(String(value)) || !Number.isSafeInteger(count) || count < 1 || count > 100) {
    throw new BookingError(400, "invalid");
  }
  return count;
}

router.get("/availability", handle(async (req, res) => {
  const { day, time } = req.query;
  const count = guests(req.query.guests);
  const plan = await currentPlan();
  const { settings, positions } = plan;
  const now = Date.now();
  const times = timeOptions(day, settings, now);
  if (time === undefined) return res.json({ times, settings });
  const { slots } = slotsFor(day, time, settings, now);
  const reservationIds = await TableSlot.distinct("reservationId", {
    slotStart: { $gte: slots[0], $lte: slots.at(-1) },
  });
  const blocked = new Set((await Reservation.distinct("tableId", {
    _id: { $in: reservationIds },
    $or: [{ status: { $in: ["confirmed", "arrived"] } }, { status: "pending", holdUntil: { $gt: new Date(now) } }],
  })).map(String));
  const tables = (await DiningTable.find().sort({ number: 1 }).lean()).map(table => {
    const state = !table.active ? "closed" : blocked.has(String(table._id)) ? "booked" :
      table.capacity < count ? "too_small" : "free";
    return { ...publicTable(table, positions), state, available: state === "free" };
  });
  const recommended = tables.filter(table => table.available)
    .sort((a, b) => a.capacity - b.capacity || a.number - b.number)[0]?.number;
  res.json({ times, settings, tables, zones: zonesFor(plan), recommended });
}));

router.post("/", handle(async (req, res) => {
  const body = req.body || {};
  const { day, time, tableNumber, guestCount } = body;
  const count = guests(guestCount);
  const { name, phone } = contactFields(body);
  if (!Number.isSafeInteger(tableNumber) || tableNumber < 1) {
    throw new BookingError(400, "invalid");
  }
  const { settings } = await currentPlan();
  const window = slotsFor(day, time, settings);
  const table = await DiningTable.findOne({ number: tableNumber, active: true, capacity: { $gte: count } }).lean();
  if (!table) throw new BookingError(409, "conflict");
  const reservation = await createReservation(table, count, window, name, phone, {
    ...await reservationDetails(body), telegramId: req.telegramCustomerId,
  });
  res.status(201).json({ reservation: view(reservation, true), token: signToken({ role: "reservation" }, reservation._id, "21d") });
}));

const waitView = row => ({ id: String(row._id), startsAt: row.startsAt, endsAt: row.endsAt, guestCount: row.guestCount,
  status: row.status, matchedTable: row.matchedTable });

router.post("/waiting-list", handle(async (req, res) => {
  const body = req.body || {};
  const count = guests(body.guestCount);
  const { name, phone } = contactFields(body);
  const { settings } = await currentPlan();
  const { startsAt, endsAt, slots } = slotsFor(body.day, body.time, settings);
  if (!await DiningTable.exists({ active: true, capacity: { $gte: count } })) throw new BookingError(409, "conflict");
  let row;
  try {
    row = await ReservationWait.create({ startsAt, endsAt, blockedUntil: new Date(+slots.at(-1) + 60_000),
      guestCount: count, contact: encryptContact(name, phone, undefined, req.telegramCustomerId),
      telegramOwner: req.telegramCustomerId && reservationIdentity("telegram", req.telegramCustomerId),
      requestKey: reservationIdentity("wait", phone.replace(/\D/g, "") + ":" + startsAt.getTime()),
    });
  } catch (error) {
    if (error.code === 11000) throw new BookingError(409, "conflict");
    throw error;
  }
  res.status(201).json({ wait: waitView(row), token: signToken({ role: "reservation_wait" }, row._id, "21d") });
}));

router.get("/waiting-list/:id", handle(async (req, res) => {
  requireReservation(req, "reservation_wait");
  const row = await ReservationWait.findById(req.params.id).lean();
  if (!row) throw new BookingError(404, "missing");
  res.json(waitView(row));
}));

router.patch("/waiting-list/:id/cancel", handle(async (req, res) => {
  requireReservation(req, "reservation_wait");
  const row = await ReservationWait.findOneAndUpdate({ _id: req.params.id, status: { $in: ["waiting", "available"] } },
    { $set: { status: "cancelled" }, $unset: { contact: 1, requestKey: 1, telegramOwner: 1 } }, { new: true });
  if (!row) throw new BookingError(409, "conflict");
  res.json(waitView(row));
}));

router.get("/telegram/current", handle(async (req, res) => {
  if (!req.telegramCustomerId) throw new BookingError(403, "forbidden");
  const telegramOwner = reservationIdentity("telegram", req.telegramCustomerId);
  const now = new Date();
  const [reservation, wait] = await Promise.all([
    Reservation.findOne({ telegramOwner, endsAt: { $gt: now }, $or: [
      { status: { $in: ["confirmed", "arrived"] } }, { status: "pending", holdUntil: { $gt: now } },
    ] }).sort({ startsAt: 1 }),
    ReservationWait.findOne({ telegramOwner, status: { $in: ["waiting", "available"] }, startsAt: { $gt: now } })
      .sort({ startsAt: 1 }),
  ]);
  if (reservation) return res.json({ reservation: view(reservation, true), token: signToken({ role: "reservation" }, reservation._id, "21d") });
  if (wait) return res.json({ wait: waitView(wait), token: signToken({ role: "reservation_wait" }, wait._id, "21d") });
  res.json(null);
}));

router.put("/admin/layout", requireAdmin, handle(async (req, res) => {
  res.json(await updateLayout(req.body));
}));

router.post("/admin/ticket", requireAdmin, handle(async (req, res) => {
  const id = ticketId(req.body?.ticket);
  if (!id) throw new BookingError(404, "missing");
  const record = await Reservation.findOne({ _id: id, status: { $in: ["confirmed", "arrived", "completed"] } });
  if (!record) throw new BookingError(409, "conflict");
  if (record.status === "confirmed" && record.endsAt <= new Date()) throw new BookingError(409, "check_in_closed");
  res.json(view(record));
}));

router.get("/admin/calendar", requireAdmin, handle(async (req, res) => {
  const range = req.query.range ?? "day";
  const day = req.query.day;
  let startsAt = dayStart(day);
  if (!["day", "week", "month"].includes(range)) throw new BookingError(400, "invalid");
  if (range === "week") startsAt -= ((new Date(startsAt + 6 * 3600_000).getUTCDay() + 6) % 7) * DAY;
  let endsAt = startsAt + (range === "week" ? 7 : 1) * DAY;
  if (range === "month") {
    startsAt = dayStart(day.slice(0, 7) + "-01");
    const [year, month] = day.split("-").map(Number);
    endsAt = startsAt + new Date(Date.UTC(year, month, 0)).getUTCDate() * DAY;
  }
  await expireReservations();
  const now = new Date();
  const [plan, tables, reservations, waiting, occupied] = await Promise.all([
    currentPlan(), DiningTable.find().sort({ number: 1 }).lean(),
    Reservation.find({ startsAt: { $gte: new Date(startsAt), $lt: new Date(endsAt) } })
      .select("+contact").sort({ startsAt: 1 }).lean(),
    ReservationWait.find({ startsAt: { $gte: new Date(startsAt), $lt: new Date(endsAt) }, status: { $in: ["waiting", "available"] } })
      .select("+contact").sort({ startsAt: 1, createdAt: 1 }).limit(100).lean(),
    Reservation.distinct("tableNumber", { $or: [
      { status: "arrived" }, { status: "confirmed", startsAt: { $lte: now }, endsAt: { $gt: now } },
    ] }),
  ]);
  const active = reservations.filter(record => ["pending", "confirmed", "arrived", "completed"].includes(record.status));
  const hourly = new Map();
  for (const item of active) {
    const hour = (item.startsAt.getUTCHours() + 6) % 24;
    hourly.set(hour, (hourly.get(hour) || 0) + 1);
  }
  const busy = new Set(occupied);
  const statistics = { activeTables: tables.filter(table => table.active).length,
    busyTables: tables.filter(table => table.active && busy.has(table.number)).length,
    peak: [...hourly.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, 5) };
  res.json({ settings: plan.settings, positions: plan.positions, zones: zonesFor(plan), revision: plan.revision || 0, statistics,
    startsAt: new Date(startsAt), endsAt: new Date(endsAt),
    tables: tables.map(table => ({ ...publicTable(table, plan.positions),
      state: !table.active ? "closed" : busy.has(table.number) ? "booked" : "free" })),
    waiting: waiting.map(row => ({ ...waitView(row), contact: +row.startsAt > Date.now() ? revealContact(row.contact) : undefined })),
    reservations: reservations.map(record => ({
      ...view(record),
      contact: +record.contactExpiresAt > Date.now() ? revealContact(record.contact) : undefined,
    })),
  });
}));

router.patch("/admin/:id", requireAdmin, handle(async (req, res) => {
  if (!safeId.test(req.params.id)) throw new BookingError(400, "invalid");
  const reservation = await changeReservation(req.params.id, req.body.status);
  res.json(view(reservation));
}));

router.get("/:id", handle(async (req, res) => {
  requireReservation(req);
  await expireReservations({ _id: req.params.id });
  const reservation = await Reservation.findById(req.params.id).lean();
  if (!reservation) throw new BookingError(404, "missing");
  res.json(view(reservation, true));
}));

router.patch("/:id/cancel", handle(async (req, res) => {
  requireReservation(req);
  const reservation = await changeReservation(req.params.id, "cancelled");
  res.json(view(reservation));
}));

module.exports = router;
