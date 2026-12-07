const mongoose = require("mongoose");

const schema = new mongoose.Schema({
  tableId: { type: mongoose.Schema.Types.ObjectId, ref: "DiningTable", required: true },
  tableNumber: { type: Number, required: true },
  tableIds: { type: [mongoose.Schema.Types.ObjectId], default: undefined },
  tableNumbers: { type: [Number], default: undefined },
  zone: String,
  capacity: Number,
  guestCount: { type: Number, required: true },
  startsAt: { type: Date, required: true },
  endsAt: { type: Date, required: true },
  status: { type: String, enum: ["pending", "confirmed", "arrived", "completed", "cancelled", "no_show", "expired"], required: true },
  holdUntil: { type: Date, required: true },
  contact: { type: String, select: false },
  telegramOwner: { type: String, select: false, index: true },
  contactExpiresAt: { type: Date, required: true },
  blockedUntil: Date,
  occasion: { type: String, enum: ["birthday", "romantic", "business"] },
  preorder: [{ _id: false, productId: mongoose.Schema.Types.ObjectId, name: String, qty: Number }],
  reminderQueuedAt: Date,
  deposit: { _id: false, provider: { type: String, enum: ["finik"] }, status: { type: String, enum: ["disabled"] } },
}, { timestamps: true, autoCreate: false, autoIndex: false });
schema.index({ status: 1, holdUntil: 1 });
schema.index({ startsAt: 1 });
schema.index({ contactExpiresAt: 1 });
schema.index({ tableId: 1, status: 1, startsAt: 1 });
schema.index({ tableIds: 1, status: 1, startsAt: 1 }, { sparse: true });

module.exports = mongoose.model("Reservation", schema);
