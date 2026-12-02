const fs = require("node:fs");
const path = require("node:path");
const { telegramAllowed, pushAllowed, smartTelegramInvalidKey } = require("./integrations");
const { fail } = require("./environmentDiagnostic");
const present = value => typeof value === "string" && value.trim().length > 0;
const loopback = host => host === "localhost" || host === "[::1]" || host === "127.0.0.1";
function loadEnvironment(external = process.env, directory = path.resolve(__dirname, "../.."), readFile = fs.readFileSync) {
  // APP_ENV must be selected outside private files; never fall back to legacy .env.
  const appEnv = external.APP_ENV;
  if (!["local", "staging", "production"].includes(appEnv)) fail("APP_ENV");
  let file = {};
  try { file = require("dotenv").parse(readFile(path.join(directory, ".env." + appEnv))); }
  catch (error) { if (error.code !== "ENOENT") fail("APP_ENV"); }
  if (file.APP_ENV && file.APP_ENV !== appEnv) fail("APP_ENV");
  return { ...file, ...external, APP_ENV: appEnv };
}
function webOrigin(value, key, local) {
  let url;
  try { url = new URL(value); } catch { fail(key); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== "/") fail(key);
  if (local ? !loopback(url.hostname) : url.protocol !== "https:" || loopback(url.hostname)) fail(key);
  return url;
}
function validateEnvironment(env) {
  const appEnv = env.APP_ENV;
  if (!["local", "staging", "production"].includes(appEnv)) fail("APP_ENV");
  const local = appEnv === "local";
  if (local ? env.NODE_ENV && !["development", "test"].includes(env.NODE_ENV) : env.NODE_ENV !== "production") fail("NODE_ENV");
  if (!present(env.JWT_SECRET) || env.JWT_SECRET.length < 32 || /REPLACE|CHANGE_ME|YOUR_SECRET/i.test(env.JWT_SECRET)) fail("JWT_SECRET");
  if (local ? !env.JWT_SECRET.startsWith("local-") : env.JWT_SECRET.startsWith("local-")) fail("JWT_SECRET");
  if (!present(env.ADMIN_USERNAME)) fail("ADMIN_USERNAME");
  if (!present(env.ADMIN_PASSWORD) || env.ADMIN_PASSWORD.length < 12) fail("ADMIN_PASSWORD");
  const port = Number(env.PORT || 10000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) fail("PORT");
  for (const flag of ["TELEGRAM_ENABLED", "WEB_PUSH_ENABLED", "PUSH_TEST_ENABLED", "SMART_PAYMENT_ENABLED", "SMART_PAYMENT_MANUAL_ENABLED", "SMART_TELEGRAM_ENABLED"]) {
    if (env[flag] !== undefined && !["true", "false"].includes(env[flag])) fail(flag);
  }
  if (appEnv === "staging" && env.SMART_PAYMENT_ENABLED === "true" &&
      !/^[a-f0-9]{64}$/i.test(env.SMART_PAYMENT_DEMO_WEBHOOK_SECRET || "")) fail("SMART_PAYMENT_DEMO_WEBHOOK_SECRET");
  if (appEnv === "staging" && env.SMART_PAYMENT_MANUAL_ENABLED === "true") {
    if (env.SMART_PAYMENT_ENABLED !== "true") fail("SMART_PAYMENT_ENABLED");
    if (!/^[a-f0-9]{64}$/i.test(env.SMART_PAYMENT_QR_STORAGE_KEY || "")) fail("SMART_PAYMENT_QR_STORAGE_KEY");
  }
  if (appEnv === "staging" && env.SMART_TELEGRAM_ENABLED === "true") {
    const key = smartTelegramInvalidKey(env);
    if (key) fail(key);
  }
  if (env.PUSH_LAB_ENABLE_REAL_PUSH === "true") fail("PUSH_LAB_ENABLE_REAL_PUSH");
  const telegramKeys = ["TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID"];
  const pushKeys = ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"];
  if (local) {
    // Exact URI: rejects credentials, SRV, extra hosts, options, tunnels on other ports and other DB names.
    if (!/^mongodb:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):27017\/cafe_qr_local$/.test(env.MONGO_URI || "")) fail("MONGO_URI");
    for (const key of [...telegramKeys, ...pushKeys, "MONGO_DNS_SERVERS", "MONGO_EXPECTED_HOST", "MONGO_EXPECTED_DATABASE"]) {
      if (present(env[key])) fail(key);
    }
    for (const key of ["TELEGRAM_ENABLED", "WEB_PUSH_ENABLED", "PUSH_TEST_ENABLED"]) {
      if (env[key] === "true") fail(key);
    }
  } else {
    // Explicit host/database pins catch accidental substitution; they are not proof of account ownership.
    let mongo;
    try { mongo = new URL(env.MONGO_URI); } catch { fail("MONGO_URI"); }
    if (!["mongodb:", "mongodb+srv:"].includes(mongo.protocol) || loopback(mongo.hostname)) fail("MONGO_URI");
    if (!present(env.MONGO_EXPECTED_HOST) || mongo.hostname !== env.MONGO_EXPECTED_HOST) fail("MONGO_EXPECTED_HOST");
    if (!present(env.MONGO_EXPECTED_DATABASE) || mongo.pathname !== "/" + env.MONGO_EXPECTED_DATABASE) fail("MONGO_EXPECTED_DATABASE");
    if (appEnv === "staging" && !env.MONGO_EXPECTED_DATABASE.endsWith("_staging")) fail("MONGO_EXPECTED_DATABASE");
    if (env.PUSH_TEST_ENABLED === "true") fail("PUSH_TEST_ENABLED");
    for (const [flag, keys] of [["TELEGRAM_ENABLED", telegramKeys], ["WEB_PUSH_ENABLED", pushKeys]]) {
      if (!["true", "false"].includes(env[flag])) fail(flag);
      for (const key of keys) {
        if (present(env[key]) !== (env[flag] === "true")) fail(key);
      }
    }
  }
  const origins = ["CLIENT_URL", "CORS_ORIGIN"].filter(key => present(env[key])).map(key => webOrigin(env[key], key, local));
  if (!origins.length) fail("CLIENT_URL");
  require("./customerTelegram").customerTelegramConfig(env, origins.map(url => url.origin));
  return Object.freeze({ appEnv, port, host: local ? "127.0.0.1" : "0.0.0.0", mongoUri: env.MONGO_URI,
    allowedOrigins: [...new Set(origins.map(url => url.origin))], telegramEnabled: telegramAllowed(env), pushEnabled: pushAllowed(env) });
}
function initializeEnvironment({ external = process.env, directory, readFile, target = process.env } = {}) {
  const env = loadEnvironment(external, directory, readFile);
  const config = validateEnvironment(env);
  Object.assign(target, env); // Apply only after the entire configuration passes.
  return config;
}
module.exports = { loadEnvironment, validateEnvironment, initializeEnvironment };
