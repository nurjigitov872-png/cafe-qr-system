const { createHmac, timingSafeEqual } = require("node:crypto");
const { uuid } = require("./paymentPolicy");

const providers = ["mbank", "bank_qr"];

function digest(payment, secret) {
  return createHmac("sha256", secret).update(JSON.stringify([
    "smart-cafe:staging:demo-qr:v1", payment.id, payment.provider, payment.amount, payment.currency, +payment.expiresAt,
  ])).digest();
}

function issue(payment, secret) {
  return payment.id + "." + digest(payment, secret).toString("base64url");
}

function parse(authorization) {
  const token = /^Bearer ([a-f0-9-]{36})\.([A-Za-z0-9_-]{43})$/i.exec(authorization ?? "");
  return token && uuid.test(token[1]) ? { id: token[1], signature: token[2] } : null;
}

function verify(token, payment, secret) {
  if (!payment.expiresAt) return false;
  const expected = digest(payment, secret).toString("base64url");
  return timingSafeEqual(Buffer.from(token.signature), Buffer.from(expected));
}

function publicView({ id, provider, amount, currency, status }) {
  return { id, provider, amount, currency, status, demo: true };
}

module.exports = { providers, issue, parse, verify, publicView };
