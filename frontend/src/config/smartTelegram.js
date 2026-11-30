export const smartTelegramEnabled = import.meta.env.VITE_APP_ENV === "staging" &&
  import.meta.env.VITE_SMART_TELEGRAM_ENABLED === "true";
