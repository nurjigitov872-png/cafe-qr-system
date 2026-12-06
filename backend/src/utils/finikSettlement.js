const Order = require("../models/Order");
const { verifyFinikWebhook } = require("./finikWebSdk");
const telegram = require("./smartTelegram");

async function settleFinikWebhook(headers, rawBody, publicHost, now = new Date(), trustKey) {
  const event = await verifyFinikWebhook(headers, rawBody, publicHost, +now, trustKey);
  if (!event) return "invalid";
  const events = Order.db.collection("finik_webhook_events");
  const outbox = Order.db.collection("finik_order_outbox");
  try {
    return await Order.db.transaction(async session => {
      const record = {
        _id: event.transactionId,
        paymentId: event.paymentId,
        amount: event.amount,
        currency: event.currency,
        receivedAt: now,
      };
      await events.insertOne(record, { session });
      const order = await Order.findOneAndUpdate({
        status: "awaiting_payment",
        "payment.provider": "finik",
        "payment.id": event.paymentId,
        "payment.amount": event.amount,
        "payment.currency": event.currency,
        "payment.status": "pending",
        "payment.expiresAt": { $gt: now },
        ...(event.accountId && { "payment.finikAccountId": event.accountId }),
      }, {
        $set: { status: "confirmed", paymentStatus: "paid", "payment.status": "paid" },
        $push: { "payment.history": { status: "paid", at: now, source: "finik", finikTransactionId: event.transactionId } },
      }, { new: true, session });

      const existing = order || await Order.findOne({
        "payment.provider": "finik", "payment.id": event.paymentId,
      }).select("status payment.amount payment.currency payment.status payment.expiresAt").session(session);
      const expired = existing?.payment?.expiresAt && +existing.payment.expiresAt <= +now;
      const matchesAmount = existing?.payment?.amount === event.amount && existing.payment.currency === event.currency;
      const test = !existing && await Order.db.collection("finik_test_payments").findOne({
        _id: event.paymentId, amount: event.amount, expiresAt: { $gt: now },
      }, { session });
      const outcome = order ? "confirmed" : test ? "beta_test" : expired && matchesAmount ? "late" : "needs_review";
      if (order) {
        if (order.channel === "delivery") {
          await Order.updateOne({ _id: order._id }, { $set: { deliveryState: "unassigned" } }, { session });
          order.deliveryState = "unassigned";
        }
        await telegram.enqueueConfirmedOrder(order, session);
        await outbox.insertOne({
          _id: String(order._id), orderId: order._id, kind: "order.new", status: "queued", nextAttemptAt: now,
        }, { session });
      }
      await events.updateOne({ _id: record._id }, {
        $set: { outcome, ...(existing && { orderId: existing._id }) },
      }, { session });
      return outcome;
    });
  } catch (error) {
    if (error.code === 11000 && await events.findOne({ _id: event.transactionId })) return "duplicate";
    throw error;
  }
}

module.exports = { settleFinikWebhook };
