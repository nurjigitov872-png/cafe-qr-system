export const paymentsEnabled = import.meta.env.VITE_APP_ENV === "staging" &&
  import.meta.env.VITE_SMART_PAYMENT_ENABLED === "true";

export const manualPaymentsEnabled = paymentsEnabled && import.meta.env.VITE_SMART_PAYMENT_MANUAL_ENABLED === "true";

export const checkoutProviders = ["mbank", "bank_qr", "cash"];
export const demoPaymentSlugs = Object.freeze({ mbank: "mbank", bank_qr: "bank-qr" });

export function demoPaymentPath(orderId, provider) {
  const slug = provider === "mbank_manual" ? demoPaymentSlugs.mbank : demoPaymentSlugs[provider];
  return slug ? "/payment/" + slug + "/" + orderId : null;
}
