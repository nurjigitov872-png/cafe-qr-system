const test = require("node:test");
const assert = require("node:assert/strict");
const { generateKeyPairSync, sign, verify, randomUUID } = require("node:crypto");
const { betaCredentials, createFinikPayment, verifyFinikWebhook } = require("../src/utils/finikWebSdk");
const { encryptCredentials, decryptCredentials } = require("../src/utils/finikCredentials");
const { publishFulfillableOrder } = require("../src/utils/finikFulfillment");
const Order = require("../src/models/Order");

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});
const config = {
  FINIK_ACCOUNT_ID: "test-merchant",
  FINIK_API_KEY: "test-key",
  FINIK_API_URL: "https://beta.api.acquiring.averspay.kg",
  FINIK_CREATE_API_MODE: "web_sdk",
  FINIK_PLATFORM_MANAGED_MERCHANTS: "false",
  FINIK_WEBHOOK_SIGNATURE_HEADER: "signature",
  FINIK_PRIVATE_PEM: privateKey,
};
const now = 1790000000000;
const host = "cafe.invalid";
const hookPath = "/api/payments/finik/webhook";

test("Beta credentials require an RSA key and reject production and non-staging configuration", () => {
  assert.ok(betaCredentials(config, "staging"));
  assert.equal(betaCredentials({ ...config, FINIK_PRIVATE_PEM: "" }, "staging"), null);
  assert.equal(betaCredentials(config, "production"), null);
  assert.equal(betaCredentials({ ...config, FINIK_API_URL: "https://api.acquiring.averspay.kg" }, "staging"), null);
});

test("creates a signed fixed-amount Beta QR payment without following redirects", async () => {
  const id = randomUUID();
  const urls = { webhook: "https://" + host + hookPath, redirect: "https://cafe.invalid/my-order" };
  const attempt = { id, amount: 12345, currency: "KGS", expiresAt: now + 60_000 };
  const link = await createFinikPayment(betaCredentials(config, "staging"), attempt, urls, async (url, request) => {
    assert.equal(url, config.FINIK_API_URL + "/v1/payment");
    assert.equal(request.redirect, "manual");
    const body = JSON.parse(request.body);
    assert.deepEqual(body, {
      Amount: 123.45, Currency: "KGS", CardType: "FINIK_QR", PaymentId: id, RedirectUrl: urls.redirect,
      Data: { accountId: "test-merchant", name_en: "SMART CAFÉ", webhookUrl: urls.webhook, endDate: attempt.expiresAt },
    });
    const canonical = [
      "post", "/v1/payment", "host:beta.api.acquiring.averspay.kg&x-api-key:test-key&x-api-timestamp:" + now,
      JSON.stringify({
        Amount: body.Amount, CardType: body.CardType, Currency: body.Currency, Data: body.Data,
        PaymentId: id, RedirectUrl: urls.redirect,
      }),
    ].join("\n");
    assert.ok(verify("RSA-SHA256", Buffer.from(canonical), publicKey, Buffer.from(request.headers.signature, "base64")));
    return new Response(null, { status: 302, headers: { location: "https://beta.qr.finik.kg/#test" } });
  }, now);
  assert.equal(link, "https://beta.qr.finik.kg/#test");
  await assert.rejects(createFinikPayment(betaCredentials(config, "staging"), attempt, urls,
    async () => new Response(null, { status: 302, headers: { location: "https://qr.finik.kg/#test" } }), now));
});

test("webhook signatures bind status, identifiers, amount, host and timestamp", async () => {
  const paymentId = randomUUID();
  const signed = { amount: 123.45, fields: { paymentId }, status: "SUCCEEDED", transactionId: "beta-transaction" };
  const canonical = ["post", hookPath, "host:" + host + "&x-api-timestamp:" + now, JSON.stringify(signed)].join("\n");
  const headers = { host, "x-api-timestamp": String(now), signature: sign("RSA-SHA256", Buffer.from(canonical), privateKey).toString("base64") };
  const encode = body => Buffer.from(JSON.stringify(body));
  assert.deepEqual(await verifyFinikWebhook(headers, encode(signed), host, now, publicKey),
    { paymentId, transactionId: "beta-transaction", amount: 12345, currency: "KGS" });
  for (const changed of [
    { ...signed, amount: 123.46 }, { ...signed, status: "FAILED" },
    { ...signed, transactionId: "another-transaction" }, { ...signed, fields: { paymentId: randomUUID() } },
  ]) assert.equal(await verifyFinikWebhook(headers, encode(changed), host, now, publicKey), null);
  assert.equal(await verifyFinikWebhook(headers, encode(signed), host, now + 300_001, publicKey), null);
  assert.equal(await verifyFinikWebhook(headers, encode(signed), "other.invalid", now, publicKey), null);
  assert.equal(await verifyFinikWebhook(headers, encode(signed), host, now), null);
});

test("credential records authenticate ciphertext and require the staging master key", () => {
  const env = { APP_ENV: "staging", FINIK_CREDENTIALS_MASTER_KEY: "a1".repeat(32) };
  const first = encryptCredentials(config, env);
  assert.notDeepEqual(first, encryptCredentials(config, env));
  assert.equal(JSON.stringify(first).includes(config.FINIK_API_KEY), false);
  assert.equal(JSON.stringify(first).includes(privateKey), false);
  assert.deepEqual(decryptCredentials(first, env), betaCredentials(config, "staging"));
  assert.throws(() => decryptCredentials(first, { ...env, FINIK_CREDENTIALS_MASTER_KEY: "b2".repeat(32) }));
  assert.throws(() => decryptCredentials(first, { ...env, APP_ENV: "production" }));
});

test("unpaid and expired Finik orders cannot publish kitchen or Telegram creation events", async () => {
  const sent = [];
  const publish = () => sent.push("kitchen", "telegram");
  for (const order of [
    { status: "awaiting_payment", payment: { provider: "finik", status: "pending" } },
    { status: "payment_expired", payment: { provider: "finik", status: "expired" } },
    { status: "confirmed", payment: { provider: "finik", status: "pending" } },
  ]) await publishFulfillableOrder(order, publish);
  assert.deepEqual(sent, []);
  await publishFulfillableOrder({ status: "confirmed", payment: { provider: "finik", status: "paid" } }, publish);
  await publishFulfillableOrder({ status: "pending", payment: { provider: "cash", status: "pending" } }, publish);
  assert.deepEqual(sent, ["kitchen", "telegram", "kitchen", "telegram"]);
});

test("a Finik order must first be persisted unpaid with the exact order total", async () => {
  const order = new Order({
    status: "awaiting_payment", paymentMethod: "online", tableNumber: 1, totalAmount: 123.45,
    items: [{ name: "Tea", price: 123.45, qty: 1 }],
    payment: {
      id: randomUUID(), provider: "finik", currency: "KGS", amount: 12345,
      status: "pending", expiresAt: new Date(now + 60_000),
    },
  });
  await order.validate();
  order.payment.amount = 1;
  await assert.rejects(order.validate(), /unpaid payment attempt/);
  order.payment.amount = 12345;
  order.status = "confirmed";
  order.payment.status = "paid";
  await assert.rejects(order.validate(), /unpaid payment attempt/);
});
