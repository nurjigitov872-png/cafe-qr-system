const mongoose = require("mongoose");
const { randomUUID } = require("node:crypto");
const { smartTelegramConfig } = require("../config/integrations");
const { events, message, formatVersion, messageLimit, keyboard } = require("./smartTelegramMessage");

const enabled = (env = process.env) => env.APP_ENV === "staging" && env.SMART_TELEGRAM_ENABLED === "true";

const collection = () => mongoose.connection.collection("smartTelegramEvents");
const throttleCollection = () => mongoose.connection.collection("smartTelegramThrottle");
const maxAttempts = 4;
const leaseMs = 30_000;

async function send(event, config) {
  try {
    const html = event.formatVersion === formatVersion;
    const markup = html ? keyboard(event) : undefined;
    const response = await fetch("https://api.telegram.org/bot" + config.token + "/sendMessage", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: config.chat, text: event.text,
        ...(html && { parse_mode: "HTML", link_preview_options: { is_disabled: true } }),
        ...(markup && { reply_markup: markup }),
      }), signal: AbortSignal.timeout(5000), redirect: "error",
    });
    const result = await response.json();
    if (response.ok && result.ok === true) return { state: "sent", ...(html && { actions: markup?.inline_keyboard.flat() ?? [] }) };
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
      channel: event.channel, orderStatus: event.orderStatus, formatVersion,
      state: "queued", attempts: 0, createdAt: now, updatedAt: now, nextAttemptAt: now,
    });
  } catch (error) {
    if (error?.code !== 11000) console.warn("[Smart Telegram] Could not queue notification.");
  }
}

async function enqueueConfirmedOrder(order, session) {
  const event = message("order.new", order);
  if (!event) throw new Error("Finik order notification unavailable");
  const now = new Date();
  await collection().updateOne({ _id: event.key }, { $setOnInsert: {
    kind: event.kind, entityId: event.entityId, text: event.text, demo: event.demo,
    channel: event.channel, orderStatus: event.orderStatus, formatVersion,
    state: "queued", attempts: 0, createdAt: now, updatedAt: now, nextAttemptAt: now,
  } }, { upsert: true, session });
}

async function enqueueReservationEvent(kind, reservation, session) {
  if (!enabled()) return;
  const event = message(kind, reservation);
  if (!event) return;
  const now = new Date();
  await collection().updateOne({ _id: event.key }, { $setOnInsert: {
    kind: event.kind, entityId: event.entityId, text: event.text, demo: event.demo,
    formatVersion, state: "queued", attempts: 0, createdAt: now, updatedAt: now, nextAttemptAt: now,
  } }, { upsert: true, session });
}

async function removeQueuedReservationReminder(reservation, session) {
  if (!enabled()) return;
  const event = message("reservation.reminder", reservation);
  if (event) await collection().deleteOne({ _id: event.key, state: { $in: ["queued", "retrying"] } }, { session });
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
    const result = await send(event, config);
    const updatedAt = new Date();
    const retry = result.retryMs && event.attempts < maxAttempts;
    await queue.updateOne({ _id: event._id, state: "sending", lease }, {
      $set: { state: retry ? "retrying" : result.state, updatedAt,
        ...(result.reason && { reason: result.reason }),
        ...(result.state === "sent" && { sentAt: updatedAt }),
        ...(result.actions && { sentActions: result.actions }),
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

async function list(page, issuesOnly, { kind, state, from, to, search, preview } = {}) {
  const conditions = [];
  if (issuesOnly) conditions.push({ $or: [{ state: { $in: ["retrying", "failed", "unknown"] } }, { state: { $exists: false } }] });
  if (typeof kind === "string" && Object.hasOwn(events, kind)) conditions.push({ kind });
  if (state === "unknown") conditions.push({ $or: [{ state }, { state: null }] });
  else if (["queued", "sending", "retrying", "sent", "failed"].includes(state)) conditions.push({ state });
  if (from || to) conditions.push({ createdAt: {
    ...(from && { $gte: new Date(from + "T00:00:00+06:00") }),
    ...(to && { $lt: new Date(Date.parse(to + "T00:00:00+06:00") + 86400000) }),
  } });
  if (typeof search === "string" && search.trim()) {
    const id = search.trim().replace(/^(?:#|№)\s*/, "").toLowerCase();
    conditions.push(/^[0-9a-f]{1,24}$/.test(id) ? {
      kind: /^(order|courier|payment)\./,
      entityId: id.length === 24 ? id : new RegExp(id + "$", "i"),
    } : { _id: { $in: [] } });
  }
  const filter = conditions.length ? { $and: conditions } : {};
  const queue = collection();
  const [rows, totals] = await Promise.all([
    queue.find(filter, { projection: {
      kind: 1, entityId: 1, demo: 1, state: 1, attempts: 1, reason: 1,
      createdAt: 1, updatedAt: 1, nextAttemptAt: 1, sentAt: 1, channel: 1, orderStatus: 1,
      ...(preview && { text: 1, formatVersion: 1, sentActions: 1 }),
    } }).sort({ createdAt: -1, _id: -1 }).skip(page * 50).limit(51).toArray(),
    queue.aggregate([{ $group: {
      _id: { $ifNull: ["$state", "unknown"] }, count: { $sum: 1 }, attempts: { $sum: "$attempts" },
    } }]).toArray(),
  ]);
  const notifications = rows.slice(0, 50).map(({ text, formatVersion: version, sentActions, ...row }) => {
    const html = version === formatVersion && typeof text === "string" && text.startsWith("<b>[STAGING] SMART CAFÉ</b>");
    const plain = version === 2 && typeof text === "string" && text.startsWith("[STAGING] ");
    const show = preview && row.state === "sent" && (html || plain) && text.length <= messageLimit;
    return {
      ...row,
      state: row.state ?? "unknown",
      ...(row.state === "sent" && { sentAt: row.sentAt ?? row.updatedAt }),
      ...(show && { preview: text, previewFormat: html ? "html" : "plain" }),
      ...(show && html && { previewActions: Array.isArray(sentActions) ? sentActions : [] }),
    };
  });
  return { notifications, totals, next: rows.length > 50 };
}

module.exports = { enabled, message, publish, enqueueConfirmedOrder, enqueueReservationEvent, removeQueuedReservationReminder,
  processQueue, start, list };
