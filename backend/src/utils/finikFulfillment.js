const heldStatuses = ["awaiting_payment", "payment_expired"];

function isHeldForPayment(order) {
  return heldStatuses.includes(order.status) ||
    (order.payment?.provider === "finik" && order.payment.status !== "paid");
}

const fulfillmentFilter = {
  status: { $nin: heldStatuses },
  $or: [{ "payment.provider": { $ne: "finik" } }, { "payment.status": "paid" }],
};

async function publishFulfillableOrder(order, publish) {
  if (!isHeldForPayment(order)) await publish();
}

module.exports = { fulfillmentFilter, publishFulfillableOrder };
