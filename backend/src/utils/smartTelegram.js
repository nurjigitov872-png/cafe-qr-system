const mongoose = require("mongoose");
const { randomUUID } = require("node:crypto");
const { smartTelegramConfig } = require("../config/integrations");
const { providers, effectiveStatus, statuses } = require("./paymentPolicy");

const enabled = (env = process.env) => env.APP_ENV === "staging" && env.SMART_TELEGRAM_ENABLED === "true";
const events = Object.freeze({
  "order.new": "Жаңы заказ", "order.status": "Заказдын статусу",
  "reservation.new": "Жаңы брондоо", "reservation.confirmed": "Брондоо ырасталды",
  "reservation.cancelled": "Брондоо жокко чыгарылды", "waiter.called": "Официант чакырылды",
  "payment.review": "Кардар төлөгөнүн билдирди", "payment.paid": "Төлөм ырасталды", "courier.assigned": "Курьер дайындалды",
  "courier.en_route": "Курьер жолдо", "courier.delivered": "Заказ жеткирилди",
  "payment.rejected": "Төлөм четке кагылды",
});
const orderStatuses = ["pending", "preparing", "ready", "served", "cancelled"];
const channels = ["pickup", "delivery"];
const orderStatusNames = { pending: "Күтүүдө", preparing: "Даярдалууда", ready: "Даяр", served: "Аткарылды", cancelled: "Жокко чыгарылды" };
const timestamp = new Intl.DateTimeFormat("ky-KG", {
  dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Bishkek",
});

function itemLine(item) {
  if (typeof item?.name !== "string" || !Number.isSafeInteger(item.qty) || item.qty < 1) return "";
  const name = item.name.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ").replace(/\s+/g, " ").trim();
  return name ? "• " + Array.from(name).slice(0, 80).join("") + " × " + item.qty : "";
}
const paymentNames = Object.freeze({ cash: "Накталай", mbank: "MBANK", mbank_manual: "MBANK", bank_qr: "Банктык QR", o_dengi: "О!Деньги", online: "Онлайн", card_online: "Онлайн" });
const paymentStatuses = Object.freeze({ pending: "Күтүүдө", review: "Төлөм текшерилүүдө", paid: "Төлөндү", failed: "Өткөн жок", expired: "Мөөнөтү бүттү", cancelled: "Жокко чыгарылды", refunded: "Кайтарылды" });

function message(kind, entity) {
  const id = String(entity?._id ?? "");
  if (!Object.hasOwn(events, kind) || !/^[a-f0-9]{24}$/i.test(id)) return null;
  const channel = channels.includes(entity.channel) ? entity.channel : "QR";
  const status = kind === "order.status" && orderStatuses.includes(entity.status) ? entity.status : "";
  const updated = kind === "order.status" && Number.isFinite(+new Date(entity.updatedAt)) ? +new Date(entity.updatedAt) : "";
  const revision = kind === "courier.assigned" && Number.isSafeInteger(entity.deliveryRevision) ? entity.deliveryRevision : "";
  const table = Number.isSafeInteger(entity.tableNumber) && entity.tableNumber > 0 ? entity.tableNumber : null;
  const orderEvent = /^(order|courier|payment)\./.test(kind);
  const context = orderEvent ? channel : "";
  const payment = entity.payment;
  const method = payment?.provider ?? entity.paymentMethod;
  const paymentStatus = payment ? effectiveStatus(payment, entity.status) : entity.paymentStatus;
  const amount = payment?.amount ?? (Number.isFinite(entity.totalAmount) ? Math.round(entity.totalAmount * 100) : undefined);
  const demo = Object.hasOwn(providers, method) && providers[method].demo;
  const details = orderEvent ? [
    "Заказ түрү: " + ({ pickup: "Pickup", delivery: "Delivery", QR: "QR" })[context],
    Number.isSafeInteger(amount) && amount >= 0 ? "Жалпы сумма: " + (amount / 100).toFixed(2) + " KGS" : "",
    Object.hasOwn(paymentNames, method) ? "Төлөм ыкмасы: " + paymentNames[method] + (demo ? " · DEMO" : "") : "",
    statuses.includes(paymentStatus) ? "Төлөм статусу: " + paymentStatuses[paymentStatus] : "",
    orderStatuses.includes(entity.status) ? "Заказ статусу: " + orderStatusNames[entity.status] : "",
  ] : [];
  const items = kind === "order.new" && Array.isArray(entity.items) ? entity.items : [];
  const dishes = items.slice(0, 15).map(itemLine).filter(Boolean);
  const reservationTime = new Date(entity.startsAt ?? NaN);
  const reservation = kind.startsWith("reservation.") ? [
    Number.isFinite(+reservationTime) ? "Брондоо убактысы: " + timestamp.format(reservationTime) : "",
    Number.isSafeInteger(entity.guestCount) && entity.guestCount > 0 ? "Коноктор: " + entity.guestCount : "",
  ] : [];
  const at = new Date(entity.updatedAt ?? entity.createdAt ?? Date.now());
  return {
    key: [kind, id, status, updated, revision].join(":"),
    kind, entityId: id, demo,
    text: [
      "[STAGING] " + events[kind],
      (orderEvent ? "Заказ №" : "#") + id.slice(-6).toUpperCase(),
      table ? "Стол: " + table : "",
      ...details,
      ...reservation,
      "Бишкек убактысы: " + timestamp.format(Number.isFinite(+at) ? at : new Date()),
    ].filter(Boolean).join("\n") + (dishes.length ? "\n\nТамактар\n" + dishes.join("\n") + (items.length > 15 ? "\n…" : "") : ""),
  };
}

const collection = () => mongoose.connection.collection("smartTelegramEvents");
const throttleCollection = () => mongoose.connection.collection("smartTelegramThrottle");
const maxAttempts = 4;
const leaseMs = 30_000;

async function send(text, config) {
  try {
    const response = await fetch("https://api.telegram.org/bot" + config.token + "/sendMessage", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: config.chat, text }), signal: AbortSignal.timeout(5000), redirect: "error",
    });
    const result = await response.json();
    if (response.ok && result.ok === true) return { state: "sent" };
    if (response.status === 429 && result.ok === false && result.error_code === 429) {
      const seconds = result.parameters?.retry_after;
      return {
        state: "failed", reason: "rate_limited",
        retryMs: Number.isSafeInteger(seconds) && seconds > 0 && seconds <= 86400 ? seconds * 1000 : 60_000,
      };
    }
    if ([400, 401, 403, 404].includes(response.status) && result.ok === false &&
        result.error_code === response.status) return { state: "failed", reason: "rejected" };
  } catch { /* Transport outcome is unknown. */ }
  return { state: "unknown", reason: "unconfirmed" };
}

async function publish(kind, entity) {
  if (!enabled()) return;
  try {
    const event = message(kind, entity);
    if (!event) return;
    const now = new Date();
    await collection().insertOne({
      _id: event.key, kind: event.kind, entityId: event.entityId, text: event.text, demo: event.demo,
      state: "queued", attempts: 0, createdAt: now, updatedAt: now, nextAttemptAt: now,
    });
  } catch (error) {
    if (error?.code !== 11000) console.warn("[Smart Telegram] Could not queue notification.");
  }
}

async function processQueue() {
  const config = smartTelegramConfig(process.env);
  if (!enabled() || !config) return;
  const queue = collection();
  const throttle = throttleCollection();
  const now = new Date();
  await queue.updateMany({ state: "sending", leaseUntil: { $lte: now } }, {
    $set: { state: "unknown", reason: "unconfirmed", updatedAt: now }, $unset: { lease: "", leaseUntil: "" },
  });
  for (let count = 0; count < 10; count++) {
    const claimedAt = new Date();
    if (await throttle.findOne({ _id: config.chat, blockedUntil: { $gt: claimedAt } })) return;
    const lease = randomUUID();
    const event = await queue.findOneAndUpdate({ state: { $in: ["queued", "retrying"] }, nextAttemptAt: { $lte: claimedAt } }, {
      $set: { state: "sending", lease, leaseUntil: new Date(+claimedAt + leaseMs), updatedAt: claimedAt },
      $inc: { attempts: 1 },
    }, { sort: { nextAttemptAt: 1, _id: 1 }, returnDocument: "after" });
    if (!event) return;
    const result = await send(event.text, config);
    const updatedAt = new Date();
    const retry = result.retryMs && event.attempts < maxAttempts;
    await queue.updateOne({ _id: event._id, state: "sending", lease }, {
      $set: { state: retry ? "retrying" : result.state, updatedAt,
        ...(result.reason && { reason: result.reason }),
        ...(retry && { nextAttemptAt: new Date(+updatedAt + result.retryMs) }) },
      $unset: { lease: "", leaseUntil: "", ...(!retry && { nextAttemptAt: "" }), ...(!result.reason && { reason: "" }) },
    });
    // A rate-limit response applies to this bot. Defer other due sends too.
    if (result.retryMs) {
      const blockedUntil = new Date(+updatedAt + result.retryMs);
      await throttle.updateOne({ _id: config.chat }, { $max: { blockedUntil } }, { upsert: true });
      return;
    }
  }
}

async function start() {
  if (!enabled()) return;
  const queue = collection();
  await queue.createIndex({ state: 1, nextAttemptAt: 1 });
  await queue.createIndex({ state: 1, leaseUntil: 1 });
  await queue.createIndex({ createdAt: -1, _id: -1 });
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try { await processQueue(); }
    catch { console.warn("[Smart Telegram] Queue processing failed."); }
    finally { running = false; }
  };
  const timer = setInterval(tick, 5000);
  timer.unref();
  void tick();
  return () => clearInterval(timer);
}

async function list(page, issuesOnly, { kind, state, from, to } = {}) {
  const conditions = [];
  if (issuesOnly) conditions.push({ $or: [{ state: { $in: ["retrying", "failed", "unknown"] } }, { state: { $exists: false } }] });
  if (typeof kind === "string" && Object.hasOwn(events, kind)) conditions.push({ kind });
  if (state === "unknown") conditions.push({ $or: [{ state }, { state: null }] });
  else if (["queued", "sending", "retrying", "sent", "failed"].includes(state)) conditions.push({ state });
  if (from || to) conditions.push({ createdAt: {
    ...(from && { $gte: new Date(from + "T00:00:00+06:00") }),
    ...(to && { $lt: new Date(Date.parse(to + "T00:00:00+06:00") + 86400000) }),
  } });
  const filter = conditions.length ? { $and: conditions } : {};
  const queue = collection();
  const [rows, totals] = await Promise.all([
    queue.find(filter, { projection: {
      kind: 1, entityId: 1, demo: 1, state: 1, attempts: 1, reason: 1, createdAt: 1, updatedAt: 1, nextAttemptAt: 1,
    } }).sort({ createdAt: -1, _id: -1 }).skip(page * 50).limit(51).toArray(),
    queue.aggregate([{ $group: {
      _id: { $ifNull: ["$state", "unknown"] }, count: { $sum: 1 }, attempts: { $sum: "$attempts" },
    } }]).toArray(),
  ]);
  return { notifications: rows.slice(0, 50).map(row => ({ ...row, state: row.state ?? "unknown" })), totals, next: rows.length > 50 };
}

module.exports = { enabled, message, publish, processQueue, start, list };
