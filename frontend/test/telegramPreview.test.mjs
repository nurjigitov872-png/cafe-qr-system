import { test } from "node:test";
import assert from "node:assert/strict";
import { telegramPreviewParts } from "../src/utils/telegramPreview.mjs";
import { telegramAdminPath, telegramPreviewPath } from "../src/utils/telegramAdminLinks.mjs";

test("Telegram preview decodes text once and treats only literal bold tags as formatting", () => {
  assert.deepEqual(telegramPreviewParts("<b>Title</b>\n&lt;b&gt;Menu&lt;/b&gt; &amp; &amp;lt;"), [
    { bold: true, text: "Title" }, { bold: false, text: "\n<b>Menu</b> & &lt;" },
  ]);
  assert.deepEqual(telegramPreviewParts('<img src="x" onerror="bad()">'), [
    { bold: false, text: '<img src="x" onerror="bad()">' },
  ]);
});

test("Telegram login return and preview links are limited to same-origin admin pages", () => {
  const origin = "https://staging.example.invalid";
  assert.equal(telegramAdminPath("/admin/payments"), "/admin/payments");
  assert.equal(telegramPreviewPath(origin + "/admin/logistics", origin), "/admin/logistics");
  for (const path of ["/admin/login", "//elsewhere.invalid/admin/orders", "/admin/payments?confirm=true", "/admin/orders/123"]) {
    assert.equal(telegramAdminPath(path), undefined);
  }
  assert.equal(telegramPreviewPath("https://elsewhere.invalid/admin/orders", origin), undefined);
  assert.equal(telegramPreviewPath(origin + "/admin/payments?confirm=true", origin), undefined);
});
