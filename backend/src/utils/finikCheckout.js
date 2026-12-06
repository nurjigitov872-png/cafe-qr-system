const { randomUUID } = require("node:crypto");
const Order = require("../models/Order");
const { BookingError } = require("./bookingTime");
const { decryptCredentials } = require("./finikCredentials");
const { createFinikPayment } = require("./finikWebSdk");

const lifetime = 15 * 60_000;
let ready = false;
const markReady = () => { ready = true; };
const settings = () => Order.db.collection("finik_settings");
const validMaster = () => /^[a-f0-9]{64}$/i.test(process.env.FINIK_CREDENTIALS_MASTER_KEY || "");

function origins() {
  if (process.env.APP_ENV !== "staging" || !validMaster()) return null;
  try {
    const backend = new URL(process.env.FINIK_PUBLIC_ORIGIN);
    const frontend = new URL(process.env.CLIENT_URL);
    if ([backend, frontend].some(url => url.protocol !== "https:" || url.href !== url.origin + "/")) return null;
    return { backend, frontend };
  } catch { return null; }
}

async function configured(requireEnabled = true) {
  if (!ready || !origins()) return null;
  const row = await settings().findOne({ _id: "beta" });
  if (!row?.encrypted || (requireEnabled && row.enabled !== true)) return null;
  try { return decryptCredentials(row.encrypted); } catch { return null; }
}

function urls(order) {
  const { backend, frontend } = origins();
  const path = order.channel === "delivery" ? "/delivery/order/" : "/my-order/";
  return {
    webhook: new URL("/api/payments/finik/webhook", backend).href,
    redirect: new URL(path + order._id, frontend).href,
  };
}

async function start(orderId, now = new Date()) {
  let order = await Order.findOne({ _id: orderId, "payment.provider": "finik" })
    .select("+payment.finikUrl +payment.finikAccountId");
  if (!order) throw new BookingError(404, "missing");
  if (["awaiting_payment", "payment_expired"].includes(order.status) && +order.payment.expiresAt <= +now) {
    const credentials = await configured();
    if (!credentials) throw new BookingError(503, "finik_unavailable");
    // A create request that may have reached Finik needs reconciliation before another ID can be issued.
    order = await Order.findOneAndUpdate({
      _id: orderId, "payment.id": order.payment.id, status: { $in: ["awaiting_payment", "payment_expired"] },
      "payment.status": { $in: ["expired", "pending"] }, "payment.expiresAt": { $lte: now },
      "payment.finikDispatched": { $ne: true },
    }, { $set: {
      status: "awaiting_payment", "payment.status": "pending", "payment.id": randomUUID(),
      "payment.expiresAt": new Date(+now + lifetime), "payment.finikAccountId": credentials.accountId,
    } }, { new: true }).select("+payment.finikUrl +payment.finikAccountId");
    if (!order) throw new BookingError(409, "finik_expired");
  }
  if (order.status !== "awaiting_payment" || order.payment.status !== "pending") throw new BookingError(409, "finik_unavailable");
  if (+order.payment.expiresAt <= +now) throw new BookingError(409, "finik_expired");
  if (order.payment.finikUrl) return order.payment.finikUrl;
  const credentials = await configured();
  if (!credentials || credentials.accountId !== order.payment.finikAccountId) throw new BookingError(503, "finik_unavailable");
  const scope = { _id: orderId, status: "awaiting_payment", "payment.id": order.payment.id,
    "payment.status": "pending", "payment.expiresAt": { $gt: now }, "payment.finikUrl": { $exists: false } };
  const lease = randomUUID();
  if (!(await Order.updateOne({ ...scope, $or: [
    { "payment.finikLeaseUntil": { $exists: false } }, { "payment.finikLeaseUntil": { $lte: now } },
  ] }, { $set: { "payment.finikLease": lease, "payment.finikDispatched": true,
    "payment.finikLeaseUntil": new Date(+now + 20_000) } })).modifiedCount) {
    throw new BookingError(409, "finik_in_progress");
  }
  try {
    const link = await createFinikPayment(credentials,
      { id: order.payment.id, currency: order.payment.currency, amount: order.payment.amount, expiresAt: +order.payment.expiresAt },
      urls(order));
    const saved = await Order.updateOne({ ...scope, "payment.finikLease": lease }, { $set: { "payment.finikUrl": link } });
    if (!saved.modifiedCount) throw new BookingError(409, "finik_unavailable");
    return link;
  } finally {
    await Order.updateOne({ _id: orderId, "payment.finikLease": lease },
      { $unset: { "payment.finikLease": "", "payment.finikLeaseUntil": "" } });
  }
}

module.exports = { configured, origins, urls, settings, start, lifetime, markReady };
