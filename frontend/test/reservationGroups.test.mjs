import { test } from "node:test";
import assert from "node:assert/strict";
import { numbersFor, selectionFor, toggleTable } from "../src/utils/reservationSelection.mjs";
import { reservationLabel } from "../src/i18n/reservations.js";

const tables = [
  { number: 1, capacity: 4, zone: "family", available: true },
  { number: 2, capacity: 6, zone: "family", available: true },
  { number: 3, capacity: 8, zone: "vip", available: true },
];
const links = [[1, 2]];

test("customer can adapt a recommendation only to connected available tables with enough seats", () => {
  assert.deepEqual(selectionFor(tables, [1, 2], links, 10), {
    capacity: 10, zone: "family", connected: true, valid: true,
  });
  assert.equal(selectionFor(tables, toggleTable([1, 2], 1), links, 10).valid, false);
  assert.equal(selectionFor(tables, [2, 3], links, 10).valid, false);
  assert.equal(selectionFor(tables, [1, 4], links, 4).valid, false);
  assert.deepEqual(numbersFor({ tableNumber: 1 }), [1]);
});

test("group booking actions and availability feedback are translated in all supported locales", () => {
  for (const language of ["ky", "ru", "en", "tr"]) {
    for (const key of ["groupBooking", "capacity", "connectTables", "noGroup", "otherTimes", "mapGroup", "moveGroup", "joinTables"]) {
      assert.notEqual(reservationLabel(language, key), key);
    }
  }
});
