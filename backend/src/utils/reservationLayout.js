const mongoose = require("mongoose");
const DiningTable = require("../models/DiningTable");
const FloorPlan = require("../models/FloorPlan");
const Reservation = require("../models/Reservation");
const { BookingError } = require("./bookingTime");
const { defaultZones } = require("./reservationDetails");

const planKey = "restaurant";
const zonesFor = plan => [...defaultZones, ...(plan.zones || [])];
const zoneSlug = /^[a-z][a-z0-9-]{0,23}$/;
const validNumber = value => Number.isInteger(value) && value >= 1 && value <= 99;

function positionFor(number, row, column) {
  if (!Number.isInteger(row) || row < 1 || row > 8 ||
      !Number.isInteger(column) || column < 1 || column > 6) throw new BookingError(400, "invalid");
  return { number, row, column };
}

async function updateLayout(body = {}) {
  const { action, revision } = body;
  if (!Number.isSafeInteger(revision) || revision < 0) throw new BookingError(400, "invalid");
  return mongoose.connection.transaction(async session => {
    const version = revision === 0 ? { $or: [{ revision: 0 }, { revision: { $exists: false } }] } : { revision };
    const plan = await FloorPlan.findOneAndUpdate({ key: planKey, ...version },
      { $inc: { revision: 1 } }, { new: true, session });
    if (!plan) throw new BookingError(409, "conflict");
    if (action === "zone") {
      const { id, name } = body;
      if (typeof id !== "string" || !zoneSlug.test(id) || typeof name !== "string" ||
          !name.trim() || name.length > 40 || /[\0-\x1f]/.test(name) || zonesFor(plan).some(zone => zone.id === id) ||
          plan.zones.length >= 12) throw new BookingError(400, "invalid");
      plan.zones.push({ id, name: name.trim() });
    } else {
      const { number } = body;
      if (!validNumber(number)) throw new BookingError(400, "invalid");
      const table = await DiningTable.findOne({ number }).session(session);
      if (action === "move" || action === "table") {
        const position = positionFor(number, body.row, body.column);
        if (plan.positions.some(item => item.number !== number && item.row === position.row && item.column === position.column)) {
          throw new BookingError(409, "conflict");
        }
        plan.positions = [...plan.positions.filter(item => item.number !== number), position];
      }
      if (action === "move") {
        if (!table) throw new BookingError(404, "missing");
      } else if (action === "table" || action === "archive") {
        const { capacity, zone, photo } = body;
        if (action === "archive" && !table) throw new BookingError(404, "missing");
        if (action === "table" && (!validNumber(capacity) || !zonesFor(plan).some(item => item.id === zone) ||
            typeof body.active !== "boolean" || !validPhoto(photo))) throw new BookingError(400, "invalid");
        const current = table || new DiningTable({ number });
        const active = action === "table" && body.active;
        if (table && (!active || capacity < table.capacity) && await Reservation.exists({
          tableId: table._id, endsAt: { $gt: new Date() },
          $or: [{ status: { $in: ["confirmed", "arrived"] } }, { status: "pending", holdUntil: { $gt: new Date() } }],
          ...(active && { guestCount: { $gt: capacity } }),
        }).session(session)) throw new BookingError(409, "conflict");
        current.active = active;
        if (action === "table") current.set({ capacity, zone, photo: photo || undefined });
        await current.save({ session });
      } else throw new BookingError(400, "invalid");
    }
    await plan.save({ session });
    return { revision: plan.revision };
  });
}

function validPhoto(value) {
  if (value === undefined || value === "") return true;
  if (typeof value !== "string" || value.length > 300) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch { return false; }
}

module.exports = { updateLayout, zonesFor };
