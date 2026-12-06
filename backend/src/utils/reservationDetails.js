const { createHmac, timingSafeEqual } = require("node:crypto");
const { getSecret } = require("../middleware/auth");
const { BookingError } = require("./bookingTime");
const Product = require("../models/Product");

const objectId = /^[a-f0-9]{24}$/;
const defaultZones = Object.freeze([
  { id: "vip", name: "VIP" }, { id: "panorama", name: "Panorama" },
  { id: "romantic", name: "Romantic" }, { id: "family", name: "Family" },
]);

function publicTable(table, positions = []) {
  const { number, capacity, active, photo } = table;
  const zone = table.zone || (number <= 3 ? "romantic" : number <= 6 ? "panorama" : number <= 9 ? "vip" : "family");
  return { number, capacity, active, photo, zone, position: positions.find(position => position.number === number) };
}

function ticketFor(id) {
  const value = String(id);
  const tag = createHmac("sha256", getSecret()).update("smart-cafe:reservation-ticket:v1:").update(value).digest("base64url");
  return "cafe-booking." + value + "." + tag;
}

function ticketId(value) {
  if (typeof value !== "string") return null;
  const parts = value.trim().match(/^cafe-booking\.([a-f0-9]{24})\.[A-Za-z0-9_-]{43}$/);
  if (!parts) return null;
  const normalized = value.trim();
  return timingSafeEqual(Buffer.from(normalized), Buffer.from(ticketFor(parts[1]))) ? parts[1] : null;
}

async function reservationDetails(body) {
  const { occasion, note, preorder } = body;
  if (occasion && !["birthday", "romantic", "business"].includes(occasion)) throw new BookingError(400, "invalid");
  if (note !== undefined && (typeof note !== "string" || note.length > 300 || /[\0-\x1f]/.test(note))) {
    throw new BookingError(400, "invalid");
  }
  const result = { occasion: occasion || undefined, note: note?.trim() || undefined };
  if (preorder === undefined) return result;
  if (!Array.isArray(preorder) || preorder.length > 12 ||
      preorder.some(item => typeof item?.productId !== "string" || !objectId.test(item.productId) ||
        !Number.isInteger(item.qty) || item.qty < 1 || item.qty > 12) ||
      new Set(preorder.map(item => item.productId)).size !== preorder.length) throw new BookingError(400, "invalid");
  if (!preorder.length) return result;
  const products = await Product.find({ _id: { $in: preorder.map(item => item.productId) },
    available: { $ne: false }, hidden: { $ne: true } }).select("name").lean();
  if (products.length !== preorder.length) throw new BookingError(409, "conflict");
  const names = new Map(products.map(product => [String(product._id), product.name]));
  return { ...result, preorder: preorder.map(({ productId, qty }) => ({ productId, qty, name: names.get(productId) })) };
}

module.exports = { defaultZones, publicTable, ticketFor, ticketId, reservationDetails };
