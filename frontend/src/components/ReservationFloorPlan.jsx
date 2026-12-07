import { useRef, useState } from "react";

const cell = 104;
const inset = 15;
const stateOf = (table, selected) => selected.includes(table.number) && table.available !== false
  ? "selected" : table.state || (table.active === false ? "closed" : table.available === false ? "booked" : "free");

export default function ReservationFloorPlan({ tables, selected, links = [], onSelect, onMove, label, seats, t = key => key, admin = false }) {
  const selectedNumbers = Array.isArray(selected) ? selected : [selected];
  const svg = useRef(null);
  const pointer = useRef(null);
  const [preview, setPreview] = useState(null);
  const columns = Math.max(4, onMove ? 6 : 0, ...tables.map(table => table.position?.column ?? 1));
  const rows = Math.max(3, onMove ? Math.min(8, Math.max(3, ...tables.map(table => table.position?.row ?? 1)) + 1) : 0,
    ...tables.map(table => table.position?.row ?? 1));
  const width = columns * cell + inset * 2;
  const height = rows * cell + inset * 2 + 20;

  function coordinates(event) {
    const transform = svg.current.getScreenCTM();
    if (!transform) return null;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(transform.inverse());
    return {
      row: Math.min(rows, Math.max(1, Math.floor((point.y - inset) / cell) + 1)),
      column: Math.min(columns, Math.max(1, Math.floor((point.x - inset) / cell) + 1)),
    };
  }

  return <div className="reservation-map-scroll">
    <svg ref={svg} className={"reservation-map" + (onMove ? " reservation-map-edit" : "")}
      viewBox={`0 0 ${width} ${height}`} role="group" aria-label={label}
      onPointerMove={event => {
        if (!pointer.current || Math.hypot(event.clientX - pointer.current.x, event.clientY - pointer.current.y) < 6) return;
        const position = coordinates(event);
        if (position) {
          pointer.current.moved = true;
          setPreview({ number: pointer.current.number, ...position });
        }
      }}
      onPointerCancel={() => { pointer.current = null; setPreview(null); }}
      onPointerUp={event => {
        const drag = pointer.current;
        pointer.current = null;
        setPreview(null);
        if (!drag) return;
        const position = coordinates(event);
        if (drag.moved && position) {
          if (position.row !== drag.row || position.column !== drag.column) onMove(drag.number, position);
        } else onSelect?.(drag.number);
      }}>
      <rect x="2" y="2" width={width - 4} height={height - 4} rx="20" className="reservation-room" />
      {Array.from({ length: rows * columns }, (_, index) => <rect key={index}
        x={inset + index % columns * cell + 4} y={inset + Math.floor(index / columns) * cell + 4}
        width={cell - 8} height={cell - 8} rx="12" className="reservation-map-cell" />)}
      <path d={`M ${width / 2 - 23} ${height - 9} h 46`} className="reservation-map-entry" />
      {links.map(([first, second]) => {
        if (!selectedNumbers.includes(first) || !selectedNumbers.includes(second)) return null;
        const a = tables.find(table => table.number === first)?.position;
        const b = tables.find(table => table.number === second)?.position;
        if (!a || !b) return null;
        const center = index => inset + (index - 0.5) * cell;
        return <line key={first + ":" + second} x1={center(a.column)} y1={center(a.row)}
          x2={center(b.column)} y2={center(b.row)} className="reservation-group-link" />;
      })}
      {tables.map((table, index) => {
        const position = preview?.number === table.number ? preview : table.position || {
          row: Math.floor(index / columns) + 1, column: index % columns + 1,
        };
        const state = stateOf(table, selectedNumbers);
        const disabled = !onSelect || (!admin && table.available === false);
        const selectable = !disabled || Boolean(onMove);
        return <g key={table.number} transform={`translate(${inset + (position.column - 1) * cell},${inset + (position.row - 1) * cell})`}
          className={`reservation-map-table is-${state}`} role={selectable ? "button" : "img"}
          tabIndex={selectable ? 0 : undefined} aria-disabled={disabled && !onMove || undefined}
          aria-pressed={selectable ? selectedNumbers.includes(table.number) : undefined}
          aria-label={`№${table.number}, ${seats}: ${table.capacity}, ${t(state)}`}
          onClick={!onMove && !disabled ? () => onSelect(table.number) : undefined}
          onPointerDown={onMove ? event => {
            if (event.button !== 0) return;
            pointer.current = { number: table.number, ...position, x: event.clientX, y: event.clientY };
            svg.current.setPointerCapture(event.pointerId);
          } : undefined}
          onKeyDown={!selectable ? undefined : event => {
            if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelect?.(table.number); }
            const direction = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[event.key];
            if (!onMove || !direction) return;
            event.preventDefault();
            const row = position.row + direction[0], column = position.column + direction[1];
            if (row >= 1 && row <= 8 && column >= 1 && column <= 6) onMove(table.number, { row, column });
          }}>
          <rect x="4" y="4" width="96" height="96" fill="transparent" />
          <rect x="31" y="13" width="42" height="13" rx="6" className="reservation-chair" />
          <rect x="31" y="78" width="42" height="13" rx="6" className="reservation-chair" />
          {table.capacity > 2 && <><rect x="10" y="38" width="14" height="28" rx="6" className="reservation-chair" />
            <rect x="80" y="38" width="14" height="28" rx="6" className="reservation-chair" /></>}
          <rect x="23" y="25" width="58" height="54" rx={table.capacity <= 2 ? 24 : 14} className="reservation-table-top" />
          <text x="52" y="50" className="reservation-table-number" textAnchor="middle">{table.number}</text>
          <text x="52" y="67" className="reservation-table-capacity" textAnchor="middle">{table.capacity}</text>
        </g>;
      })}
    </svg>
  </div>;
}
