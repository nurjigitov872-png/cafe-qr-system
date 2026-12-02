const { providers, effectiveStatus, statuses } = require("./paymentPolicy");

const formatVersion = 2;
const events = Object.freeze({
  "order.new": "🔔 Жаңы заказ", "order.status": "🔔 Заказдын статусу",
  "reservation.new": "📅 Жаңы брондоо", "reservation.confirmed": "📅 Брондоо ырасталды",
  "reservation.cancelled": "❌ Брондоо жокко чыгарылды", "waiter.called": "🔔 Официант чакыруу",
  "payment.review": "💳 Төлөм текшерилүүдө", "payment.paid": "💳 Төлөм ырасталды",
  "payment.rejected": "⚠️ Төлөм ишке ашкан жок", "payment.failed": "⚠️ Төлөм ишке ашкан жок",
  "courier.assigned": "👤 Курьер дайындалды", "courier.en_route": "🛵 Курьер жолдо",
  "courier.delivered": "✅ Заказ жеткирилди",
});
const channelNames = { qr: "🍽 QR ресторан заказы", pickup: "🛍 Алып кетүү", delivery: "🛵 Жеткирүү" };
const orderStatusNames = { pending: "Күтүүдө", preparing: "Даярдалууда", ready: "Даяр", served: "Аткарылды", cancelled: "Жокко чыгарылды" };
const orderTitles = {
  preparing: "👨‍🍳 Заказ даярдалууда", ready: "📦 Заказ даяр",
  served: "✅ Заказ аткарылды", cancelled: "❌ Заказ жокко чыгарылды",
};
const paymentNames = { cash: "Накталай", mbank: "MBANK", mbank_manual: "MBANK", bank_qr: "Банктык QR",
  o_dengi: "О!Деньги", online: "Онлайн", card_online: "Онлайн" };
const paymentStatuses = { pending: "Күтүүдө", review: "Текшерилүүдө", paid: "Төлөндү", failed: "Ишке ашкан жок",
  expired: "Мөөнөтү бүттү", cancelled: "Жокко чыгарылды", refunded: "Кайтарылды" };
const dateParts = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Bishkek", day: "2-digit", month: "2-digit", year: "numeric",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

function timestamp(value) {
  const date = new Date(value ?? NaN);
  if (!Number.isFinite(+date)) return "";
  const { day, month, year, hour, minute } = Object.fromEntries(dateParts.formatToParts(date).map(part => [part.type, part.value]));
  return day + "." + month + "." + year + " | " + hour + ":" + minute;
}

const validMinor = value => Number.isSafeInteger(value) && value >= 0;
const minor = value => Number.isFinite(value) && value >= 0 ? Math.round(value * 100) : undefined;
const money = value => (value / 100).toFixed(2).replace(".", ",") + " сом";

function itemLine(item) {
  if (typeof item?.name !== "string" || !Number.isSafeInteger(item.qty) || item.qty < 1) return "";
  // Only the catalog name enters the message. The transport and admin preview both render plain text.
  const name = Array.from(item.name.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ").replace(/\s+/g, " ").trim()).slice(0, 80).join("");
  if (!name) return "";
  const price = minor(item.price);
  return "• " + name + " × " + item.qty + (validMinor(price) ? " · " + money(price) + " / даана" : "");
}

function details(entity, channel) {
  const payment = entity.payment;
  const method = payment?.provider ?? entity.paymentMethod;
  const paymentStatus = payment ? effectiveStatus(payment, entity.status) : entity.paymentStatus;
  const total = minor(entity.totalAmount);
  const fee = channel === "delivery" ? minor(entity.deliveryFee) : undefined;
  const amount = payment?.currency === "KGS" && validMinor(payment.amount) ? payment.amount : total;
  const subtotal = channel === "delivery" ? (validMinor(fee) && validMinor(total) ? total - fee : undefined) : total;
  const demo = Object.hasOwn(providers, method) && providers[method].demo === true;
  const type = channel === "delivery" ? "Жеткирүү" : channel === "pickup" || entity.orderType === "takeaway" ? "Алып кетүү" : "Ресторанда";
  return { demo, lines: [
    "Заказ түрү: " + type,
    validMinor(subtotal) ? "Тамактардын суммасы: " + money(subtotal) : "",
    validMinor(fee) ? "Жеткирүү акысы: " + money(fee) : "",
    validMinor(amount) ? "Акыркы төлөм суммасы: " + money(amount) : "",
    Object.hasOwn(paymentNames, method) ? "Төлөм ыкмасы: " + paymentNames[method] + (demo ? " · DEMO" : "") : "",
    statuses.includes(paymentStatus) ? "Төлөм статусу: " + paymentStatuses[paymentStatus] : "",
    Object.hasOwn(orderStatusNames, entity.status) ? "Заказ статусу: " + orderStatusNames[entity.status] : "",
    entity.deliveryDemo === true ? "Жеткирүү: DEMO" : "",
  ] };
}

function message(kind, entity) {
  const id = String(entity?._id ?? "");
  if (!Object.hasOwn(events, kind) || !/^[a-f0-9]{24}$/i.test(id)) return null;
  if (kind === "order.status" && entity.channel === "delivery" && entity.deliveryState === "delivered" && entity.status === "served") return null;
  const status = kind === "order.status" && Object.hasOwn(orderStatusNames, entity.status) ? entity.status : "";
  const updatedAt = +new Date(entity.updatedAt ?? NaN);
  const updated = kind === "order.status" && Number.isFinite(updatedAt) ? updatedAt : "";
  const revision = kind === "courier.assigned" && Number.isSafeInteger(entity.deliveryRevision) ? entity.deliveryRevision : "";
  const table = Number.isSafeInteger(entity.tableNumber) && entity.tableNumber > 0 ? entity.tableNumber : null;
  const orderEvent = /^(order|courier|payment)\./.test(kind);
  const channel = ["pickup", "delivery"].includes(entity.channel) ? entity.channel : "qr";
  const { demo, lines } = orderEvent ? details(entity, channel) : { demo: false, lines: [] };
  const items = kind === "order.new" && Array.isArray(entity.items) ? entity.items : [];
  const dishes = items.slice(0, 15).map(itemLine).filter(Boolean);
  const reservationTime = kind.startsWith("reservation.") ? timestamp(entity.startsAt) : "";
  const eventTime = timestamp(kind === "order.new" ? entity.createdAt ?? entity.updatedAt : entity.updatedAt ?? entity.createdAt);
  const title = Object.hasOwn(orderTitles, status) ? orderTitles[status] : events[kind];
  return {
    key: [kind, id, status, updated, revision].join(":"),
    kind, entityId: id, demo,
    ...(orderEvent && { channel }),
    ...(orderEvent && Object.hasOwn(orderStatusNames, entity.status) && { orderStatus: entity.status }),
    text: [
      "[STAGING] " + title,
      (orderEvent ? "Заказ №" : "#") + id.slice(-8).toUpperCase(),
      kind === "order.new" ? channelNames[channel] : "",
      table ? "Стол: " + table : "",
      ...lines,
      reservationTime ? "Брондоо убактысы: " + reservationTime : "",
      kind.startsWith("reservation.") && Number.isSafeInteger(entity.guestCount) && entity.guestCount > 0 ? "Коноктор: " + entity.guestCount : "",
      eventTime ? "Бишкек убактысы: " + eventTime : "",
    ].filter(Boolean).join("\n") + (dishes.length ? "\n\nТамактар\n" + dishes.join("\n") + (items.length > 15 ? "\n…" : "") : ""),
  };
}

module.exports = { events, message, formatVersion };
