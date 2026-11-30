// Fail closed even if a transport is used without the normal server bootstrap.
const telegramAllowed = env => env.APP_ENV === "production" && env.TELEGRAM_ENABLED === "true";
const pushAllowed = env => (["staging", "production"].includes(env.APP_ENV) && env.WEB_PUSH_ENABLED === "true") ||
  (env.APP_ENV === "push-lab" && env.PUSH_LAB_ENABLE_REAL_PUSH === "true");
function smartTelegramConfig(env) {
  const { SMART_TELEGRAM_BOT_TOKEN: token, SMART_TELEGRAM_CHAT_ID: chat,
    SMART_TELEGRAM_PRODUCTION_BOT_ID: productionBot, SMART_TELEGRAM_PRODUCTION_CHAT_ID: productionChat } = env;
  if (env.APP_ENV !== "staging" || env.SMART_TELEGRAM_ENABLED !== "true" ||
      !/^\d+:[\w-]+$/.test(token || "") || !/^-\d+$/.test(chat || "") ||
      !/^\d+$/.test(productionBot || "") || !/^-?\d+$/.test(productionChat || "")) return null;
  const botId = BigInt(token.split(":")[0]);
  const groupId = BigInt(chat);
  const legacyBot = env.TELEGRAM_BOT_TOKEN?.trim().split(":")[0];
  const legacyChat = env.TELEGRAM_CHAT_ID?.trim();
  if (botId === BigInt(productionBot) || groupId === BigInt(productionChat) ||
      (/^\d+$/.test(legacyBot || "") && botId === BigInt(legacyBot)) ||
      (/^-?\d+$/.test(legacyChat || "") && groupId === BigInt(legacyChat))) return null;
  return { token, chat };
}

module.exports = { telegramAllowed, pushAllowed, smartTelegramConfig };
