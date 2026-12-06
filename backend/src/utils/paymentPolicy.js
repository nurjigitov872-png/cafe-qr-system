const { createHmac, timingSafeEqual, randomUUID } = require("node:crypto");
const { CashPaymentProvider, ManualQRProvider, DemoPaymentProvider } = require("./paymentProviders");

const enabled = (env = process.env) => env.APP_ENV === "staging" && env.SMART_PAYMENT_ENABLED === "true";
const manualEnabled = (env = process.env) => enabled(env) && env.SMART_PAYMENT_MANUAL_ENABLED === "true";
const demo = DemoPaymentProvider(verifyDemoEvent);
const finik = Object.freeze({ id: "finik", demo: true, settlement: "webhook" });
const providers = Object.freeze({ cash: CashPaymentProvider, mbank_manual: ManualQRProvider, mbank: demo, o_dengi: demo, bank_qr: demo, finik });
const checkoutProviders = ["cash", "mbank", "bank_qr"];
const demoLifetime = 30 * 60_000;
const statuses = ["pending", "review", "paid", "failed", "expired", "cancelled", "refunded"];
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const validProvider = value => typeof value === "string" && Object.hasOwn(providers, value);

function checkoutProvider(body) {
  if (body?.paymentProvider === "finik" && !enabled()) {
    const { BookingError } = require("./bookingTime");
    throw new BookingError(503, "finik_unavailable");
  }
  if (!enabled() || body?.paymentProvider === undefined) return undefined;
  if (body.paymentProvider !== "finik" && !checkoutProviders.includes(body.paymentProvider) && !(manualEnabled() && body.paymentProvider === ManualQRProvider.id)) {
    const { BookingError } = require("./bookingTime");
    throw new BookingError(400, "invalid_payment_provider");
  }
  return body.paymentProvider;
}

function effectiveStatus(payment, orderStatus, now = Date.now()) {
  if (["pending", "review"].includes(payment.status) && orderStatus === "cancelled") return "cancelled";
  if (payment.status !== "pending") return payment.status;
  return payment.expiresAt && +payment.expiresAt <= now ? "expired" : "pending";
}

function newPayment(total, provider) {
  const amount = Math.round(total * 100);
  if (!Number.isSafeInteger(amount) || amount < 0) throw new Error("Invalid payment amount");
  return {
    id: randomUUID(), amount, currency: "KGS", provider: provider ?? "cash", status: "pending", history: [],
    ...(provider && { providerLocked: true }),
    ...(providers[provider]?.demo && { expiresAt: new Date(Date.now() + demoLifetime) }),
  };
}

function verifyDemoEvent(provider, raw, timestamp, signature, secret, now = Date.now()) {
  if (!Buffer.isBuffer(raw) ||
      typeof secret !== "string" || !/^[a-f0-9]{64}$/i.test(secret) ||
      !/^\d{10}$/.test(timestamp ?? "") || Math.abs(now - Number(timestamp) * 1000) > 300_000 ||
      !/^[a-f0-9]{64}$/i.test(signature ?? "")) return null;
  const expected = createHmac("sha256", Buffer.from(secret, "hex")).update(provider + "." + timestamp + ".").update(raw).digest();
  if (!timingSafeEqual(expected, Buffer.from(signature, "hex"))) return null;
  try {
    const { paymentId, eventId, status, amount, currency } = JSON.parse(raw);
    if (!uuid.test(paymentId) || !uuid.test(eventId) || typeof paymentId !== "string" || typeof eventId !== "string" ||
        !["paid", "failed", "expired", "cancelled", "refunded"].includes(status) || !Number.isSafeInteger(amount) || amount < 0 || currency !== "KGS") return null;
    return { paymentId, eventId, status, amount, currency };
  } catch { return null; }
}

module.exports = { enabled, manualEnabled, providers, statuses, validProvider, newPayment, uuid, checkoutProvider, checkoutProviders, effectiveStatus, demoLifetime };
