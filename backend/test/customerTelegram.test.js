const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createHmac } = require("node:crypto");
const express = require("express");
const Order = require("../src/models/Order");
const { createCustomerTelegram } = require("../src/utils/customerTelegram");
const { customerTelegramConfig } = require("../src/config/customerTelegram");
const { telegramUser } = require("../src/utils/telegramInitData");

const token = "100:synthetic_customer_token";
const origin = "https://cafestage.invalid";

function signed(id, authDate = Math.floor(Date.now() / 1000), key = token) {
  const fields = { auth_date: authDate, query_id: "test", user: JSON.stringify({ id }) };
  const signKey = createHmac("sha256", "WebAppData").update(key).digest();
  const hash = createHmac("sha256", signKey).update(
    Object.entries(fields).map(([name, value]) => name + "=" + value).join("\n"),
  ).digest("hex");
  return new URLSearchParams({ ...fields, hash }).toString();
}

test("Telegram initData rejects changes, expired or future timestamps, duplicate keys and another bot", () => {
  const current = Math.floor(Date.now() / 1000);
  const valid = signed(1234, current);
  assert.equal(telegramUser(valid, token), "1234");
  for (const input of [
    valid.replace("1234", "2345"), signed(1234, current - 901), signed(1234, current + 31),
    valid + "&auth_date=" + current, signed(1234, current, "200:synthetic_different_token"),
  ]) assert.equal(telegramUser(input, token), null);
});

test("customer Telegram requires the approved staging origin and a different bot identity", () => {
  const env = {
    APP_ENV: "staging", CUSTOMER_TELEGRAM_ENABLED: "true", CUSTOMER_TELEGRAM_BOT_TOKEN: token,
    CUSTOMER_TELEGRAM_WEBHOOK_SECRET: "x".repeat(32), CUSTOMER_TELEGRAM_APP_URL: origin,
    CUSTOMER_TELEGRAM_WELCOME_PHOTO: origin + "/photo.jpg",
  };
  assert.equal(customerTelegramConfig(env, [origin]).origin, origin);
  assert.throws(() => customerTelegramConfig(env, ["https://foreign.invalid"]));
  assert.throws(() => customerTelegramConfig({ ...env, APP_ENV: "production" }, [origin]));
  assert.throws(() => customerTelegramConfig({ ...env, SMART_TELEGRAM_BOT_TOKEN: "100:anotherToken" }, [origin]));
});

test("only a verified Telegram owner can list orders or obtain order access", async t => {
  t.mock.method(Order, "find", filter => {
    assert.deepEqual(filter, { telegramCustomerId: "1234" });
    const query = {
      sort: () => query, limit: () => query, select: () => query,
      lean: async () => [{ _id: ownOrder, payment: { status: "paid", provider: "mbank" } }],
    };
    return query;
  });
  const ownOrder = "aaaa00000000000000000000";
  const otherOrder = "bbbb00000000000000000000";
  t.mock.method(Order, "exists", filter => {
    assert.equal(filter.telegramCustomerId, "1234");
    return filter._id === ownOrder ? { _id: ownOrder } : null;
  });
  process.env.JWT_SECRET = "test-secret-for-telegram-customer";
  const app = express();
  app.use(express.json());
  const customer = createCustomerTelegram({ token, origin, webhookSecret: "x".repeat(32) });
  app.set("customerTelegram", customer);
  app.use(customer.router);
  const server = app.listen(0, "127.0.0.1");
  t.after(() => new Promise(resolve => server.close(resolve)));
  await new Promise(resolve => server.once("listening", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  const session = await fetch(base + "/session", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ initData: signed(1234) }),
  });
  assert.equal(session.status, 200);
  const headers = { "X-Telegram-Customer": (await session.json()).token };
  assert.equal((await fetch(base + "/orders")).status, 401);
  const response = await fetch(base + "/orders?telegramCustomerId=2345", { headers });
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await response.json(), [{ _id: ownOrder, paymentConfirmed: false }]);
  assert.equal((await fetch(base + "/orders/" + otherOrder + "/access", { method: "POST", headers })).status, 404);
  const access = await fetch(base + "/orders/" + ownOrder + "/access", { method: "POST", headers });
  assert.equal(access.status, 200);
  const { verifyToken } = require("../src/middleware/auth");
  assert.equal(verifyToken((await access.json()).orderToken).sub, ownOrder);
  assert.equal((await fetch(base + "/campaigns", { headers })).status, 401);
  assert.equal((await fetch(base + "/webhook", { method: "POST" })).status, 403);
});
