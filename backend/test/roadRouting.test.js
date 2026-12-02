const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createRoadRouter } = require("../src/utils/roadRouting");

const from = { lat: 42.87, lng: 74.55 };
const to = { lat: 42.88, lng: 74.58 };
const origin = "https://routing.example.invalid";
const road = () => Response.json({ code: "Ok", routes: [{
  distance: 2205, duration: 301,
  geometry: { type: "LineString", coordinates: [[74.55, 42.87], [74.58, 42.88]] },
}] });

test("OSRM uses only bounded coordinates, validates geometry and coalesces route refreshes", async () => {
  let time = 0;
  const calls = [];
  const route = createRoadRouter({ getEndpoint: () => origin, now: () => time, fetchRoute: async (...args) => {
    calls.push(args);
    return road();
  } });
  const expected = { kind: "road", distanceKm: 2.21, deliveryMinutes: 6, coordinates: [[42.87, 74.55], [42.88, 74.58]] };
  assert.deepEqual(await Promise.all([route("private-order-id", from, to), route("private-order-id", from, to)]), [expected, expected]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], origin + "/route/v1/driving/74.55000,42.87000;74.58000,42.88000?overview=simplified&geometries=geojson&steps=false");
  assert.equal(calls[0][1].redirect, "error");
  assert.ok(calls[0][1].signal instanceof AbortSignal);
  time = 29_999;
  await route("private-order-id", { ...from, lat: 42.871 }, to);
  assert.equal(calls.length, 1);
  time = 30_000;
  await route("private-order-id", from, to);
  assert.equal(calls.length, 2);
});

test("missing or public demo configuration, invalid coordinates and provider failure yield no road route", async () => {
  let calls = 0;
  let upstream;
  let result = () => { throw new Error("offline"); };
  const route = createRoadRouter({ getEndpoint: () => upstream, fetchRoute: async () => { calls++; return result(); } });
  assert.equal(await route("a", from, to), null);
  upstream = "https://router.project-osrm.org";
  assert.equal(await route("a", from, to), null);
  upstream = origin;
  assert.equal(await route("a", { ...from, lat: 100 }, to), null);
  assert.equal(calls, 0);
  assert.equal(await route("a", from, to), null);
  assert.equal(await route("a", from, to), null);
  assert.equal(calls, 1);
  result = () => Response.json({ code: "Ok", routes: [{ distance: 20, duration: 1,
    geometry: { type: "LineString", coordinates: [[74, 42], [180, 95]] },
  }] });
  assert.equal(await route("b", from, to), null);
});

test("routing rate and concurrency limits apply across assigned orders", async () => {
  let calls = 0;
  let unblock;
  const ready = new Promise(resolve => { unblock = resolve; });
  const route = createRoadRouter({ getEndpoint: () => origin, now: () => 0,
    fetchRoute: async () => { calls++; await ready; return road(); },
  });
  const initial = Array.from({ length: 4 }, (_, index) => route("initial-" + index, from, to));
  assert.equal(await route("in-flight limit", from, to), null);
  unblock();
  await Promise.all(initial);
  for (let index = 0; index < 56; index++) assert.ok(await route("order-" + index, from, to));
  assert.equal(await route("minute limit", from, to), null);
  assert.equal(calls, 60);
});
