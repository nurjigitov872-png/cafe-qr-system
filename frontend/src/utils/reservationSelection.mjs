export const numbersFor = record => record.tableNumbers?.length ? record.tableNumbers : [record.tableNumber];

export const tableList = numbers => numbers.map(number => "№" + number).join(", ");

export const toggleTable = (numbers, number) => numbers.includes(number)
  ? numbers.filter(value => value !== number) : [...numbers, number];

export function selectionFor(tables, numbers, links, guests) {
  const selected = tables.filter(table => numbers.includes(table.number) && table.available !== false);
  const capacity = selected.reduce((sum, table) => sum + table.capacity, 0);
  const zone = selected[0]?.zone;
  const reachable = new Set(selected.length ? [selected[0].number] : []);
  const selectedNumbers = new Set(selected.map(table => table.number));
  for (const number of reachable) {
    for (const [a, b] of links) {
      if (a === number && selectedNumbers.has(b)) reachable.add(b);
      if (b === number && selectedNumbers.has(a)) reachable.add(a);
    }
  }
  const connected = numbers.length === selected.length && reachable.size === selected.length;
  return { capacity, zone, connected, valid: connected && capacity >= guests && numbers.length > 0 };
}
