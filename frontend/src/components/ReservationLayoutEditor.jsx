import ReservationFloorPlan from "./ReservationFloorPlan";

const defaultIds = ["vip", "panorama", "romantic", "family"];

function freePosition(tables) {
  for (let index = 0; index < 48; index++) {
    const row = Math.floor(index / 6) + 1, column = index % 6 + 1;
    if (!tables.some(table => table.position?.row === row && table.position?.column === column)) return { row, column };
  }
  return null;
}

export default function ReservationLayoutEditor({ layout, selected, highlighted, onSelect, editing, onSave, busy, t }) {
  const { tables, zones, links = [] } = layout;
  const table = tables.find(item => item.number === selected);
  const available = freePosition(tables);
  const position = table?.position || available;
  const adjacent = table?.active && table.position ? tables.filter(other => other.active &&
    other.zone === table.zone && other.position &&
    Math.abs(other.position.row - position.row) + Math.abs(other.position.column - position.column) === 1) : [];
  const nextNumber = Array.from({ length: 99 }, (_, index) => index + 1).find(number => !tables.some(item => item.number === number));
  function saveTable(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    void onSave({ action: "table", number: Number(fields.get("number")), capacity: Number(fields.get("capacity")),
      row: Number(fields.get("row")), column: Number(fields.get("column")), zone: fields.get("zone"),
      photo: fields.get("photo"), active: fields.get("active") === "on" });
  }
  return <>
    <ReservationFloorPlan admin label={t("layout")} seats={t("seats")} selected={highlighted?.length && !editing ? highlighted : selected} links={links} onSelect={onSelect} t={t}
      onMove={editing && !busy ? (number, cell) => onSave({ action: "move", number, ...cell }) : undefined} tables={tables} />
    {editing && <div className="reservation-admin-editor">
      <p>{t("dragHint")}</p>
      {(table || (available && nextNumber)) && <form key={`${selected}:${layout.revision}`} onSubmit={saveTable}>
        <fieldset disabled={busy} className="reservation-editor-fields">
          <legend>{table ? t("saveTable") : t("addTable")}</legend>
          <label className="pos-field">{t("tables")}<input type="number" name="number" min="1" max="99" required
            defaultValue={table?.number || nextNumber} readOnly={Boolean(table)} /></label>
          <label className="pos-field">{t("seats")}<input type="number" name="capacity" min="1" max="99" required defaultValue={table?.capacity || 4} /></label>
          <label className="pos-field">{t("row")}<input type="number" name="row" min="1" max="8" required defaultValue={position?.row} /></label>
          <label className="pos-field">{t("column")}<input type="number" name="column" min="1" max="6" required defaultValue={position?.column} /></label>
          <label className="pos-field">{t("zone")}<select name="zone" defaultValue={table?.zone || "family"}>
            {zones.map(zone => <option key={zone.id} value={zone.id}>{defaultIds.includes(zone.id) ? t(zone.id) : zone.name}</option>)}
          </select></label>
          <label className="pos-field">{t("photo")}<input name="photo" type="url" maxLength="300" defaultValue={table?.photo || ""} /></label>
          <label className="pos-field"><input name="active" type="checkbox" defaultChecked={table?.active ?? true} />{t("free")}</label>
          <div className="reservation-actions">
            <button className="pos-button pos-button--primary">{table ? t("saveTable") : t("addTable")}</button>
            {table?.active && <button type="button" className="pos-button pos-button--quiet" onClick={() => {
              if (window.confirm(t("archiveTable") + ` №${table.number}?`)) void onSave({ action: "archive", number: table.number });
            }}>{t("archiveTable")}</button>}
          </div>
        </fieldset>
      </form>}
      {adjacent.length > 0 && <fieldset className="reservation-editor-fields" disabled={busy}>
        <legend>{t("joinTables")}</legend>
        {adjacent.map(other => {
          const enabled = links.some(pair => pair.includes(selected) && pair.includes(other.number));
          return <label key={other.number} className="pos-field">
            <input type="checkbox" checked={enabled} onChange={() => onSave({ action: "link",
              number: selected, other: other.number, enabled: !enabled })} />№{other.number}
          </label>;
        })}
      </fieldset>}
      <form onSubmit={async event => {
        event.preventDefault();
        const form = event.currentTarget;
        const fields = new FormData(form);
        if (await onSave({ action: "zone", id: fields.get("id"), name: fields.get("name") })) form.reset();
      }}>
        <fieldset disabled={busy} className="reservation-editor-fields">
          <legend>{t("newZone")}</legend>
          <label className="pos-field">ID<input name="id" required pattern="[a-z][a-z0-9\-]{0,23}" maxLength="24" /></label>
          <label className="pos-field">{t("name")}<input name="name" required maxLength="40" /></label>
          <button className="pos-button pos-button--primary">{t("newZone")}</button>
        </fieldset>
      </form>
    </div>}
  </>;
}
