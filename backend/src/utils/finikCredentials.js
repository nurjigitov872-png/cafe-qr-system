const { createCipheriv, createDecipheriv, randomBytes } = require("node:crypto");
const { betaCredentials } = require("./finikWebSdk");

const context = Buffer.from("smart-cafe:finik:beta:v1");

function masterKey(value) {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/i.test(value)) {
    throw new Error("Invalid Finik encryption key");
  }
  return Buffer.from(value, "hex");
}

function encryptCredentials(values, env = process.env) {
  const credentials = betaCredentials(values, env.APP_ENV);
  if (!credentials) throw new Error("Invalid Finik Beta configuration");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", masterKey(env.FINIK_CREDENTIALS_MASTER_KEY), iv);
  cipher.setAAD(context);
  const data = Buffer.concat([cipher.update(JSON.stringify(credentials), "utf8"), cipher.final()]);
  return {
    version: 1, iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), data: data.toString("base64"),
  };
}

function decryptCredentials(record, env = process.env) {
  if (env.APP_ENV !== "staging" || record?.version !== 1) throw new Error("Finik Beta credentials unavailable");
  const decipher = createDecipheriv("aes-256-gcm", masterKey(env.FINIK_CREDENTIALS_MASTER_KEY),
    Buffer.from(record.iv, "base64"), { authTagLength: 16 });
  decipher.setAAD(context);
  decipher.setAuthTag(Buffer.from(record.tag, "base64"));
  return JSON.parse(Buffer.concat([decipher.update(Buffer.from(record.data, "base64")), decipher.final()]).toString("utf8"));
}

module.exports = { encryptCredentials, decryptCredentials };
