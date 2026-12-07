const { providers, effectiveStatus, statuses } = require("./paymentPolicy");

const formatVersion = 3;
const separator = "\n━━━━━━━━━━━━━━━━━━\n";
const messageLimit = 4096;
const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
const escapeHtml = value => String(value).replace(/[&<>"]/g, character => entities[character]);
const bold = value => "<b>" + escapeHtml(value) + "</b>";
const field = (label, value) => escapeHtml(label) + ": " + bold(value);
const events = Object.freeze({
  "order.new": "🔔 Жаңы заказ", "order.status": "🔔 Заказдын статусу",
  "reservation.new": "📅 Жаңы брондоо", "reservation.confirmed": "📅 Брондоо ырасталды",
  "reservation.cancelled": "❌ Брондоо жокко чыгарылды", "waiter.called": "🔔 Официант чакырылды",
  "reservation.reminder": "⏰ Брондоо жакындап калды", "reservation.wait_available": "📅 Күтүү тизмеси үчүн стол бошоду",
  "reservation.arrived": "📅 Коноктор келди", "reservation.completed": "📅 Брондоо аяктады",
  "reservation.no_show": "📅 Коноктор келген жок",
  "payment.review": "💳 Төлөм текшерилүүдө", "payment.paid": "✅ Төлөм ырасталды",
  "payment.rejected": "❌ Төлөм четке кагылды", "payment.failed": "⚠️ Төлөм ишке ашкан жок",
  "courier.assigned": "🛵 Курьер дайындалды", "courier.en_route": "📍 Курьер жолдо",
  "courier.delivered": "📦 Заказ жеткирилди",
});
const channelNames = { qr: "🍽 QR ресторан заказы", pickup: "🛍 Алып кетүү", delivery: "🛵 Жеткирүү" };
const orderStatusNames = { pending: "Күтүүдө", confirmed: "Кабыл алынды", preparing: "Даярдалууда", ready: "Даяр", served: "Аткарылды", cancelled: "Жокко чыгарылды" };
const orderTitles = {
  preparing: "👨‍🍳 Заказ даярдалууда", ready: "🍽 Заказ даяр",
  served: "✅ Заказ аткарылды", cancelled: "🚫 Заказ жокко чыгарылды",
};
const paymentNames = { cash: "Накталай", mbank: "MBANK", mbank_manual: "MBANK", bank_qr: "Банктык QR",
  o_dengi: "О!Деньги", online: "Онлайн", card_online: "Онлайн", finik: "Finik QR" };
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
  // Only the server-priced catalog name enters the receipt.
  const name = Array.from(item.name.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ").replace(/\s+/g, " ").trim()).slice(0, 80).join("");
  if (!name) return "";
  const price = minor(item.price);
  return "• " + escapeHtml(name) + " × " + escapeHtml(item.qty) +
    (validMinor(price) ? " · " + escapeHtml(money(price)) + " / даана" : "");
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
  return {
    demo, identity: [field("Заказ түрү", type), entity.deliveryDemo === true && field("Жеткирүү", "DEMO")],
    totals: [
      validMinor(subtotal) && field("Тамактардын суммасы", money(subtotal)),
      validMinor(fee) && field("Жеткирүү акысы", money(fee)),
      validMinor(amount) && field("Акыркы төлөм суммасы", money(amount)),
    ],
    payment: [
      Object.hasOwn(paymentNames, method) && field("Төлөм ыкмасы", paymentNames[method] + (demo ? " · DEMO" : "")),
      statuses.includes(paymentStatus) && field("Төлөм статусу", paymentStatuses[paymentStatus]),
    ],
    orderStatus: Object.hasOwn(orderStatusNames, entity.status) && field("Заказ статусу", orderStatusNames[entity.status]),
  };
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
  const order = orderEvent ? details(entity, channel) : null;
  const items = kind === "order.new" && Array.isArray(entity.items) ? entity.items : [];
  const dishes = items.slice(0, 15).map(itemLine).filter(Boolean);
  const reservationTime = kind.startsWith("reservation.") ? timestamp(entity.startsAt) : "";
  const eventTime = timestamp(kind === "order.new" ? entity.createdAt ?? entity.updatedAt : entity.updatedAt ?? entity.createdAt);
  const title = Object.hasOwn(orderTitles, status) ? orderTitles[status] : events[kind];
  const section = (title, lines) => {
    const content = lines.filter(Boolean);
    return content.length ? [bold(title), ...content].join("\n") : "";
  };
  const identity = [
    bold((orderEvent ? "Заказ №" : "#") + id.slice(-8).toUpperCase()),
    kind === "order.new" && escapeHtml(channelNames[channel]),
    table && field("Стол", kind.startsWith("reservation.") && entity.tableNumbers?.length
      ? entity.tableNumbers.join(", ") : table),
    ...(order?.identity ?? []),
  ].filter(Boolean).join("\n");
  const totals = order ? section("🧾 Суммалар", order.totals) : "";
  const payment = order ? section("💳 Төлөм", order.payment) : "";
  const progress = order?.orderStatus ? section(kind.startsWith("courier.") ? "🛵 Жеткирүү" : "📋 Заказ", [order.orderStatus]) : "";
  const booking = kind.startsWith("reservation.") ? section("📋 Брондоо", [
    reservationTime && field("Брондоо убактысы", reservationTime),
    entity.zone && field("Зона", entity.zone),
    Number.isSafeInteger(entity.capacity) && field("Жалпы орун", entity.capacity),
    Number.isSafeInteger(entity.guestCount) && entity.guestCount > 0 && field("Коноктор", entity.guestCount),
  ]) : "";
  const head = bold("[STAGING] SMART CAFÉ") + "\n" + bold(title) + separator + identity;
  const footer = eventTime ? escapeHtml("🕒 Бишкек убактысы: " + eventTime) : "";
  const remaining = kind.startsWith("payment.") ? [payment, totals, progress]
    : kind.startsWith("courier.") || kind === "order.status" ? [progress, payment, totals]
    : [totals, payment, progress, booking];
  const suffix = remaining.concat(footer).filter(Boolean);
  let food = "";
  if (dishes.length) {
    const included = [];
    for (const dish of dishes) {
      const candidate = [head, section("🍽 Тамактар", [...included, dish, "…"]), ...suffix].join(separator);
      if (candidate.length > messageLimit) break;
      included.push(dish);
    }
    if (included.length < dishes.length || items.length > 15) included.push("…");
    food = section("🍽 Тамактар", included);
  }
  return {
    key: [kind, id, status, updated, revision].join(":"),
    kind, entityId: id, demo: order?.demo ?? false,
    ...(orderEvent && { channel }),
    ...(orderEvent && Object.hasOwn(orderStatusNames, entity.status) && { orderStatus: entity.status }),
    text: [head, food, ...suffix].filter(Boolean).join(separator),
  };
}

const adminActions = {
  orders: { text: "Заказды көрүү", path: "/admin/orders" },
  payments: { text: "Төлөмдү текшерүү", path: "/admin/payments" },
  logistics: { text: "Логистиканы ачуу", path: "/admin/logistics" },
  reservations: { text: "Брондоону көрүү", path: "/admin/reservations" },
};

function keyboard(event, env = process.env) {
  if (env.APP_ENV !== "staging" || !Object.hasOwn(events, event.kind)) return undefined;
  let origin;
  try {
    const url = new URL(env.CLIENT_URL || env.CORS_ORIGIN);
    if (url.protocol !== "https:" || url.pathname !== "/" || url.search || url.hash || url.username || url.password ||
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return undefined;
    origin = url.origin;
  } catch { return undefined; }
  const order = /^(order|payment|courier)\./.test(event.kind);
  const links = [
    order && adminActions.orders,
    (event.kind === "order.new" || event.kind.startsWith("payment.")) && env.SMART_PAYMENT_ENABLED === "true" && adminActions.payments,
    (event.channel === "delivery" || event.kind.startsWith("courier.")) && order && env.DELIVERY_ENABLED === "true" && adminActions.logistics,
    event.kind.startsWith("reservation.") && env.RESERVATIONS_ENABLED === "true" && adminActions.reservations,
  ].filter(Boolean).map(({ text, path }) => [{ text, url: origin + path }]);
  return links.length ? { inline_keyboard: links } : undefined;
}

module.exports = { events, message, formatVersion, messageLimit, keyboard };
