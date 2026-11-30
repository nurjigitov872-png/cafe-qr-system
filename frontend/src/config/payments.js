export const paymentsEnabled = import.meta.env.VITE_APP_ENV === "staging" &&
  import.meta.env.VITE_SMART_PAYMENT_ENABLED === "true";
