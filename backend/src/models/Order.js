const mongoose = require("mongoose");

const { enabled, newPayment, statuses, providers } = require("../utils/paymentPolicy");
const paymentSchema = new mongoose.Schema({
  id: { type: String, required: true },
  amount: { type: Number, required: true },
  currency: { type: String, enum: ["KGS"], required: true },
  provider: { type: String, enum: Object.keys(providers), required: true },
  status: { type: String, enum: statuses, required: true },
  providerLocked: Boolean,
  expiresAt: Date,
  finikUrl: { type: String, select: false },
  finikLease: { type: String, select: false },
  finikLeaseUntil: { type: Date, select: false },
  finikAccountId: { type: String, select: false },
  finikDispatched: { type: Boolean, select: false },
  qrAsset: String,
  recipient: String,
  history: [new mongoose.Schema({ eventId: String, status: String, at: Date, source: String, actor: String, bankTransaction: String, finikTransactionId: String }, { _id: false })],
}, { _id: false });


const orderItemSchema = new mongoose.Schema(
  {
    productId: { type: mongoose.Schema.Types.ObjectId, ref: "Product" },
    name: { type: String, required: true },
    qty: { type: Number, required: true, default: 1 },
    price: { type: Number, required: true },
    selectedOptions: { type: Object, default: {} },
  },
  { _id: false }
);

const orderSchema = new mongoose.Schema(
  {
    telegramCustomerId: { type: String, index: true, select: false },
    tableNumber: { type: Number, required() { return !["pickup", "delivery"].includes(this.channel); } },
    channel: { type: String, enum: ["pickup", "delivery"] },
    courierId: { type: mongoose.Schema.Types.ObjectId, ref: "Courier" },
    deliveryState: String,
    deliveryProvider: String,
    deliveryFee: Number,
    deliveryDistanceKm: Number,
    deliveryMinutes: Number,
    deliveryDemo: Boolean,
    deliveryRevision: Number,
    deliveryActive: Boolean,
    deliveredAt: Date,
    deliveryContact: { type: String, select: false },
    deliveryCode: { type: String, select: false },
    deliveryCodeAttempts: { type: Number, select: false },
    deliveryCodeAttemptUntil: { type: Date, select: false },
    deliveryRequestKey: { type: String, select: false },
    deliveryFingerprint: { type: String, select: false },
    deliveryGps: { type: new mongoose.Schema({ lat: Number, lng: Number, updatedAt: Date }, { _id: false }), select: false },
    scheduledFor: Date,
    estimatedPrepMinutes: Number,
    estimatedReadyAt: Date,
    pickupContact: { type: String, select: false },
    pickupRequestKey: { type: String, select: false },
    pickupFingerprint: { type: String, select: false },
    pickupCode: { type: String, select: false },
    pickupAttempts: { type: Number, select: false },
    pickupAttemptUntil: { type: Date, select: false },
    items: {
      type: [orderItemSchema],
      required: true,
      validate: [(v) => Array.isArray(v) && v.length > 0, "Order items required"],
    },
    comment: { type: String, default: "" },
    orderType: {
      type: String,
      enum: ["dinein", "takeaway", "delivery"],
      default: "dinein",
    },
    paymentMethod: {
      type: String,
      enum: ["cash", "online", "card_online"],
      default: "cash",
    },
    payment: paymentSchema,
    qrPaymentRequest: { type: String, select: false },
    qrPaymentFingerprint: { type: String, select: false },
    paymentStatus: {
      type: String,
      enum: ["pending", "paid", "failed"],
      default: "pending",
    },
    status: {
      type: String,
      enum: ["awaiting_payment", "payment_expired", "confirmed", "pending", "preparing", "ready", "served", "cancelled"],
      default: "pending",
    },
    totalAmount: { type: Number, required: true, default: 0 },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, result) {
        if (providers[result.payment?.provider]?.demo) result.paymentDemo = true;
        if (result.payment?.provider === "mbank_manual") result.paymentManual = true;
        delete result.telegramCustomerId;
        delete result.payment;
        delete result.qrPaymentRequest;
        delete result.qrPaymentFingerprint;
        return result;
      },
    },
  }
);

orderSchema.pre("validate", function () {
  if (this.isNew && this.payment?.provider === "finik") {
    if (this.status !== "awaiting_payment" || this.payment.status !== "pending" ||
        this.paymentStatus !== "pending" || this.paymentMethod !== "online" ||
        this.payment.amount !== Math.round(this.totalAmount * 100) ||
        this.payment.amount <= 0 || !this.payment.expiresAt) {
      this.invalidate("payment", "New Finik orders require an unpaid payment attempt");
    }
  }
  if (this.isNew && enabled() && !this.payment) {
    this.payment = newPayment(this.totalAmount);
    this.paymentMethod = "cash";
  }
});

module.exports = mongoose.model("Order", orderSchema);
