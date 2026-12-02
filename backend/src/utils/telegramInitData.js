const { createHmac, timingSafeEqual } = require("node:crypto");

function telegramUser(raw, token, now = Date.now()) {
  if (typeof raw !== "string" || !raw || raw.length > 8192) return null;
  const fields = new URLSearchParams(raw);
  if (new Set(fields.keys()).size !== Array.from(fields).length) return null;
  const hash = fields.get("hash");
  if (!/^[a-f0-9]{64}$/.test(hash || "")) return null;
  fields.delete("hash");
  fields.sort();
  const data = Array.from(fields, ([key, value]) => key + "=" + value).join("\n");
  const key = createHmac("sha256", "WebAppData").update(token).digest();
  const expected = createHmac("sha256", key).update(data).digest();
  if (!timingSafeEqual(Buffer.from(hash, "hex"), expected)) return null;
  const age = Math.floor(now / 1000) - Number(fields.get("auth_date"));
  if (!/^\d+$/.test(fields.get("auth_date") || "") || age < -30 || age > 900) return null;
  try {
    const { id } = JSON.parse(fields.get("user"));
    return Number.isSafeInteger(id) && id > 0 ? String(id) : null;
  } catch {
    return null;
  }
}

module.exports = { telegramUser };
