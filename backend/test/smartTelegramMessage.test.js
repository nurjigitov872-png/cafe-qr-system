const { test } = require("node:test");
const assert = require("node:assert/strict");
const { message, keyboard, messageLimit } = require("../src/utils/smartTelegramMessage");

const id = "123456789abcdef012345678";
const date = new Date("2026-12-02T15:23:00Z");
const base = {
  _id: id, createdAt: date, updatedAt: date, status: "pending",
  paymentMethod: "cash", paymentStatus: "pending",
};

test("staging receipt uses persisted order items, fees, Kyrgyz currency and Bishkek timestamps", () => {
  const delivery = {
    ...base, channel: "delivery", totalAmount: 369.22, deliveryFee: 120,
    items: [{ name: "<b>Лагман</b>", qty: 2, price: 124.61 }],
    name: "PRIVATE_NAME", phone: "PRIVATE_PHONE", address: "PRIVATE_ADDRESS", deliveryCode: "PRIVATE_CODE",
    deliveryGps: { lat: 88.123456, lng: 77.54321 }, token: "PRIVATE_TOKEN", comment: "PRIVATE_COMMENT",
  };
  const result = message("order.new", delivery);
  assert.equal(result.key, "order.new:" + id + ":::");
  assert.match(result.text, /^<b>\[STAGING\] SMART CAFÉ<\/b>\n<b>🔔 Жаңы заказ<\/b>\n━+\n<b>Заказ №12345678<\/b>\n🛵 Жеткирүү/u);
  assert.match(result.text, /Тамактардын суммасы: <b>249,22 сом<\/b>\nЖеткирүү акысы: <b>120,00 сом<\/b>\nАкыркы төлөм суммасы: <b>369,22 сом<\/b>/);
  assert.match(result.text, /Төлөм ыкмасы: <b>Накталай<\/b>\nТөлөм статусу: <b>Күтүүдө<\/b>/);
  assert.match(result.text, /Бишкек убактысы: 02\.12\.2026 \| 21:23/);
  assert.match(result.text, /&lt;b&gt;Лагман&lt;\/b&gt; × 2 · 124,61 сом \/ даана/);
  assert.doesNotMatch(result.text, /PRIVATE|88\.123456|77\.54321|KGS|DEMO/);
});

test("pickup, QR, kitchen, courier, reservation, waiter and payment events get distinct localized subjects", () => {
  assert.match(message("order.new", { ...base, channel: "pickup" }).text, /🛍 Алып кетүү\nЗаказ түрү: <b>Алып кетүү<\/b>/);
  assert.match(message("order.new", { ...base, orderType: "dinein", tableNumber: 3 }).text, /🍽 QR ресторан заказы\nСтол: <b>3<\/b>\nЗаказ түрү: <b>Ресторанда<\/b>/);
  for (const [kind, entity, headline] of [
    ["order.status", { ...base, status: "preparing" }, "👨‍🍳 Заказ даярдалууда"],
    ["order.status", { ...base, status: "ready" }, "🍽 Заказ даяр"],
    ["order.status", { ...base, status: "cancelled" }, "🚫 Заказ жокко чыгарылды"],
    ["courier.assigned", { ...base, channel: "delivery", deliveryRevision: 3 }, "🛵 Курьер дайындалды"],
    ["courier.en_route", { ...base, channel: "delivery" }, "📍 Курьер жолдо"],
    ["courier.delivered", { ...base, channel: "delivery" }, "📦 Заказ жеткирилди"],
    ["reservation.new", { ...base, startsAt: date }, "📅 Жаңы брондоо"],
    ["waiter.called", { ...base, tableNumber: 3 }, "🔔 Официант чакырылды"],
    ["payment.paid", base, "✅ Төлөм ырасталды"],
    ["payment.failed", base, "⚠️ Төлөм ишке ашкан жок"],
    ["payment.rejected", base, "❌ Төлөм четке кагылды"],
  ]) {
    assert.ok(message(kind, entity).text.startsWith("<b>[STAGING] SMART CAFÉ</b>\n<b>" + headline + "</b>\n"));
  }
});

test("the delivered status cannot duplicate delivery and independent payment keys keep DEMO visible", () => {
  const final = { ...base, channel: "delivery", deliveryState: "delivered", status: "served", deliveryDemo: true,
    payment: { provider: "bank_qr", amount: 36922, currency: "KGS", status: "paid", bankTransaction: "PRIVATE_BANK" },
  };
  assert.equal(message("order.status", final), null);
  assert.equal(message("courier.delivered", final).key, "courier.delivered:" + id + ":::");
  const payment = message("payment.paid", final);
  assert.notEqual(payment.key, message("courier.delivered", final).key);
  assert.equal(payment.demo, true);
  assert.match(payment.text, /Төлөм ыкмасы: <b>Банктык QR · DEMO<\/b>\nТөлөм статусу: <b>Төлөндү<\/b>/);
  assert.match(payment.text, /Жеткирүү: <b>DEMO<\/b>/);
  assert.doesNotMatch(payment.text, /PRIVATE|Жеткирүү акысы|Тамактардын суммасы/);
  assert.doesNotMatch(message("waiter.called", { _id: id }).text, /Бишкек убактысы|Төлөм/);
});

test("HTML escaping and size limit retain complete tags and receipt totals", () => {
  const result = message("order.new", { ...base, totalAmount: 40, items: Array.from({ length: 30 }, () => ({
    name: '<img src="x">&'.repeat(25), qty: 1, price: 40,
  })) });
  assert.ok(result.text.length <= messageLimit);
  assert.doesNotMatch(result.text, /<img/);
  assert.match(result.text, /&lt;img src=&quot;x&quot;&gt;&amp;/);
  assert.match(result.text, /…\n━+\n<b>🧾 Суммалар<\/b>/u);
  assert.match(result.text, /Акыркы төлөм суммасы: <b>40,00 сом<\/b>/);
  assert.equal((result.text.match(/<b>/g) ?? []).length, (result.text.match(/<\/b>/g) ?? []).length);
});

test("inline keyboard uses only enabled staging admin URLs", () => {
  const env = { APP_ENV: "staging", CLIENT_URL: "https://staging.example.invalid",
    SMART_PAYMENT_ENABLED: "true", DELIVERY_ENABLED: "true", RESERVATIONS_ENABLED: "true" };
  const keys = keyboard(message("order.new", { ...base, channel: "delivery" }), env).inline_keyboard.flat();
  assert.deepEqual(keys.map(({ url }) => new URL(url).pathname), ["/admin/orders", "/admin/payments", "/admin/logistics"]);
  assert.ok(keys.every(key => new URL(key.url).origin === env.CLIENT_URL &&
    Object.keys(key).sort().join() === "text,url"));
  assert.equal(keyboard(message("reservation.new", base), env).inline_keyboard[0][0].url, env.CLIENT_URL + "/admin/reservations");
  assert.equal(keyboard(message("order.new", base), { ...env, APP_ENV: "production" }), undefined);
  assert.equal(keyboard(message("order.new", base), { ...env, CLIENT_URL: "https://staging.example.invalid/?token=untrusted" }), undefined);
  assert.equal(keyboard(message("reservation.new", base), { ...env, RESERVATIONS_ENABLED: "false" }), undefined);
});
