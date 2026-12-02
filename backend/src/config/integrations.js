// Fail closed even if a transport is used without the normal server bootstrap.
const telegramAllowed = env => env.APP_ENV === "production" && env.TELEGRAM_ENABLED === "true";
const pushAllowed = env => (["staging", "production"].includes(env.APP_ENV) && env.WEB_PUSH_ENABLED === "true") ||
  (env.APP_ENV === "push-lab" && env.PUSH_LAB_ENABLE_REAL_PUSH === "true");
function smartTelegramInvalidKey(env) {
  const { SMART_TELEGRAM_BOT_TOKEN: token, SMART_TELEGRAM_CHAT_ID: chat,
    SMART_TELEGRAM_PRODUCTION_BOT_ID: productionBot, SMART_TELEGRAM_PRODUCTION_CHAT_ID: productionChat } = env;
  if (env.APP_ENV !== "staging" || env.SMART_TELEGRAM_ENABLED !== "true") return "SMART_TELEGRAM_ENABLED";
  if (!/^\d+:[\w-]+$/.test(token || "")) return "SMART_TELEGRAM_BOT_TOKEN";
  if (!/^-\d+$/.test(chat || "")) return "SMART_TELEGRAM_CHAT_ID";
  if (!/^\d+$/.test(productionBot || "")) return "SMART_TELEGRAM_PRODUCTION_BOT_ID";
  if (!/^-?\d+$/.test(productionChat || "")) return "SMART_TELEGRAM_PRODUCTION_CHAT_ID";
  const botId = BigInt(token.split(":")[0]);
  const groupId = BigInt(chat);
  const legacyBot = env.TELEGRAM_BOT_TOKEN?.trim().split(":")[0];
  const legacyChat = env.TELEGRAM_CHAT_ID?.trim();
  if (botId === BigInt(productionBot) || (/^\d+$/.test(legacyBot || "") && botId === BigInt(legacyBot))) return "SMART_TELEGRAM_BOT_TOKEN";
  if (groupId === BigInt(productionChat) || (/^-?\d+$/.test(legacyChat || "") && groupId === BigInt(legacyChat))) return "SMART_TELEGRAM_CHAT_ID";
  return null;
}

function smartTelegramConfig(env) {
  if (smartTelegramInvalidKey(env)) return null;
  return { token: env.SMART_TELEGRAM_BOT_TOKEN, chat: env.SMART_TELEGRAM_CHAT_ID };
}

module.exports = { telegramAllowed, pushAllowed, smartTelegramConfig, smartTelegramInvalidKey };
