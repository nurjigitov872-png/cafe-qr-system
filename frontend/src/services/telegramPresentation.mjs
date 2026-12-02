const sessionKey = "cafe_telegram_presentation";

function launchParams(value) {
  const query = value.includes("?") ? value.slice(value.indexOf("?") + 1) : value;
  return new URLSearchParams(query.replace(/^[#?]/, ""));
}

export function hasTelegramPresentation(browser) {
  const app = browser.Telegram?.WebApp;
  if (app?.initData || (app?.platform && app.platform !== "unknown")) return true;

  for (const value of [browser.location.hash, browser.location.search]) {
    const params = launchParams(value);
    if (params.has("tgWebAppData") ||
        (params.get("tgWebAppPlatform") && params.get("tgWebAppVersion"))) return true;
  }

  try { return browser.sessionStorage.getItem(sessionKey) === "1"; }
  catch { return false; }
}

export function rememberTelegramPresentation(browser) {
  try { browser.sessionStorage.setItem(sessionKey, "1"); }
  catch { /* Launch parameters and the SDK still work with restricted storage. */ }
}
