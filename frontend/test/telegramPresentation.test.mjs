import assert from "node:assert/strict";
import { test } from "node:test";
import { hasTelegramPresentation, rememberTelegramPresentation } from "../src/services/telegramPresentation.mjs";

function browser(url, app) {
  const values = new Map();
  return {
    location: new URL(url, "https://staging.invalid"),
    Telegram: { WebApp: app },
    sessionStorage: { setItem: (key, value) => values.set(key, value), getItem: key => values.get(key) },
  };
}

test("Telegram layout recognizes Desktop and mobile launch hints without interpreting them as identity", () => {
  assert.equal(hasTelegramPresentation(browser("/telegram?tgWebAppPlatform=tdesktop&tgWebAppVersion=8.0")), true);
  assert.equal(hasTelegramPresentation(browser("/telegram#/route?tgWebAppData=opaque&tgWebAppPlatform=android")), true);
  assert.equal(hasTelegramPresentation(browser("/telegram", { platform: "ios", initData: "" })), true);
  assert.equal(hasTelegramPresentation(browser("/telegram", { platform: "unknown", initData: "" })), false);
  assert.equal(hasTelegramPresentation(browser("/telegram?tgWebAppPlatform=ios")), false);
  assert.equal(hasTelegramPresentation(browser("/telegram")), false);
});

test("Telegram presentation survives a reload in the same webview without storing launch data", () => {
  const context = browser("/telegram#tgWebAppData=opaque");
  rememberTelegramPresentation(context);
  context.location = new URL("https://staging.invalid/delivery/");
  assert.equal(hasTelegramPresentation(context), true);
  assert.equal(hasTelegramPresentation(browser("/delivery/")), false);
});
