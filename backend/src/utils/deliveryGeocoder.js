function configuredOrigin(value) {
  try {
    const url = new URL(value);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.hostname.replace(/\.$/, "") === "nominatim.openstreetmap.org" ||
        (url.protocol !== "https:" && !(local && url.protocol === "http:")) ||
        url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;
    return url.origin;
  } catch { return null; }
}

function suggestion(value, limit) {
  return typeof value === "string" ? value.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, limit) : "";
}

function createDeliveryGeocoder({
  getOrigin = () => process.env.DELIVERY_GEOCODER_ORIGIN,
  fetchAddress = (...args) => fetch(...args),
  now = Date.now,
} = {}) {
  const cache = new Map();
  const pending = new Map();
  const requests = [];
  async function reverse(point, language) {
    const origin = configuredOrigin(getOrigin());
    if (!origin || !Number.isFinite(point?.lat) || Math.abs(point.lat) > 90 ||
        !Number.isFinite(point?.lng) || Math.abs(point.lng) > 180) return null;
    const lang = ["ky", "ru", "en", "tr"].includes(language) ? language : "ky";
    const params = new URLSearchParams({
      format: "jsonv2", lat: point.lat.toFixed(5), lon: point.lng.toFixed(5),
      zoom: "18", addressdetails: "1", "accept-language": lang,
    });
    const key = origin + "/reverse?" + params;
    const time = now();
    const saved = cache.get(key);
    if (saved && saved.until > time) return saved.address;
    if (pending.has(key)) return pending.get(key);
    while (requests.length && requests[0] <= time - 60000) requests.shift();
    if (requests.length >= 30 || pending.size >= 3) return null;
    requests.push(time);
    const task = (async () => {
      try {
        const response = await fetchAddress(key, {
          signal: AbortSignal.timeout(2500), redirect: "error", headers: { "User-Agent": "SmartCafe-Delivery/1.0" },
        });
        if (!response.ok) { await response.body?.cancel(); return null; }
        // Bound provider response bytes before parsing untrusted JSON.
        const reader = response.body.getReader();
        const chunks = [];
        let size = 0;
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > 32768) return null;
            chunks.push(Buffer.from(value));
          }
        } finally { await reader.cancel().catch(() => {}); }
        const { address } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        const street = suggestion(address?.road ?? address?.pedestrian ?? address?.residential, 180);
        const house = suggestion(address?.house_number, 35);
        return street || house ? { address: street, house } : null;
      } catch { return null; }
    })().then(address => {
      cache.delete(key);
      if (cache.size >= 128) cache.delete(cache.keys().next().value);
      cache.set(key, { address, until: now() + (address ? 10 * 60000 : 30000) });
      return address;
    }).finally(() => pending.delete(key));
    pending.set(key, task);
    return task;
  }
  return { enabled: () => Boolean(configuredOrigin(getOrigin())), reverse };
}

module.exports = { createDeliveryGeocoder };
