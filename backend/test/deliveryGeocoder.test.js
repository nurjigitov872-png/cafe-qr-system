const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createDeliveryGeocoder } = require("../src/utils/deliveryGeocoder");

test("reverse geocoding sends only location and supported locale to a configured provider", async () => {
  const urls = [];
  const provider = createDeliveryGeocoder({
    getOrigin: () => "https://geocoder.example.invalid",
    fetchAddress: async (url, options) => {
      urls.push(new URL(url));
      assert.equal(options.redirect, "error");
      assert.ok(options.signal instanceof AbortSignal);
      return Response.json({ address: { road: " Example street ", house_number: "42", personal: "ignore" } });
    },
  });
  const point = { lat: 42.8746, lng: 74.5698, name: "private customer name" };
  assert.equal(provider.enabled(), true);
  const results = await Promise.all([provider.reverse(point, "ru"), provider.reverse(point, "ru")]);
  assert.deepEqual(results, [{ address: "Example street", house: "42" }, { address: "Example street", house: "42" }]);
  assert.equal(urls.length, 1);
  assert.equal(urls[0].pathname, "/reverse");
  assert.equal(urls[0].searchParams.get("lat"), "42.87460");
  assert.equal(urls[0].searchParams.get("accept-language"), "ru");
  assert.ok(!urls[0].toString().includes("private"));
});

test("disabled, public, invalid, and unavailable geocoders return no invented address", async () => {
  let origin;
  let calls = 0;
  const provider = createDeliveryGeocoder({
    getOrigin: () => origin, fetchAddress: async () => { calls++; throw new Error("offline"); },
  });
  const point = { lat: 42.8746, lng: 74.5698 };
  assert.equal(provider.enabled(), false);
  assert.equal(await provider.reverse(point), null);
  origin = "https://nominatim.openstreetmap.org";
  assert.equal(provider.enabled(), false);
  assert.equal(await provider.reverse(point), null);
  origin = "https://geocoder.example.invalid";
  assert.equal(await provider.reverse({ lat: 100, lng: 0 }), null);
  assert.equal(calls, 0);
  assert.equal(await provider.reverse(point), null);
  assert.equal(await provider.reverse(point), null);
  assert.equal(calls, 1);
});
