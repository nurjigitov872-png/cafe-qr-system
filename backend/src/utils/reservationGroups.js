const { BookingError } = require("./bookingTime");

const maxGuests = 30;
const pairKey = (first, second) => [first, second].sort((a, b) => a - b).join(":");
const nearby = (a, b) => a.zone === b.zone && a.position && b.position &&
  Math.abs(a.position.row - b.position.row) + Math.abs(a.position.column - b.position.column) === 1;

function tableLinks(tables, blockedPairs = []) {
  const blocked = new Set(blockedPairs);
  return tables.flatMap((table, index) => tables.slice(index + 1).flatMap(other =>
    table.active && other.active && nearby(table, other) && !blocked.has(pairKey(table.number, other.number))
      ? [[table.number, other.number]] : []));
}

function neighborsFor(links) {
  const neighbors = new Map();
  for (const [a, b] of links) {
    if (!neighbors.has(a)) neighbors.set(a, []);
    if (!neighbors.has(b)) neighbors.set(b, []);
    neighbors.get(a).push(b);
    neighbors.get(b).push(a);
  }
  return neighbors;
}

function validGroup(tables, links, guests) {
  if (!tables.length || tables.reduce((sum, table) => sum + table.capacity, 0) < guests) return false;
  const numbers = new Set(tables.map(table => table.number));
  const neighbors = neighborsFor(links);
  const seen = new Set([tables[0].number]);
  for (const number of seen) {
    for (const next of neighbors.get(number) ?? []) if (numbers.has(next)) seen.add(next);
  }
  return seen.size === tables.length;
}

function compareNumbers(a, b) {
  if (a.length !== b.length) return a.length - b.length;
  for (let index = 0; index < a.length; index++) {
    if (a[index] !== b[index]) return a[index] - b[index];
  }
  return 0;
}

function recommendGroup(tables, links, guests) {
  if (tables.reduce((sum, table) => sum + table.capacity, 0) < guests) return undefined;
  const exactSingle = tables.filter(table => table.capacity === guests).sort((a, b) => a.number - b.number)[0];
  if (exactSingle) return { tableNumbers: [exactSingle.number], capacity: guests, zone: exactSingle.zone };
  const byNumber = new Map(tables.map(table => [table.number, table]));
  const neighbors = neighborsFor(links);
  const ordered = [...tables].sort((a, b) =>
    (a.position?.row ?? 9) - (b.position?.row ?? 9) ||
    (a.position?.column ?? 7) - (b.position?.column ?? 7) || a.number - b.number);
  const order = new Map(ordered.map((table, index) => [table.number, index]));
  const lastNeighbor = new Map(ordered.map(({ number }) => [number,
    Math.max(-1, ...(neighbors.get(number) ?? []).map(next => order.get(next) ?? -1))]));
  let best;
  // Each state keeps only selected cells that can still touch an unprocessed cell.
  // Equivalent frontier partitions with the same capacity have identical future options.
  let states = [{ frontier: [], numbers: [], capacity: 0 }];
  for (const [index, table] of ordered.entries()) {
    const nextStates = new Map();
    const adjacent = new Set(neighbors.get(table.number) ?? []);
    const keep = (frontier, numbers, capacity) => {
      if (best && capacity > best.capacity) return;
      const components = new Set(frontier.map(([, label]) => label));
      if (components.size === 1 && capacity >= guests) {
        if (!best || capacity < best.capacity || (capacity === best.capacity && compareNumbers(numbers, best.tableNumbers) < 0)) {
          best = { tableNumbers: numbers, capacity, zone: byNumber.get(numbers[0]).zone };
        }
        return;
      }
      if (best && capacity >= best.capacity) return;
      const active = frontier.filter(([number]) => lastNeighbor.get(number) > index);
      const ids = new Map();
      const canonical = active.map(([number, label]) => {
        if (!ids.has(label)) ids.set(label, ids.size);
        return [number, ids.get(label)];
      });
      if (ids.size !== components.size) return;
      const key = capacity + "|" + canonical.map(pair => pair.join(":")).join(",");
      const previous = nextStates.get(key);
      if (!previous || compareNumbers(numbers, previous.numbers) < 0) {
        nextStates.set(key, { frontier: canonical, numbers, capacity });
      }
    };
    for (const state of states) {
      keep(state.frontier, state.numbers, state.capacity);
      const merged = new Set(state.frontier.filter(([number]) => adjacent.has(number)).map(([, label]) => label));
      const label = state.frontier.length;
      const frontier = state.frontier.map(([number, group]) => [number, merged.has(group) ? label : group]);
      frontier.push([table.number, label]);
      keep(frontier, [...state.numbers, table.number].sort((a, b) => a - b), state.capacity + table.capacity);
    }
    states = nextStates.values();
  }
  return best;
}

function requestedTables(body) {
  const numbers = body.tableNumbers === undefined ? [body.tableNumber] : body.tableNumbers;
  if (!Array.isArray(numbers) || !numbers.length || numbers.length > maxGuests ||
      numbers.some(number => !Number.isInteger(number) || number < 1 || number > 99) ||
      new Set(numbers).size !== numbers.length ||
      (body.tableNumbers !== undefined && body.tableNumber !== undefined && body.tableNumber !== numbers[0])) {
    throw new BookingError(400, "invalid");
  }
  return [...numbers].sort((a, b) => a - b);
}

const numbersFor = reservation => reservation.tableNumbers?.length ? reservation.tableNumbers : [reservation.tableNumber];
const idsFor = reservation => reservation.tableIds?.length ? reservation.tableIds : [reservation.tableId];

module.exports = { maxGuests, pairKey, nearby, tableLinks, validGroup, recommendGroup, requestedTables, numbersFor, idsFor };
