const { fail } = require("./environmentDiagnostic");

function customerTelegramConfig(env, origins) {
  const enabled = env.CUSTOMER_TELEGRAM_ENABLED;
  if (enabled === undefined || enabled === "false") return null;
  if (enabled !== "true" || env.APP_ENV !== "staging") fail("CUSTOMER_TELEGRAM_ENABLED");
  const { CUSTOMER_TELEGRAM_BOT_TOKEN: token, CUSTOMER_TELEGRAM_WEBHOOK_SECRET: webhookSecret } = env;
  const botId = token?.split(":")[0];
  const adminTokens = [env.SMART_TELEGRAM_BOT_TOKEN, env.TELEGRAM_BOT_TOKEN];
  function https(name) {
    let url;
    try { url = new URL(env[name]); } catch { fail(name); }
    if (url.protocol !== "https:" || url.username || url.password) fail(name);
    return url;
  }
  if (!/^\d+:[\w-]{20,}$/.test(token || "") || adminTokens.some(value => value?.trim().split(":")[0] === botId)) {
    fail("CUSTOMER_TELEGRAM_BOT_TOKEN");
  }
  if (!/^[\w-]{32,256}$/.test(webhookSecret || "")) fail("CUSTOMER_TELEGRAM_WEBHOOK_SECRET");
  const app = https("CUSTOMER_TELEGRAM_APP_URL");
  if (!origins.includes(app.origin) || app.pathname !== "/" || app.search || app.hash) {
    fail("CUSTOMER_TELEGRAM_APP_URL");
  }
  const testChat = env.CUSTOMER_TELEGRAM_TEST_CHAT_ID;
  if (testChat && !/^[1-9]\d{0,15}$/.test(testChat)) fail("CUSTOMER_TELEGRAM_TEST_CHAT_ID");
  return { token, webhookSecret, testChat, origin: app.origin, welcomePhoto: https("CUSTOMER_TELEGRAM_WELCOME_PHOTO").href };
}

module.exports = { customerTelegramConfig };
