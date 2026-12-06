const policy = require("./paymentPolicy");
const settings = require("./paymentSettings");
const { MBankApiProvider, ManualQRProvider } = require("./paymentProviders");
const { BookingError } = require("./bookingTime");

const activeOrders = ["pending", "confirmed", "preparing", "ready", "served"];

async function checkout(total, provider) {
  if (!provider) return {};
  if (provider === "finik") {
    const finik = require("./finikCheckout");
    const credentials = await finik.configured();
    if (!credentials || !Number.isSafeInteger(Math.round(total * 100)) || Math.round(total * 100) <= 0) {
      throw new BookingError(503, "finik_unavailable");
    }
    return { status: "awaiting_payment", paymentMethod: "online", payment: {
      ...policy.newPayment(total, provider), expiresAt: new Date(Date.now() + finik.lifetime), finikAccountId: credentials.accountId,
    } };
  }
  if (["mbank", ManualQRProvider.id].includes(provider)) {
    const config = await settings.current();
    if ((config.mode === "manual") !== (provider === ManualQRProvider.id)) {
      throw new BookingError(409, "payment_mode_changed");
    }
    if (config.mode === "manual") {
      if (!config.assetId || !config.recipient) throw new BookingError(409, "payment_qr_required");
      const payment = policy.newPayment(total, provider);
      return { paymentMethod: "online", payment: { ...payment, qrAsset: config.assetId, recipient: config.recipient } };
    }
  }
  return { paymentMethod: provider === "cash" ? "cash" : "online", payment: policy.newPayment(total, provider) };
}

function transition(Order, match, status, audit, legacyPaymentStatus) {
  return Order.findOneAndUpdate(match, {
    $set: { "payment.status": status, ...(legacyPaymentStatus && { paymentStatus: legacyPaymentStatus }) },
    $push: { "payment.history": { status, at: new Date(), ...audit } },
  }, { new: true });
}

function manualReport(Order, orderId) {
  return transition(Order, {
    _id: orderId, "payment.provider": ManualQRProvider.id, "payment.status": "pending", status: { $in: activeOrders },
  }, "review", { source: "customer" });
}

function normalizeTransaction(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9 -]{4,96}$/.test(value)) return null;
  const normalized = value.toUpperCase().replace(/[ -]/g, "");
  return /^[A-Z0-9]{4,80}$/.test(normalized) ? normalized : null;
}

function manualDecision(Order, orderId, { action, transaction } = {}, actor) {
  if (!["approve", "reject"].includes(action)) throw new BookingError(400, "invalid_payment_decision");
  const approve = action === "approve";
  const ref = approve ? normalizeTransaction(transaction) : undefined;
  if (approve && !ref) throw new BookingError(400, "invalid_payment_transaction");
  return transition(Order, {
    _id: orderId, "payment.provider": ManualQRProvider.id, "payment.status": "review", status: { $in: activeOrders },
  }, approve ? "paid" : "failed", { source: "staff", actor, ...(approve && { bankTransaction: ref }) }, approve ? "paid" : "failed");
}

function countsTowardRevenue(order) {
  const payment = order.payment;
  return !policy.providers[payment?.provider]?.demo && (payment?.provider !== ManualQRProvider.id || payment.status === "paid");
}

module.exports = { ...policy, countsTowardRevenue, checkout, transition, manualReport, manualDecision, settings, activeOrders, bankApi: MBankApiProvider };
