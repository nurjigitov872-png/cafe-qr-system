const mongoose = require("mongoose");
const { createCipheriv, createDecipheriv, randomBytes, randomUUID } = require("node:crypto");
const { BookingError } = require("./bookingTime");
const { manualEnabled } = require("./paymentPolicy");

const settings = () => mongoose.connection.collection("smartPaymentSettings");
const assets = () => mongoose.connection.collection("smartPaymentQrAssets");
const configId = "current";
const pngSignature = Buffer.from("89504e470d0a1a0a", "hex");

function key() {
  const secret = process.env.SMART_PAYMENT_QR_STORAGE_KEY;
  if (!/^[a-f0-9]{64}$/i.test(secret || "")) throw new Error("Payment QR encryption configuration missing");
  return Buffer.from(secret, "hex");
}

async function current() {
  if (!manualEnabled()) return { mode: "demo" };
  return (await settings().findOne({ _id: configId })) || { mode: "demo" };
}

function view(record) {
  return { mode: record.mode, recipient: record.recipient || "", hasQr: Boolean(record.assetId), bankApiEnabled: false };
}

async function update({ mode, recipient } = {}, actor) {
  if (mode === "bank_api") throw new BookingError(409, "payment_api_disabled");
  if (!["demo", "manual"].includes(mode) ||
      typeof recipient !== "string" || recipient.length > 100 || /[\u0000-\u001f\u007f]/.test(recipient)) {
    throw new BookingError(400, "invalid_payment_settings");
  }
  const record = await current();
  const name = recipient.trim();
  if (mode === "manual" && (!name || !record.assetId)) throw new BookingError(409, "payment_qr_required");
  const filter = { _id: configId, ...(mode === "manual" && { assetId: record.assetId }) };
  const result = await settings().findOneAndUpdate(filter, {
    $set: { mode, recipient: name, updatedAt: new Date(), actor },
  }, { upsert: mode === "demo", returnDocument: "after" });
  if (!result) throw new BookingError(409, "payment_qr_required");
  return view(result);
}

async function normalizeImage(input) {
  const isPng = Buffer.isBuffer(input) && input.subarray(0, 8).equals(pngSignature);
  const isJpeg = Buffer.isBuffer(input) && input[0] === 0xff && input[1] === 0xd8 && input[2] === 0xff;
  if (!isPng && !isJpeg) throw new BookingError(400, "invalid_payment_image");
  const sharp = require("sharp");
  try {
    const image = sharp(input, { limitInputPixels: 2_000_000, failOn: "warning", autoOrient: true });
    const { format, width, height, pages } = await image.metadata();
    if (format !== (isPng ? "png" : "jpeg") || width < 128 || height < 128 || (pages && pages !== 1)) {
      throw new Error("Unsupported image");
    }
    return await image.resize({ width: 768, height: 768, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#fff" }).png().toBuffer();
  } catch { throw new BookingError(400, "invalid_payment_image"); }
}

async function upload(input, actor) {
  const bytes = await normalizeImage(input);
  const assetId = randomUUID();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  cipher.setAAD(Buffer.from(assetId));
  const ciphertext = Buffer.concat([cipher.update(bytes), cipher.final()]);
  await assets().insertOne({ _id: assetId, ciphertext, iv, tag: cipher.getAuthTag(), createdAt: new Date() });
  const record = await settings().findOneAndUpdate({ _id: configId }, {
    $set: { assetId, mode: "demo", actor, updatedAt: new Date() },
  }, { upsert: true, returnDocument: "after" });
  return view(record);
}

async function remove(actor) {
  const record = await settings().findOneAndUpdate({ _id: configId }, {
    $set: { mode: "demo", actor, updatedAt: new Date() }, $unset: { assetId: "" },
  }, { upsert: true, returnDocument: "after" });
  return view(record);
}

async function image(assetId) {
  if (!assetId) return null;
  const record = await assets().findOne({ _id: assetId });
  if (!record) return null;
  const cipher = createDecipheriv("aes-256-gcm", key(), record.iv.value());
  cipher.setAAD(Buffer.from(assetId));
  cipher.setAuthTag(record.tag.value());
  return Buffer.concat([cipher.update(record.ciphertext.value()), cipher.final()]);
}

module.exports = { current, view, update, upload, remove, image };
