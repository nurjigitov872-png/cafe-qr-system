const mongoose = require("mongoose");

const schema = new mongoose.Schema({
  startsAt: { type: Date, required: true },
  endsAt: { type: Date, required: true },
  blockedUntil: { type: Date, required: true },
  guestCount: { type: Number, required: true },
  status: { type: String, enum: ["waiting", "available", "cancelled", "expired"], default: "waiting" },
  contact: { type: String, select: false },
  telegramOwner: { type: String, select: false, index: true },
  requestKey: { type: String, select: false, unique: true, sparse: true },
  matchedTable: Number,
  matchedTables: { type: [Number], default: undefined },
}, { timestamps: true, autoCreate: false, autoIndex: false });
schema.index({ status: 1, startsAt: 1, createdAt: 1 });

module.exports = mongoose.model("ReservationWait", schema);
