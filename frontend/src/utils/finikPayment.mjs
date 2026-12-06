export function betaPaymentUrl(value) {
  if (typeof value !== "string") return null;
  try {
    const link = new URL(value);
    return link.origin === "https://beta.qr.finik.kg" && !link.username && !link.password ? link.href : null;
  } catch { return null; }
}
