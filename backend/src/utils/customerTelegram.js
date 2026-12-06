const { timingSafeEqual } = require("node:crypto");
const express = require("express");
const Order = require("../models/Order");
const { Contact, Campaign, Job, Slot } = require("../models/CustomerTelegram");
const { requireAdmin, signToken, verifyToken } = require("../middleware/auth");
const { telegramUser } = require("./telegramInitData");

const labels = {
  pending: "Заказ кабыл алынды",
  preparing: "Заказ даярдалууда",
  ready: "Заказ даяр",
  en_route: "Курьер жолдо",
  delivered: "Заказ жеткирилди",
  paid: "Төлөм ырасталды",
};
const destinations = [
  ["Менюну ачуу", "/telegram"],
  ["Жеткирүү", "/delivery"],
  ["Алып кетүү", "/pickup"],
  ["Стол брондоо", "/reservation"],
  ["Менин заказдарым", "/telegram/orders"],
  ["Акциялар", "/telegram/offers"],
];

function createCustomerTelegram(config) {
  const router = express.Router();
  const handle = action => async (req, res) => {
    try { await action(req, res); }
    catch { res.status(503).json({ code: "customer_telegram_unavailable" }); }
  };
  const url = path => config.origin + path;
  const open = (text, path) => ({ text, web_app: { url: url(path) } });

  async function call(method, payload) {
    const response = await fetch("https://api.telegram.org/bot" + config.token + "/" + method, {
      method: "POST", redirect: "error", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload), signal: AbortSignal.timeout(8000),
    });
    const result = await response.json();
    if (result.ok) return result.result;
    const error = new Error("Telegram request rejected");
    error.status = result.error_code;
    error.retryAfter = result.parameters?.retry_after;
    throw error;
  }

  async function enqueue(id, data) {
    await Job.updateOne({ _id: id }, { $setOnInsert: {
      ...data, due: new Date(), expires: data.expires || new Date(Date.now() + 7 * 86400000),
    } }, { upsert: true }).catch(error => {
      if (error.code !== 11000) throw error;
    });
  }

  async function publish(kind, order) {
    try {
      const state = { "order.new": "pending", "order.status": order.status,
        "courier.en_route": "en_route", "courier.delivered": "delivered", "payment.paid": "paid" }[kind];
      if (!labels[state] || !order._id) return;
      const owner = order.telegramCustomerId || (await Order.findById(order._id).select("+telegramCustomerId").lean())?.telegramCustomerId;
      if (!owner) return;
      await enqueue("order:" + order._id + ":" + state, { chat: owner,
        text: labels[state] + " · #" + String(order._id).slice(-6).toUpperCase() });
    } catch { console.warn("Customer Telegram order notification could not be queued"); }
  }

  function identity(req, res, next) {
    const token = req.get("X-Telegram-Customer");
    if (!token) return next();
    if (!req.app.get("customerTelegram")) return res.sendStatus(503);
    try {
      const claims = verifyToken(token);
      if (claims.role !== "telegram-customer" || !/^\d+$/.test(claims.sub)) throw new Error();
      req.telegramCustomerId = claims.sub;
    } catch { return res.sendStatus(401); }
    next();
  }

  router.post("/session", (req, res) => {
    const id = telegramUser(req.body?.initData, config.token);
    if (!id) return res.sendStatus(401);
    res.set("Cache-Control", "no-store").json({ token: signToken({ role: "telegram-customer" }, id, "12h") });
  });
  router.get("/orders", identity, handle(async (req, res) => {
    if (!req.telegramCustomerId) return res.sendStatus(401);
    const orders = await Order.find({ telegramCustomerId: req.telegramCustomerId })
      .sort({ createdAt: -1 }).limit(50).select("status channel deliveryState totalAmount payment.status payment.provider createdAt").lean();
    res.set("Cache-Control", "no-store").json(orders.map(({ payment, ...order }) => ({
      ...order, paymentConfirmed: payment?.status === "paid" && ["cash", "mbank_manual"].includes(payment?.provider),
    })));
  }));

  router.post("/orders/:id/access", identity, handle(async (req, res) => {
    if (!req.telegramCustomerId) return res.sendStatus(401);
    if (!/^[a-f0-9]{24}$/.test(req.params.id)) return res.sendStatus(404);
    const order = await Order.exists({ _id: req.params.id, telegramCustomerId: req.telegramCustomerId });
    if (!order) return res.sendStatus(404);
    res.set("Cache-Control", "no-store").json({ orderToken: signToken({ role: "customer" }, order._id, "12h") });
  }));

  router.post("/webhook", handle(async (req, res) => {
    const actual = Buffer.from(req.get("X-Telegram-Bot-Api-Secret-Token") || "");
    const secret = Buffer.from(config.webhookSecret);
    if (actual.length !== secret.length || !timingSafeEqual(actual, secret)) return res.sendStatus(403);
    const { message } = req.body || {};
    const messageId = message?.message_id;
    const id = message?.from?.id;
    if (!Number.isSafeInteger(messageId) || messageId <= 0 || !Number.isSafeInteger(id) || id <= 0 ||
        message.chat?.type !== "private" || message.chat.id !== id) return res.sendStatus(204);
    const chat = String(id);
    const replyKey = "message:" + chat + ":" + messageId;
    const command = message.text?.split(/\s|@/)[0];
    if (command === "/subscribe" || command === "/unsubscribe") {
      await Contact.updateOne({ _id: chat }, { $setOnInsert: { subscribed: false } }, { upsert: true });
      await Contact.updateOne({ _id: chat, $or: [{ consentUpdate: { $exists: false } }, { consentUpdate: { $lt: messageId } }] },
        { $set: { consentUpdate: messageId, subscribed: command === "/subscribe" } });
      const contact = await Contact.findById(chat).lean();
      await enqueue(replyKey, { chat, text: contact.subscribed
        ? "Акцияларга жазылдыңыз. Токтотуу үчүн /unsubscribe."
        : "Акциялардан жазылуу токтотулду." });
    } else if (command === "/start") {
      await enqueue(replyKey, { chat, method: "sendPhoto", payload: {
        photo: config.welcomePhoto,
        caption: "SMART CAFÉ’ге кош келиңиз! Акцияларга жазылуу үчүн /subscribe. Токтотуу үчүн /unsubscribe.",
        reply_markup: { inline_keyboard: destinations.map(([text, path]) => [open(text, path)]) },
      } });
    }
    res.sendStatus(204);
  }));

  const active = now => ({ published: true, startsAt: { $lte: now }, endsAt: { $gt: now } });
  router.get("/offers", handle(async (req, res) => {
    res.json(await Campaign.find(active(new Date())).sort({ startsAt: -1 }).limit(50)
      .select("photo title text button path startsAt endsAt").lean());
  }));

  router.get("/campaigns", requireAdmin, handle(async (req, res) => {
    res.json(await Campaign.find().sort({ createdAt: -1 }).limit(100).lean());
  }));
  router.post("/campaigns", requireAdmin, handle(async (req, res) => {
    const { photo, title, text, button, path, startsAt, endsAt } = req.body || {};
    const validText = (value, max) => typeof value === "string" && value.trim() && value.length <= max;
    const start = new Date(startsAt), end = new Date(endsAt);
    let image;
    try { image = new URL(photo); } catch { return res.sendStatus(400); }
    if (!validText(photo, 2048) || image.protocol !== "https:" || image.username || image.password ||
        !validText(title, 100) || !validText(text, 850) || !validText(button, 50) ||
        !destinations.some(([, destination]) => destination === path) ||
        typeof startsAt !== "string" || typeof endsAt !== "string" || !(end > start) || end <= new Date()) {
      return res.sendStatus(400);
    }
    res.status(201).json(await Campaign.create({ photo, title, text, button, path, startsAt: start, endsAt: end }));
  }));
  router.post("/campaigns/:id/publish", requireAdmin, handle(async (req, res) => {
    if (!/^[a-f0-9]{24}$/.test(req.params.id)) return res.sendStatus(404);
    const campaign = await Campaign.findOneAndUpdate({ _id: req.params.id, endsAt: { $gt: new Date() } },
      { $set: { published: true } });
    res.sendStatus(campaign ? 202 : 404);
  }));

  const offer = campaign => ({ photo: campaign.photo, caption: campaign.title + "\n\n" + campaign.text,
    reply_markup: { inline_keyboard: [[open(campaign.button, campaign.path)]] } });

  router.post("/campaigns/:id/test", requireAdmin, handle(async (req, res) => {
    const chat = config.testChat;
    if (!chat) return res.status(400).json({ code: "test_chat_not_configured" });
    if (!/^[a-f0-9]{24}$/.test(req.params.id)) return res.sendStatus(404);
    const campaign = await Campaign.findById(req.params.id).lean();
    if (!campaign) return res.sendStatus(404);
    await enqueue("test:" + campaign._id + ":" + chat + ":" + Math.floor(Date.now() / 60000),
      { chat, method: "sendPhoto", payload: offer(campaign) });
    res.sendStatus(202);
  }));

  async function expandCampaign(now) {
    const campaign = await Campaign.findOne({ ...active(now), expanded: false }).sort({ startsAt: 1 }).lean();
    if (!campaign) return;
    const contacts = await Contact.find({ subscribed: true, _id: { $gt: campaign.cursor } }).sort({ _id: 1 }).limit(50).lean();
    for (const { _id: chat } of contacts) {
      await enqueue("campaign:" + campaign._id + ":" + chat, { chat, campaign: campaign._id,
        method: "sendPhoto", payload: offer(campaign), expires: campaign.endsAt });
    }
    await Campaign.updateOne({ _id: campaign._id, cursor: campaign.cursor }, { $set: {
      cursor: contacts.at(-1)?._id || campaign.cursor, expanded: contacts.length < 50,
    } });
  }

  async function tick() {
    const now = new Date();
    const leaseEnd = new Date(+now + 30000);
    const slot = await Slot.findOneAndUpdate({ _id: "send", next: { $lte: now } }, { $set: { next: leaseEnd } });
    if (!slot) return;
    const job = await Job.findOneAndUpdate({ due: { $lte: now }, expires: { $gt: now } },
      { $set: { due: new Date(+now + 60000) }, $inc: { attempts: 1 } }, { sort: { due: 1 }, new: true });
    const release = next => Slot.updateOne({ _id: "send", next: leaseEnd }, { $set: { next } });
    if (!job) return release(new Date(+now + 1500));
    const claim = { _id: job._id, attempts: job.attempts };
    let next = new Date(+now + 1500);
    try {
      if (job.campaign && !await Contact.exists({ _id: job.chat, subscribed: true })) {
        await Job.updateOne(claim, { $unset: { due: 1 } });
        return;
      }
      const reservationJob = Boolean(job.reservationRecipient);
      const chat = reservationJob ? require("./reservations").reservationRecipient(job.reservationRecipient) : job.chat;
      if (reservationJob) {
        const claimed = await Job.updateOne(claim, { $unset: { due: 1 } });
        if (!claimed.modifiedCount || !chat) return;
      }
      await call(job.method || "sendMessage", {
        chat_id: chat, ...(job.payload || { text: job.text, reply_markup: reservationJob
          ? { inline_keyboard: [[open("Брондоону көрүү", "/reservation")]] }
          : job._id.startsWith("order:")
          ? { inline_keyboard: [[open("Менин заказдарым", "/telegram/orders")]] } : undefined }),
      });
      await Job.updateOne(claim, { $unset: { due: 1 } });
    } catch (error) {
      const seconds = error.status === 429 ? Math.max(1, Number(error.retryAfter) || 30) : 5 * 2 ** job.attempts;
      const due = new Date(Date.now() + 1000 * seconds);
      if (error.status === 429) next = due;
      const retry = job.attempts < 6 && (error.status === 429 ||
        (!job.reservationRecipient && (!error.status || error.status >= 500)));
      await Job.updateOne(claim, retry ? { $set: { due } } : { $unset: { due: 1 } });
    } finally {
      await release(next);
    }
  }

  async function start() {
    await Promise.all([Contact.init(), Campaign.init(), Job.init(), Slot.init()]);
    await Slot.updateOne({ _id: "send" }, { $setOnInsert: { next: new Date(0) } }, { upsert: true });
    function loop(work, delay) {
      const run = async () => {
        try { await work(); }
        catch { console.warn("Customer Telegram worker will retry"); }
        setTimeout(run, delay).unref();
      };
      void run();
    }
    loop(tick, 750);
    loop(() => expandCampaign(new Date()), 3000);
  }

  return { router, identity, publish, start };
}

module.exports = { createCustomerTelegram };
