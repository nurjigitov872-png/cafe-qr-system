const { createPrivateKey, sign, verify } = require("node:crypto");

const betaOrigin = "https://beta.api.acquiring.averspay.kg";
const paymentPath = "/v1/payment";
const webhookPath = "/api/payments/finik/webhook";
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const betaPublicKey = `-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAwlrlKz/8gLWd1ARWGA/8
o3a3Qy8G+hPifyqiPosiTY6nCHovANMIJXk6DH4qAqqZeLu8pLGxudkPbv8dSyG7
F9PZEAryMPzjoB/9P/F6g0W46K/FHDtwTM3YIVvstbEbL19m8yddv/xCT9JPPJTb
LsSTVZq5zCqvKzpupwlGS3Q3oPyLAYe+ZUn4Bx2J1WQrBu3b08fNaR3E8pAkCK27
JqFnP0eFfa817VCtyVKcFHb5ij/D0eUP519Qr/pgn+gsoG63W4pPHN/pKwQUUiAy
uLSHqL5S2yu1dffyMcMVi9E/Q2HCTcez5OvOllgOtkNYHSv9pnrMRuws3u87+hNT
ZwIDAQAB
-----END PUBLIC KEY-----`;

function betaCredentials(values, appEnv) {
  if (appEnv !== "staging" || values.FINIK_API_URL !== betaOrigin ||
      values.FINIK_CREATE_API_MODE !== "web_sdk" ||
      values.FINIK_PLATFORM_MANAGED_MERCHANTS !== "false" ||
      values.FINIK_WEBHOOK_SIGNATURE_HEADER !== "signature") return null;
  const { FINIK_ACCOUNT_ID: accountId, FINIK_API_KEY: apiKey, FINIK_PRIVATE_PEM: privateKey } = values;
  if (!/^[A-Za-z0-9-]{1,128}$/.test(accountId ?? "") ||
      !/^[\x21-\x7E]{1,512}$/.test(apiKey ?? "") || typeof privateKey !== "string") return null;
  try {
    const key = createPrivateKey(privateKey);
    if (key.asymmetricKeyType !== "rsa" || key.asymmetricKeyDetails.modulusLength < 2048) return null;
    return { accountId, apiKey, privateKey };
  } catch {
    return null;
  }
}

function signingData(path, host, headers, body) {
  const signedHeaders = Object.keys(headers).sort().map(name => name + ":" + headers[name]);
  const sortedBody = Object.fromEntries(Object.entries(body).sort(([left], [right]) => left.localeCompare(right)));
  return Buffer.from(["post", path, ["host:" + host, ...signedHeaders].join("&"), JSON.stringify(sortedBody)].join("\n"));
}

async function createFinikPayment(credentials, attempt, urls, fetcher = fetch, now = Date.now()) {
  if (!credentials || !uuid.test(attempt.id) || !Number.isSafeInteger(attempt.amount) ||
      attempt.amount <= 0 || attempt.currency !== "KGS" || !Number.isSafeInteger(attempt.expiresAt) ||
      attempt.expiresAt <= now) throw new Error("Invalid Finik payment");
  const webhook = new URL(urls.webhook);
  const redirect = new URL(urls.redirect);
  if (webhook.protocol !== "https:" || webhook.pathname !== webhookPath || webhook.search ||
      webhook.hash || webhook.username || webhook.password || redirect.protocol !== "https:" ||
      redirect.username || redirect.password) throw new Error("Invalid Finik payment URLs");

  const body = {
    Amount: attempt.amount / 100,
    Currency: "KGS",
    CardType: "FINIK_QR",
    PaymentId: attempt.id,
    RedirectUrl: redirect.href,
    Data: { accountId: credentials.accountId, name_en: "SMART CAFÉ", webhookUrl: webhook.href, endDate: attempt.expiresAt },
  };
  const headers = { "x-api-key": credentials.apiKey, "x-api-timestamp": String(now) };
  const signature = sign("RSA-SHA256", signingData(paymentPath, new URL(betaOrigin).host, headers, body),
    credentials.privateKey).toString("base64");
  const response = await fetcher(betaOrigin + paymentPath, {
    method: "POST", redirect: "manual", signal: AbortSignal.timeout(10_000),
    headers: { ...headers, signature, "content-type": "application/json" }, body: JSON.stringify(body),
  });
  const location = response.headers.get("location");
  if (response.status !== 302 || !location) throw new Error("Finik did not return a payment link");
  const paymentUrl = new URL(location);
  if (paymentUrl.origin !== "https://beta.qr.finik.kg" || paymentUrl.username || paymentUrl.password) {
    throw new Error("Invalid Finik Beta payment link");
  }
  return paymentUrl.href;
}

async function verifyFinikWebhook(headers, rawBody, publicHost, now = Date.now(), publicKey = betaPublicKey) {
  const timestamp = headers["x-api-timestamp"];
  const signature = headers.signature;
  if (!Buffer.isBuffer(rawBody) || headers.host !== publicHost || typeof timestamp !== "string" ||
      !/^\d{13}$/.test(timestamp) || Math.abs(now - Number(timestamp)) > 300_000 ||
      typeof signature !== "string" || !/^[A-Za-z0-9+/]{1,1000}={0,2}$/.test(signature)) return null;
  const signedHeaders = {};
  for (const [name, value] of Object.entries(headers)) {
    if (!name.startsWith("x-api-")) continue;
    if (typeof value !== "string" || value.includes(",")) return null;
    signedHeaders[name] = value;
  }
  try {
    const body = JSON.parse(rawBody.toString("utf8"));
    if (!body || typeof body !== "object" || Array.isArray(body)) return null;
    if (!verify("RSA-SHA256", signingData(webhookPath, publicHost, signedHeaders, body),
      publicKey, Buffer.from(signature, "base64"))) return null;
    const { amount, currency, status, transactionId } = body;
    const paymentId = body.fields?.paymentId;
    if (typeof paymentId !== "string" || !uuid.test(paymentId) || typeof transactionId !== "string" ||
        !/^[A-Za-z0-9_.:-]{1,128}$/.test(transactionId) || typeof status !== "string" ||
        !["success", "succeeded"].includes(status.toLowerCase()) ||
        (currency !== undefined && currency !== "KGS") || typeof amount !== "number" ||
        !/^\d+(?:\.\d{1,2})?$/.test(String(amount))) return null;
    const [som, fraction = ""] = String(amount).split(".");
    const minor = Number(som) * 100 + Number(fraction.padEnd(2, "0"));
    if (!Number.isSafeInteger(minor) || minor <= 0) return null;
    const accountId = body.data?.accountId;
    if (accountId !== undefined && (typeof accountId !== "string" || !/^[A-Za-z0-9-]{1,128}$/.test(accountId))) return null;
    return { paymentId, transactionId, amount: minor, currency: "KGS", ...(accountId && { accountId }) };
  } catch {
    return null;
  }
}

module.exports = { betaCredentials, createFinikPayment, verifyFinikWebhook };
