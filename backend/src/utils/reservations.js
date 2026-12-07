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
    text: customerMessages[kind] + " · " + when, due: now, expires: new Date(+now + 86400_000),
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

async function createReservation(table, guestCount, window, name, phone, details = {}) {
  const { startsAt, endsAt, holdUntil, slots } = window;
  const contact = encryptContact(name, phone, details.note, details.telegramId);
  await expireReservations({ tableId: table._id });
  try {
    return await mongoose.connection.transaction(async session => {
      const now = new Date();
      if (holdUntil <= now) throw new BookingError(409, "conflict");
      const tableLock = await DiningTable.findOneAndUpdate({
        _id: table._id, active: true, capacity: { $gte: guestCount },
      }, { $inc: { bookingRevision: 1 } }, { session });
      if (!tableLock) throw new BookingError(409, "conflict");
      const blockedUntil = new Date(+slots.at(-1) + 60_000);
      const overlap = await Reservation.exists({
        tableId: table._id, startsAt: { $lt: blockedUntil },
        $and: [
          { $or: [{ blockedUntil: { $gt: startsAt } }, { endsAt: { $gt: startsAt } }] },
          { $or: [{ status: { $in: ["confirmed", "arrived"] } }, { status: "pending", holdUntil: { $gt: now } }] },
        ],
      }).session(session);
      if (overlap) throw new BookingError(409, "conflict");
      const [reservation] = await Reservation.create([{
        tableId: table._id, tableNumber: table.number, guestCount, startsAt, endsAt, holdUntil,
        blockedUntil, occasion: details.occasion, preorder: details.preorder,
        telegramOwner: details.telegramId && reservationIdentity("telegram", details.telegramId),
        ...(publicTable(tableLock).zone === "vip" && { deposit: { provider: "finik", status: "disabled" } }),
        status: "pending", contact, contactExpiresAt: new Date(+endsAt + contactRetentionMs),
      }], { session });
      await TableSlot.insertMany(slots.map(slotStart => ({
        tableId: table._id, slotStart, reservationId: reservation._id,
      })), { session, ordered: true });
      await notifyReservation("new", reservation, session);
      return reservation;
    });
  } catch (error) {
    if (error.code === 11000) throw new BookingError(409, "conflict");
    throw error;
  }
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
  const tables = await DiningTable.find({ active: true }).sort({ capacity: 1, number: 1 }).lean();
  for (const row of rows) await mongoose.connection.transaction(async session => {
    const blocked = new Set((await TableSlot.distinct("tableId", {
      slotStart: { $gte: row.startsAt, $lt: row.blockedUntil },
    }).session(session)).map(String));
    const table = tables.find(candidate => candidate.capacity >= row.guestCount && !blocked.has(String(candidate._id)));
    if (!table) return;
    const available = await ReservationWait.findOneAndUpdate({ _id: row._id, status: "waiting", startsAt: { $gt: now } },
      { $set: { status: "available", matchedTable: table.number } }, { new: true, session }).select("+contact");
    if (available) await notifyReservation("wait_available",
      { _id: available._id, tableNumber: table.number, startsAt: row.startsAt, guestCount: row.guestCount },
      session, available.contact);
  });
}

module.exports = { initializeReservations, maintainReservations, expireReservations, createReservation, changeReservation,
  encryptContact, revealContact, reservationRecipient, reservationIdentity, maintainReservationQueue, planKey };
