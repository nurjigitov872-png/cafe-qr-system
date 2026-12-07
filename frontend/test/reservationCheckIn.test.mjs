import { test } from "node:test";
import assert from "node:assert/strict";
import { reservationErrorKey, reservationLabel } from "../src/i18n/reservations.js";

test("check-in error codes keep their meaning instead of becoming generic conflicts", () => {
  assert.equal(reservationErrorKey({ status: 409, code: "check_in_too_early" }), "check_in_too_early");
  assert.equal(reservationErrorKey({ status: 409, code: "check_in_closed" }), "check_in_closed");
  assert.equal(reservationErrorKey({ status: 409, code: "conflict" }), "conflict");
  assert.equal(reservationErrorKey({ status: 503 }), "error");
});

test("check-in loading, success and timing feedback are available in all four languages", () => {
  for (const language of ["ky", "ru", "en", "tr"]) {
    for (const key of ["check_in_too_early", "check_in_closed", "checkInOpens", "arriving", "completing",
      "checkInSuccess", "completionSuccess", "reservationSaved"]) {
      assert.notEqual(reservationLabel(language, key), key);
    }
  }
});
