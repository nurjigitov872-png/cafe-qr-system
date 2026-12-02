import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { deliveryLabel } from "../src/i18n/delivery.js";
import { isGpsFresh } from "../src/utils/gpsFreshness.mjs";

test("GPS freshness uses server age and monotonic elapsed time across UTC offsets and new samples", () => {
  const observed = "2026-09-19T10:00:00.000Z";
  const old = "2026-09-19T15:59:31.000+06:00";
  assert.equal(isGpsFresh(old, observed, 50_000, 51_000), true);
  assert.equal(isGpsFresh(old, observed, 50_000, 51_001), false);
  assert.equal(isGpsFresh("2026-09-19T10:00:04.000Z", "2026-09-19T10:00:05.000Z", 51_002, 51_002), true);
  assert.equal(isGpsFresh("2026-09-19T10:00:06.000Z", observed, 50_000, 50_000), false);
  assert.equal(isGpsFresh(old, null, 50_000, 50_000), false);
});
import { paymentLabel } from "../src/i18n/payments.js";
import { smartTelegramLabel } from "../src/i18n/smartTelegram.js";

test("Delivery labels cover the customer, courier and logistics flows in four languages", () => {
  for (const key of ["delivery", "logistics", "address", "en_route", "code", "stale", "background", "tariffs", "activate", "deactivate", "resetPassword", "newPassword", "courier_busy", "courier_unavailable"]) {
    for (const language of ["ky", "ru", "en", "tr"]) assert.notEqual(deliveryLabel(language, key), key);
  }
});

test("Payment statuses, controls and DEMO notice are available in four languages", () => {
  for (const key of ["title", "cash", "bank_qr", "pending", "paid", "failed", "expired", "cancelled", "refunded", "confirm", "notice", "refundPending", "amount", "paymentId", "status", "details", "refresh", "order", "loading", "scanQr", "openDemo", "confirmDemo", "demoConfirmed", "qrUnavailable", "settings", "manualQr", "recipient", "reportPaid", "review", "transaction", "approve", "reject", "actualStatistics", "demoStatistics"]) {
    for (const language of ["ky", "ru", "en", "tr"]) assert.notEqual(paymentLabel(language, key), key);
  }
});

test("Telegram delivery states and retry controls are translated in four languages", () => {
  for (const key of ["queued", "sending", "retrying", "sent", "failed", "unknown", "issues", "rate_limited", "nextAttempt"]) {
    for (const language of ["ky", "ru", "en", "tr"]) assert.notEqual(smartTelegramLabel(language, key), key);
  }
});

test("Delivery requests preserve idempotency and keep GPS and contact responses out of browser cache", async () => {
  const source = fs.readFileSync(new URL("../src/services/delivery.js", import.meta.url), "utf8")
    .replace('import { telegramCustomerHeaders } from "./customerTelegram";', 'const telegramCustomerHeaders = async () => ({});').replace('import { API } from "../config/connections.js";', 'const API = "https://staging.invalid/api";')
    .replace('import { authHeaders } from "./api.js";', 'const authHeaders = () => ({ Authorization: "Bearer admin-test" });');
  const api = await import("data:text/javascript;base64," + Buffer.from(source).toString("base64"));
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    calls.push({ url, ...options });
    return { ok: true, status: options.method === "PATCH" ? 204 : 200, json: async () => ({}) };
  };
  try {
    const point = { lat: 42.87, lng: 74.57 };
    await api.deliveryRequest("/orders", { method: "POST", body: { point }, requestId: "synthetic" });
    await api.deliveryRequest("/orders/owner", { token: "order-test" });
    await api.deliveryRequest("/courier/orders/owner/gps", { method: "PATCH", token: "courier-test", body: point });
    assert.equal(calls[0].headers["Idempotency-Key"], "synthetic");
    assert.equal(calls[1].headers.Authorization, "Bearer order-test");
    assert.equal(calls[2].headers.Authorization, "Bearer courier-test");
    assert.deepEqual(JSON.parse(calls[2].body), point);
    assert.ok(calls.every(call => call.cache === "no-store" && call.redirect === "error"));
  } finally { globalThis.fetch = original; }
});
