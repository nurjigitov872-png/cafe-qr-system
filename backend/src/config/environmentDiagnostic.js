const rejectedKeys = new WeakMap();
const prefix = "Backend configuration rejected";

function fail(key) {
  // Keys come from validator literals and internal lists, never environment values.
  const error = new Error(prefix + ": " + key);
  rejectedKeys.set(error, key);
  throw error;
}

function diagnostic(error) {
  const key = rejectedKeys.get(error);
  return key ? prefix + ": " + key : prefix + ". Details withheld.";
}

module.exports = { fail, diagnostic };
