const express = require("express");
const DiningTable = require("../models/DiningTable");
const FloorPlan = require("../models/FloorPlan");
const Reservation = require("../models/Reservation");
const TableSlot = require("../models/TableSlot");
const ReservationWait = require("../models/ReservationWait");
const { requireAdmin, signToken, verifyToken } = require("../middleware/auth");
const { BookingError, dayStart, timeOptions, slotsFor, checkInOpensAt } = require("../utils/bookingTime");
const { createReservation, changeReservation, expireReservations, encryptContact, revealContact,
  reservationIdentity, planKey, activeFilter, moveReservation } = require("../utils/reservations");
const { publicTable, reservationDetails, ticketFor, ticketId } = require("../utils/reservationDetails");
const { updateLayout, zonesFor } = require("../utils/reservationLayout");
const { maxGuests, tableLinks, recommendGroup, requestedTables, numbersFor } = require("../utils/reservationGroups");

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
    tableNumbers: numbersFor(record), zone: record.zone, capacity: record.capacity,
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
  if (!/^\d+$/.test(String(value)) || !Number.isSafeInteger(count) || count < 1 || count > maxGuests) {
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
  const dining = await DiningTable.find().sort({ number: 1 }).lean();
  const tables = dining.map(table => publicTable(table, positions));
  const links = tableLinks(tables, plan.blockedPairs);
  const numberById = new Map(dining.map(table => [String(table._id), table.number]));
  const activeTables = tables.filter(table => table.active);
  const readSlots = async (first, last) => {
    const rows = await TableSlot.find({ slotStart: { $gte: first, $lte: last } }).lean();
    const active = new Set((await Reservation.distinct("_id", {
      _id: { $in: [...new Set(rows.map(row => String(row.reservationId)))] }, ...activeFilter(new Date(now)),
    })).map(String));
    return rows.filter(row => active.has(String(row.reservationId)));
  };
  const blockedFor = (rows, first, last) => new Set(rows.filter(row => row.slotStart >= first && row.slotStart <= last)
    .map(row => numberById.get(String(row.tableId))));
  const blocked = blockedFor(await readSlots(slots[0], slots.at(-1)), slots[0], slots.at(-1));
  const free = activeTables.filter(table => !blocked.has(table.number));
  const recommendation = recommendGroup(free, links, count);
  const zones = zonesFor(plan);
  const zoneOptions = recommendation ? zones.flatMap(({ id }) => {
    if (id === recommendation.zone) return [];
    const group = recommendGroup(free.filter(table => table.zone === id), links, count);
    return group ? [group] : [];
  }) : [];
  const alternatives = [];
  if (!recommendation && recommendGroup(activeTables, links, count)) {
    const first = slotsFor(day, times[0], settings, now).slots[0];
    const last = slotsFor(day, times.at(-1), settings, now).slots.at(-1);
    const rows = await readSlots(first, last);
    const nearest = times.filter(value => value !== time).sort((a, b) =>
      Math.abs(times.indexOf(a) - times.indexOf(time)) - Math.abs(times.indexOf(b) - times.indexOf(time)));
    const recommendations = new Map();
    for (const alternative of nearest) {
      const window = slotsFor(day, alternative, settings, now).slots;
      const occupied = blockedFor(rows, window[0], window.at(-1));
      const available = activeTables.filter(table => !occupied.has(table.number));
      const key = available.map(table => table.number).join(",");
      if (!recommendations.has(key)) recommendations.set(key, recommendGroup(available, links, count));
      const group = recommendations.get(key);
      if (group) alternatives.push({ time: alternative, ...group });
      if (alternatives.length === 3) break;
    }
  }
  res.json({ times, settings, zones, links, recommendation, alternatives, zoneOptions,
    recommended: recommendation?.tableNumbers.length === 1 ? recommendation.tableNumbers[0] : undefined,
    tables: tables.map(table => {
      const state = !table.active ? "closed" : blocked.has(table.number) ? "booked" : "free";
      return { ...table, state, available: state === "free" };
    }),
  });
}));

router.post("/", handle(async (req, res) => {
  const body = req.body || {};
  const { day, time, guestCount } = body;
  const count = guests(guestCount);
  const { name, phone } = contactFields(body);
  const numbers = requestedTables(body);
  const { settings } = await currentPlan();
  const window = slotsFor(day, time, settings);
  const tables = await DiningTable.find({ number: { $in: numbers }, active: true }).lean();
  if (tables.length !== numbers.length) throw new BookingError(409, "conflict");
  const reservation = await createReservation(tables, count, window, name, phone, {
    ...await reservationDetails(body), telegramId: req.telegramCustomerId,
  });
  res.status(201).json({ reservation: view(reservation, true), token: signToken({ role: "reservation" }, reservation._id, "21d") });
}));

const waitView = row => ({ id: String(row._id), startsAt: row.startsAt, endsAt: row.endsAt, guestCount: row.guestCount,
  status: row.status, matchedTable: row.matchedTable, matchedTables: row.matchedTables });

router.post("/waiting-list", handle(async (req, res) => {
  const body = req.body || {};
  const count = guests(body.guestCount);
  const { name, phone } = contactFields(body);
  const { settings } = await currentPlan();
  const { startsAt, endsAt, slots } = slotsFor(body.day, body.time, settings);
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
    Reservation.find({ $or: [
      { status: "arrived" }, { status: "confirmed", startsAt: { $lte: now }, endsAt: { $gt: now } },
    ] }).select("tableNumber tableNumbers").lean(),
  ]);
  const active = reservations.filter(record => ["pending", "confirmed", "arrived", "completed"].includes(record.status));
  const hourly = new Map();
  for (const item of active) {
    const hour = (item.startsAt.getUTCHours() + 6) % 24;
    hourly.set(hour, (hourly.get(hour) || 0) + 1);
  }
  const busy = new Set(occupied.flatMap(numbersFor));
  const layoutTables = tables.map(table => publicTable(table, plan.positions));
  const statistics = { activeTables: tables.filter(table => table.active).length,
    busyTables: tables.filter(table => table.active && busy.has(table.number)).length,
    peak: [...hourly.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, 5) };
  res.json({ settings: plan.settings, positions: plan.positions, zones: zonesFor(plan), revision: plan.revision || 0, statistics,
    startsAt: new Date(startsAt), endsAt: new Date(endsAt),
    links: tableLinks(layoutTables, plan.blockedPairs),
    tables: layoutTables.map(table => ({ ...table,
      state: !table.active ? "closed" : busy.has(table.number) ? "booked" : "free" })),
    waiting: waiting.map(row => ({ ...waitView(row), contact: +row.startsAt > Date.now() ? revealContact(row.contact) : undefined })),
    reservations: reservations.map(record => ({
      ...view(record),
      contact: +record.contactExpiresAt > Date.now() ? revealContact(record.contact) : undefined,
    })),
  });
}));

router.patch("/admin/:id/tables", requireAdmin, handle(async (req, res) => {
  if (!safeId.test(req.params.id)) throw new BookingError(400, "invalid");
  res.json(view(await moveReservation(req.params.id, requestedTables(req.body || {}))));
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
