function customerTelegramConfig(env, origins) {
  if (env.CUSTOMER_TELEGRAM_ENABLED !== "true") return null;
  const { CUSTOMER_TELEGRAM_BOT_TOKEN: token, CUSTOMER_TELEGRAM_WEBHOOK_SECRET: webhookSecret } = env;
  const botId = token?.split(":")[0];
  const adminTokens = [env.SMART_TELEGRAM_BOT_TOKEN, env.TELEGRAM_BOT_TOKEN];
  function https(name) {
    const url = new URL(env[name]);
    if (url.protocol !== "https:" || url.username || url.password) throw new Error(name);
    return url;
  }
  if (env.APP_ENV !== "staging" || !/^\d+:[\w-]{20,}$/.test(token || "") ||
      !/^[\w-]{32,256}$/.test(webhookSecret || "") ||
      adminTokens.some(value => value?.trim().split(":")[0] === botId)) {
    throw new Error("Invalid customer Telegram configuration");
  }
  const app = https("CUSTOMER_TELEGRAM_APP_URL");
  if (!origins.includes(app.origin) || app.pathname !== "/" || app.search || app.hash) {
    throw new Error("Invalid customer Mini App origin");
  }
  const testChat = env.CUSTOMER_TELEGRAM_TEST_CHAT_ID;
  if (testChat && !/^[1-9]\d{0,15}$/.test(testChat)) throw new Error("Invalid test chat");
  return { token, webhookSecret, testChat, origin: app.origin, welcomePhoto: https("CUSTOMER_TELEGRAM_WELCOME_PHOTO").href };
}

module.exports = { customerTelegramConfig };
