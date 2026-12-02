const { test } = require("node:test");
const assert = require("node:assert/strict");
const { message } = require("../src/utils/smartTelegramMessage");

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
  assert.match(result.text, /^\[STAGING\] 🔔 Жаңы заказ\nЗаказ №12345678\n🛵 Жеткирүү/m);
  assert.match(result.text, /Заказ түрү: Жеткирүү\nТамактардын суммасы: 249,22 сом\nЖеткирүү акысы: 120,00 сом\nАкыркы төлөм суммасы: 369,22 сом/);
  assert.match(result.text, /Төлөм ыкмасы: Накталай\nТөлөм статусу: Күтүүдө/);
  assert.match(result.text, /Бишкек убактысы: 02\.12\.2026 \| 21:23/);
  assert.match(result.text, /<b>Лагман<\/b> × 2 · 124,61 сом \/ даана/);
  assert.doesNotMatch(result.text, /PRIVATE|88\.123456|77\.54321|KGS|DEMO/);
});

test("pickup, QR, kitchen, courier, reservation, waiter and payment events get distinct localized subjects", () => {
  assert.match(message("order.new", { ...base, channel: "pickup" }).text, /🛍 Алып кетүү\nЗаказ түрү: Алып кетүү/);
  assert.match(message("order.new", { ...base, orderType: "dinein", tableNumber: 3 }).text, /🍽 QR ресторан заказы\nСтол: 3\nЗаказ түрү: Ресторанда/);
  for (const [kind, entity, headline] of [
    ["order.status", { ...base, status: "preparing" }, "👨‍🍳 Заказ даярдалууда"],
    ["order.status", { ...base, status: "ready" }, "📦 Заказ даяр"],
    ["order.status", { ...base, status: "cancelled" }, "❌ Заказ жокко чыгарылды"],
    ["courier.assigned", { ...base, channel: "delivery", deliveryRevision: 3 }, "👤 Курьер дайындалды"],
    ["courier.en_route", { ...base, channel: "delivery" }, "🛵 Курьер жолдо"],
    ["courier.delivered", { ...base, channel: "delivery" }, "✅ Заказ жеткирилди"],
    ["reservation.new", { ...base, startsAt: date }, "📅 Жаңы брондоо"],
    ["waiter.called", { ...base, tableNumber: 3 }, "🔔 Официант чакыруу"],
    ["payment.paid", base, "💳 Төлөм ырасталды"],
    ["payment.failed", base, "⚠️ Төлөм ишке ашкан жок"],
    ["payment.rejected", base, "⚠️ Төлөм ишке ашкан жок"],
  ]) {
    assert.ok(message(kind, entity).text.startsWith("[STAGING] " + headline + "\n"));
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
  assert.match(payment.text, /Төлөм ыкмасы: Банктык QR · DEMO\nТөлөм статусу: Төлөндү/);
  assert.match(payment.text, /Жеткирүү: DEMO/);
  assert.doesNotMatch(payment.text, /PRIVATE|Жеткирүү акысы|Тамактардын суммасы/);
  assert.doesNotMatch(message("waiter.called", { _id: id }).text, /Бишкек убактысы|Төлөм/);
});
