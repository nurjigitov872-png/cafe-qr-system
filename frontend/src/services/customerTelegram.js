import { hasTelegramPresentation, rememberTelegramPresentation } from "./telegramPresentation.mjs";
import { API } from "../config/connections";

export const customerTelegramEnabled = import.meta.env.VITE_APP_ENV === "staging" &&
  import.meta.env.VITE_CUSTOMER_TELEGRAM_ENABLED === "true";
const launchHasTelegramData = typeof window !== "undefined" && new URLSearchParams(window.location.hash.slice(1)).has("tgWebAppData");
let sdk;
let session;
let presentationDetected = false;

export function loadTelegram() {
  if (!telegramPresentation() || window.location.pathname.startsWith("/admin")) {
    return Promise.resolve(null);
  }
  sdk ??= new Promise(resolve => {
    if (window.Telegram?.WebApp) {
      rememberTelegramPresentation(window);
      return resolve(window.Telegram.WebApp);
    }
    const script = document.createElement("script");
    script.src = "https://telegram.org/js/telegram-web-app.js?65";
    script.onload = () => {
      const app = window.Telegram?.WebApp || null;
      if (app) rememberTelegramPresentation(window);
      resolve(app);
    };
    script.onerror = () => resolve(null);
    document.head.append(script);
  });
  return sdk;
}

// Presentation hints never grant a customer session. Only signed initData does.
export function telegramPresentation() {
  if (!customerTelegramEnabled || typeof window === "undefined") return false;
  // Router transitions can remove the launch parameters before the SDK finishes loading.
  presentationDetected ||= hasTelegramPresentation(window);
  return presentationDetected;
}

export const telegramLaunch = () => customerTelegramEnabled &&
  (launchHasTelegramData || Boolean(window.Telegram?.WebApp?.initData));

export async function telegramRequest(path, options = {}) {
  const response = await fetch(API + "/customer-telegram" + path, { redirect: "error", cache: "no-store", ...options });
  if (!response.ok) {
    const { code } = await response.json().catch(() => ({}));
    if (code === "test_chat_not_configured") throw new Error("Тесттик Telegram чат staging конфигурациясында көрсөтүлүшү керек.");
    throw new Error(response.status === 401 ? "Telegram аркылуу Mini App’ты кайра ачыңыз." :
      response.status === 400 ? "Киргизилген маалыматты текшериңиз." : "Сурамды аткаруу мүмкүн болгон жок.");
  }
  return response.status === 202 ? null : response.json();
}

export async function telegramCustomerHeaders(required = false) {
  if (!customerTelegramEnabled) return {};
  const initData = (await loadTelegram())?.initData;
  if (!initData && !required && !telegramLaunch()) return {};
  if (!initData) throw new Error("Telegram аркылуу Mini App’ты кайра ачыңыз.");
  session ??= telegramRequest("/session", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ initData }),
  }).catch(error => { session = undefined; throw error; });
  return { "X-Telegram-Customer": (await session).token };
}
