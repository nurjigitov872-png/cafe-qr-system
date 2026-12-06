const mongoose = require("mongoose");
const { Schema } = mongoose;

const contact = new Schema({
  _id: String,
  subscribed: { type: Boolean, default: false },
  consentUpdate: Number,
}, { timestamps: true });
contact.index({ subscribed: 1, _id: 1 });

const campaign = new Schema({
  photo: String,
  title: String,
  text: String,
  button: String,
  path: String,
  startsAt: Date,
  endsAt: Date,
  published: { type: Boolean, default: false },
  cursor: { type: String, default: "" },
  expanded: { type: Boolean, default: false },
}, { timestamps: true });
campaign.index({ published: 1, expanded: 1, startsAt: 1 });

const job = new Schema({
  _id: String,
  chat: String,
  reservationRecipient: String,
  campaign: Schema.Types.ObjectId,
  text: String,
  method: String,
  payload: Schema.Types.Mixed,
  due: Date,
  expires: Date,
  attempts: { type: Number, default: 0 },
}, { timestamps: true });
job.index({ due: 1 });
job.index({ expires: 1 }, { expireAfterSeconds: 0 });

const slot = new Schema({ _id: String, next: Date });

module.exports = {
  Contact: mongoose.model("CustomerTelegramContact", contact),
  Campaign: mongoose.model("CustomerTelegramCampaign", campaign),
  Job: mongoose.model("CustomerTelegramJob", job),
  Slot: mongoose.model("CustomerTelegramSlot", slot),
};
