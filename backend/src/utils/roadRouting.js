const cacheMs = 30_000;
const maxEntries = 256;
const maxRequestsPerMinute = 60;
const maxConcurrent = 4;
const maxResponseBytes = 256 * 1024;

function validPoint({ lat, lng } = {}) {
  return Number.isFinite(lat) && Math.abs(lat) <= 90 && Number.isFinite(lng) && Math.abs(lng) <= 180;
}

function endpoint(value) {
  try {
    const url = new URL(value);
    const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
    if ((url.protocol !== "https:" && !(loopback && url.protocol === "http:")) ||
        url.username || url.password || url.search || url.hash || url.pathname !== "/" ||
        ["router.project-osrm.org", "routing.openstreetmap.de"].includes(url.hostname)) return null;
    return url.origin;
  } catch { return null; }
}

async function readJson(response) {
  const reader = response.body.getReader();
  const chunks = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxResponseBytes) throw new Error("Route response too large");
      chunks.push(Buffer.from(value));
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } finally { await reader.cancel().catch(() => {}); }
}

function createRoadRouter({ getEndpoint = () => process.env.DELIVERY_OSRM_ORIGIN, fetchRoute = (...args) => fetch(...args), now = Date.now } = {}) {
  const cache = new Map();
  const pending = new Map();
  const requests = [];
  const coordinate = point => point.lng.toFixed(5) + "," + point.lat.toFixed(5);

  async function request(origin, start, destination) {
    const options = "?overview=simplified&geometries=geojson&steps=false";
    const response = await fetchRoute(origin + "/route/v1/driving/" + start + ";" + destination + options, {
      signal: AbortSignal.timeout(2500), redirect: "error",
    });
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    const data = await readJson(response);
    const route = data.routes?.[0];
    const coords = route?.geometry?.coordinates;
    if (data.code !== "Ok" || !Number.isFinite(route?.distance) || route.distance < 0 ||
        !Number.isFinite(route.duration) || route.duration < 0 || route.geometry?.type !== "LineString" ||
        !Array.isArray(coords) || coords.length < 2 || coords.length > 4000 ||
        !coords.every(pair => Array.isArray(pair) && pair.length === 2 && validPoint({ lng: pair[0], lat: pair[1] }))) return null;
    return {
      kind: "road", distanceKm: Math.round(route.distance / 10) / 100,
      deliveryMinutes: Math.max(1, Math.ceil(route.duration / 60)),
      coordinates: coords.map(([lng, lat]) => [lat, lng]),
    };
  }

  return async function route(orderId, from, to) {
    const origin = endpoint(getEndpoint());
    if (!origin || !from || !to || !validPoint(from) || !validPoint(to)) return null;
    const destination = coordinate(to);
    const key = [origin, orderId, destination].join("|");
    const time = now();
    const existing = cache.get(key);
    if (existing && existing.expires > time) return existing.value;
    if (pending.has(key)) return pending.get(key);
    while (requests.length && requests[0] <= time - 60_000) requests.shift();
    if (requests.length >= maxRequestsPerMinute || pending.size >= maxConcurrent) return null;
    requests.push(time);
    const task = request(origin, coordinate(from), destination).catch(() => null).then(value => {
      cache.delete(key);
      if (cache.size >= maxEntries) cache.delete(cache.keys().next().value);
      cache.set(key, { value, expires: now() + cacheMs });
      return value;
    }).finally(() => pending.delete(key));
    pending.set(key, task);
    return task;
  };
}

module.exports = { createRoadRouter };
