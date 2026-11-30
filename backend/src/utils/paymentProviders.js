const { BookingError } = require("./bookingTime");

const CashPaymentProvider = Object.freeze({ id: "cash", demo: false, settlement: "staff" });
const ManualQRProvider = Object.freeze({ id: "mbank_manual", demo: false, settlement: "review" });

function DemoPaymentProvider(verifyWebhook) {
  return Object.freeze({ demo: true, settlement: "simulation", verifyWebhook });
}

function bankUnavailable() {
  throw new BookingError(409, "payment_api_disabled");
}

/**
 * Adapter contract for the future official merchant integration.
 * @typedef {{ paymentId: string, amount: number, currency: string, idempotencyKey: string }} CreateQrRequest
 * @typedef {{ bankReference: string }} StatusRequest
 * @typedef {{ headers: object, rawBody: Buffer }} WebhookRequest
 * @typedef {{ bankReference: string, amount: number, currency: string, idempotencyKey: string }} RefundRequest
 */
const MBankApiProvider = Object.freeze({
  id: "mbank_api",
  enabled: false,
  demo: false,
  /** @param {CreateQrRequest} _request */
  createDynamicQr(_request) { return bankUnavailable(); },
  /** @param {StatusRequest} _request */
  checkStatus(_request) { return bankUnavailable(); },
  /** @param {WebhookRequest} _request */
  verifyWebhook(_request) { return bankUnavailable(); },
  /** @param {RefundRequest} _request */
  refund(_request) { return bankUnavailable(); },
});

module.exports = { CashPaymentProvider, ManualQRProvider, DemoPaymentProvider, MBankApiProvider };
