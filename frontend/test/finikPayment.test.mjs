import { test } from "node:test";
import assert from "node:assert/strict";
import { betaPaymentUrl } from "../src/utils/finikPayment.mjs";
import { kitchenQueue, buildAnalytics } from "../src/utils/adminData.js";

test("Finik customer and admin links accept only the official Beta origin", () => {
  assert.equal(betaPaymentUrl("https://beta.qr.finik.kg/#test"), "https://beta.qr.finik.kg/#test");
  for (const link of [undefined, "/#test", "http://beta.qr.finik.kg", "https://qr.finik.kg",
    "https://beta.qr.finik.kg.invalid/#test", "https://user@beta.qr.finik.kg", "javascript:alert(1)"]) {
    assert.equal(betaPaymentUrl(link), null);
  }
});

test("confirmed Finik orders appear in the next kitchen queue without adding Beta revenue", () => {
  const createdAt = new Date().toISOString();
  const confirmed = { _id: "confirmed", status: "confirmed", createdAt, totalAmount: 100, paymentDemo: true, items: [] };
  const pending = { _id: "awaiting", status: "awaiting_payment", createdAt, totalAmount: 100, paymentDemo: true, items: [] };
  assert.deepEqual(kitchenQueue([confirmed, pending], "pending"), [confirmed]);
  assert.equal(buildAnalytics([confirmed]).todayRevenue, 0);
});
