const mongoose = require("mongoose");
const crypto = require("node:crypto");
const DiningTable = require("../models/DiningTable");
const FloorPlan = require("../models/FloorPlan");
const Reservation = require("../models/Reservation");
const TableSlot = require("../models/TableSlot");
const ReservationWait = require("../models/ReservationWait");
const { Job } = require("../models/CustomerTelegram");
const { BookingError, checkInLeadMs, checkInOpensAt } = require("./bookingTime");
const { enqueueReservationEvent, removeQueuedReservationReminder } = require("./smartTelegram");
const { publicTable } = require("./reservationDetails");
const { idsFor, numbersFor, tableLinks, validGroup, recommendGroup } = require("./reservationGroups");

const planKey = "restaurant";
const defaultTables = [2,2,2,4,4,4,4,4,4,6,6,8];
const contactRetentionMs = 30 * 86400_000;

function contactKey() {
  const key = process.env.RESERVATION_CONTACT_KEY || "";
  if (!/^[a-fA-F0-9]{64}$/.test(key)) throw new Error("Invalid reservation contact key");
  return Buffer.from(key, "hex");
}

function encryptContact(name, phone, note, telegramId) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", contactKey(), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify({ name, phone, ...(note && { note }),
    ...(telegramId && { telegramId }) }), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64");
}

function openContact(value) {
  if (!value) return undefined;
  const bytes = Buffer.from(value, "base64");
  const decipher = crypto.createDecipheriv("aes-256-gcm", contactKey(), bytes.subarray(0, 12));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8"));
}

function revealContact(value) {
  const contact = openContact(value);
  if (!contact) return undefined;
  const { name, phone, note } = contact;
  return { name, phone, ...(note && { note }) };
}

function reservationRecipient(value) {
  try { return openContact(value)?.telegramId; }
  catch { return undefined; }
}

function reservationIdentity(kind, value) {
  return crypto.createHmac("sha256", contactKey()).update("reservation:" + kind + ":" + value).digest("hex");
}

const customerMessages = {
  new: "Брондоо өтүнүчү кабыл алынды",
  confirmed: "Брондоо ырасталды",
  cancelled: "Брондоо жокко чыгарылды",
  reminder: "Брондоо убактысы жакындап калды",
  arrived: "Коноктор келди",
  completed: "Брондоо аяктады",
  no_show: "Коноктор келген жок",
  wait_available: "Күтүү тизмесинде стол бошоду",
};

async function notifyReservation(kind, record, session, contact = record.contact) {
  await enqueueReservationEvent("reservation." + kind, record, session);
  if (process.env.CUSTOMER_TELEGRAM_ENABLED !== "true" || !customerMessages[kind]) return;
  const chat = reservationRecipient(contact);
  if (!chat) return;
  const now = new Date();
  const when = new Intl.DateTimeFormat("ky", {
    timeZone: "Asia/Bishkek", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(record.startsAt);
  await Job.updateOne({ _id: `reservation:${record._id}:${kind}` }, { $setOnInsert: {
    reservationRecipient: encryptContact(undefined, undefined, undefined, chat),
    text: [customerMessages[kind], "#" + String(record._id).slice(-6).toUpperCase(), when,
      "Стол: " + numbersFor(record).join(", "), "Коноктор: " + record.guestCount,
      record.zone, record.capacity && "Орундар: " + record.capacity].filter(Boolean).join(" · "), due: now, expires: new Date(+now + 86400_000),
  } }, { upsert: true, session });
}

async function initializeReservations() {
  contactKey();
  const models = [DiningTable, FloorPlan, Reservation, TableSlot, ReservationWait];
  if (process.env.CUSTOMER_TELEGRAM_ENABLED === "true") models.push(Job);
  for (const model of models) {
    try { await model.createCollection(); }
    catch (error) { if (error.code !== 48) throw error; }
    await model.createIndexes();
  }
  const indexes = await TableSlot.collection.indexes();
  if (!indexes.some(index => index.unique === true && !index.partialFilterExpression && !index.sparse &&
      Object.keys(index.key).join(",") === "tableId,slotStart" && index.key.tableId === 1 && index.key.slotStart === 1)) {
    throw new Error("Missing unique table slot index");
  }
  await mongoose.connection.transaction(async session => {
    await DiningTable.bulkWrite(defaultTables.map((capacity, index) => ({
      updateOne: { filter: { number: index + 1 }, update: { $setOnInsert: { capacity, active: true } }, upsert: true },
    })), { session, ordered: true });
    await FloorPlan.updateOne({ key: planKey }, { $setOnInsert: {
      positions: defaultTables.map((_, index) => ({ number: index + 1, row: Math.floor(index / 4) + 1, column: index % 4 + 1 })),
    } }, { session, upsert: true, setDefaultsOnInsert: true });
  });
}

async function expireReservations(filter = {}) {
  const now = new Date();
  const candidates = await Reservation.find({ ...filter, status: "pending", holdUntil: { $lte: now } }).select("_id").limit(100).lean();
  for (const candidate of candidates) {
    await mongoose.connection.transaction(async session => {
      const expired = await Reservation.findOneAndUpdate(
        { _id: candidate._id, status: "pending", holdUntil: { $lte: now } },
        { $set: { status: "expired" }, $unset: { contact: 1 } }, { session },
      );
      if (expired) await TableSlot.deleteMany({ reservationId: candidate._id }, { session });
    });
  }
}

async function maintainReservations() {
  let running = false;
  async function maintainOnce() {
    if (running) return;
    running = true;
    try {
      await expireReservations();
      const now = new Date();
      await TableSlot.deleteMany({ slotStart: { $lt: now } });
      await Reservation.updateMany({ contactExpiresAt: { $lte: now },
        $or: [{ contact: { $exists: true } }, { telegramOwner: { $exists: true } }] },
      { $unset: { contact: 1, telegramOwner: 1 } });
      await maintainReservationQueue(now);
    } finally { running = false; }
  }
  await maintainOnce();
  const timer = setInterval(() => {
    maintainOnce().catch(() => console.warn("Reservation maintenance failed."));
  }, 60_000);
  timer.unref();
  return timer;
}

const tableFilter = ids => ({ $or: [{ tableId: { $in: ids } }, { tableIds: { $in: ids } }] });
const activeFilter = now => ({ $or: [
  { status: { $in: ["confirmed", "arrived"] } },
  { status: "pending", holdUntil: { $gt: now } },
] });
const intervalFilter = (start, end) => ({
  startsAt: { $lt: end }, $or: [{ blockedUntil: { $gt: start } }, { endsAt: { $gt: start } }],
});

async function lockTables(ids, guestCount, session) {
  const ordered = [...ids].sort((a, b) => String(a).localeCompare(String(b)));
  // Group selection and layout updates take the same write lock.
  const plan = ids.length > 1 && await FloorPlan.findOneAndUpdate({ key: planKey },
    { $inc: { bookingRevision: 1 } }, { session });
  const tables = [];
  for (const id of ordered) {
    const table = await DiningTable.findOneAndUpdate({ _id: id, active: true },
      { $inc: { bookingRevision: 1 } }, { session });
    if (!table) throw new BookingError(409, "conflict");
    tables.push(table);
  }
  tables.sort((a, b) => a.number - b.number);
  const layout = tables.map(table => publicTable(table, plan?.positions));
  if (!validGroup(layout, tableLinks(layout, plan?.blockedPairs), guestCount)) throw new BookingError(409, "conflict");
  return {
    tableId: tables[0]._id, tableNumber: tables[0].number,
    tableIds: tables.map(table => table._id), tableNumbers: layout.map(table => table.number),
    zone: layout[0].zone, capacity: layout.reduce((sum, table) => sum + table.capacity, 0),
  };
}

async function rejectOverlap(ids, startsAt, blockedUntil, now, session, except) {
  if (await Reservation.exists({
    ...(except && { _id: { $ne: except } }),
    $and: [tableFilter(ids), intervalFilter(startsAt, blockedUntil), activeFilter(now)],
  }).session(session)) throw new BookingError(409, "conflict");
}

const slotRows = (ids, slots, reservationId) =>
  ids.flatMap(tableId => slots.map(slotStart => ({ tableId, slotStart, reservationId })));

async function bookingTransaction(action) {
  try { return await mongoose.connection.transaction(action); }
  catch (error) {
    if (error.code === 11000) throw new BookingError(409, "conflict");
    throw error;
  }
}

async function createReservation(table, guestCount, window, name, phone, details = {}) {
  const { startsAt, endsAt, holdUntil, slots } = window;
  const ids = [table].flat().map(row => row._id);
  const contact = encryptContact(name, phone, details.note, details.telegramId);
  await expireReservations(tableFilter(ids));
  return bookingTransaction(async session => {
    const now = new Date();
    if (holdUntil <= now) throw new BookingError(409, "conflict");
    const selection = await lockTables(ids, guestCount, session);
    const blockedUntil = new Date(+slots.at(-1) + 60_000);
    await rejectOverlap(ids, startsAt, blockedUntil, now, session);
    const [reservation] = await Reservation.create([{
      ...selection, guestCount, startsAt, endsAt, holdUntil, blockedUntil,
      occasion: details.occasion, preorder: details.preorder,
      telegramOwner: details.telegramId && reservationIdentity("telegram", details.telegramId),
      ...(selection.zone === "vip" && { deposit: { provider: "finik", status: "disabled" } }),
      status: "pending", contact, contactExpiresAt: new Date(+endsAt + contactRetentionMs),
    }], { session });
    await TableSlot.insertMany(slotRows(ids, slots, reservation._id), { session, ordered: true });
    await notifyReservation("new", reservation, session);
    return reservation;
  });
}

async function moveReservation(id, numbers) {
  const candidates = await DiningTable.find({ number: { $in: numbers }, active: true }).lean();
  if (candidates.length !== numbers.length) throw new BookingError(409, "conflict");
  const ids = candidates.map(table => table._id);
  await expireReservations(tableFilter(ids));
  return bookingTransaction(async session => {
    const now = new Date();
    const reservation = await Reservation.findOne({
      _id: id, startsAt: { $gt: now },
      $or: [{ status: "confirmed" }, { status: "pending", holdUntil: { $gt: now } }],
    }).session(session);
    if (!reservation) throw new BookingError(409, "conflict");
    const oldIds = idsFor(reservation);
    const selection = await lockTables(ids, reservation.guestCount, session);
    const blockedUntil = reservation.blockedUntil || reservation.endsAt;
    await rejectOverlap(ids, reservation.startsAt, blockedUntil, now, session, reservation._id);
    const added = ids.filter(next => !oldIds.some(old => old.equals(next)));
    const removed = oldIds.filter(old => !ids.some(next => old.equals(next)));
    const slots = [];
    for (let minute = +reservation.startsAt; minute < +blockedUntil; minute += 60_000) slots.push(new Date(minute));
    if (added.length) await TableSlot.insertMany(slotRows(added, slots, reservation._id), { session, ordered: true });
    if (removed.length) await TableSlot.deleteMany({ reservationId: id, tableId: { $in: removed } }, { session });
    reservation.set(selection);
    await reservation.save({ session });
    return reservation;
  });
}

async function changeReservation(id, status) {
  return mongoose.connection.transaction(async session => {
    const now = new Date();
    const transitions = {
      confirmed: { status: "pending", holdUntil: { $gt: now } },
      cancelled: { status: { $in: ["pending", "confirmed"] }, startsAt: { $gt: now } },
      arrived: { status: "confirmed", startsAt: { $lte: new Date(+now + checkInLeadMs) }, endsAt: { $gt: now } },
      completed: { status: "arrived" },
      no_show: { status: "confirmed", startsAt: { $lte: now } },
    };
    const filter = transitions[status];
    if (!filter) throw new BookingError(400, "invalid");
    const update = status === "cancelled" ? { $set: { status }, $unset: { contact: 1 } } : { $set: { status } };
    const reservation = await Reservation.findOneAndUpdate({ _id: id, ...filter }, update,
      { new: status !== "cancelled", session }).select("+contact");
    if (!reservation) {
      if (status === "arrived" || status === "completed") {
        const current = await Reservation.findById(id).session(session);
        if (!current) throw new BookingError(404, "missing");
        if (current.status === status) return current;
        if (status === "arrived") {
          if (current.status === "completed" || (current.status === "confirmed" && current.endsAt <= now)) {
            throw new BookingError(409, "check_in_closed");
          }
          if (current.status === "confirmed" && checkInOpensAt(current.startsAt) > now) {
            throw new BookingError(409, "check_in_too_early");
          }
        }
      }
      throw new BookingError(409, "conflict");
    }
    reservation.status = status;
    if (["cancelled", "completed", "no_show"].includes(status)) await TableSlot.deleteMany({ reservationId: id }, { session });
    if (["cancelled", "arrived", "no_show"].includes(status) && reservation.reminderQueuedAt) {
      await removeQueuedReservationReminder(reservation, session);
      if (process.env.CUSTOMER_TELEGRAM_ENABLED === "true") {
        await Job.updateOne({ _id: `reservation:${id}:reminder` }, { $unset: { due: 1 } }, { session });
      }
    }
    await notifyReservation(status, reservation, session);
    return reservation;
  });
}

async function maintainReservationQueue(now) {
  const due = { status: "confirmed", startsAt: { $gt: now, $lte: new Date(+now + 60 * 60_000) }, reminderQueuedAt: { $exists: false } };
  const reminders = await Reservation.find(due).select("_id").limit(100).lean();
  for (const { _id } of reminders) await mongoose.connection.transaction(async session => {
    const reservation = await Reservation.findOneAndUpdate({ _id, ...due },
      { $set: { reminderQueuedAt: now } }, { new: true, session }).select("+contact");
    if (reservation) await notifyReservation("reminder", reservation, session);
  });
  await ReservationWait.updateMany({ status: { $in: ["waiting", "available"] }, startsAt: { $lte: now } },
    { $set: { status: "expired" }, $unset: { contact: 1, requestKey: 1, telegramOwner: 1 } });
  const rows = await ReservationWait.find({ status: "waiting", startsAt: { $gt: now } })
    .sort({ startsAt: 1, createdAt: 1 }).limit(100).lean();
  if (!rows.length) return;
  const plan = await FloorPlan.findOne({ key: planKey }).lean();
  const tables = (await DiningTable.find({ active: true }).sort({ number: 1 }).lean())
    .map(table => ({ ...publicTable(table, plan.positions), id: String(table._id) }));
  const links = tableLinks(tables, plan.blockedPairs);
  for (const row of rows) await mongoose.connection.transaction(async session => {
    const blocked = new Set((await TableSlot.distinct("tableId", {
      slotStart: { $gte: row.startsAt, $lt: row.blockedUntil },
    }).session(session)).map(String));
    const group = recommendGroup(tables.filter(table => !blocked.has(table.id)), links, row.guestCount);
    if (!group) return;
    const available = await ReservationWait.findOneAndUpdate({ _id: row._id, status: "waiting", startsAt: { $gt: now } },
      { $set: { status: "available", matchedTable: group.tableNumbers[0], matchedTables: group.tableNumbers } }, { new: true, session }).select("+contact");
    if (available) await notifyReservation("wait_available",
      { _id: available._id, tableNumber: group.tableNumbers[0], ...group, startsAt: row.startsAt, guestCount: row.guestCount, status: "available" },
      session, available.contact);
  });
}

module.exports = { initializeReservations, maintainReservations, expireReservations, createReservation, changeReservation,
  encryptContact, revealContact, reservationRecipient, reservationIdentity, maintainReservationQueue, planKey,
  moveReservation, activeFilter, intervalFilter, tableFilter };
