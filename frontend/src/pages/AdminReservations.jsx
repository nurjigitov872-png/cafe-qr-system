import { useEffect, useRef, useState } from "react";
import AdminLayout from "../components/AdminLayout";
import ReservationLayoutEditor from "../components/ReservationLayoutEditor";
import ReservationTicketCheck from "../components/ReservationTicketCheck";
import { reservationErrorKey, reservationLabel } from "../i18n/reservations";
import useCustomerPreferences from "../i18n/useCustomerPreferences";
import { bookingDay, bookingTime, reservationRequest } from "../services/reservations";
import useAdminAuth from "./useAdminAuth";
import { numbersFor, selectionFor, tableList, toggleTable } from "../utils/reservationSelection.mjs";
import "./reservations.css";

const dayMs = 86400_000;
const actions = {
  pending: [["confirmed", "confirm"], ["cancelled", "cancel"]],
  confirmed: [["arrived", "arrived"], ["no_show", "no_show"], ["cancelled", "cancel"]],
  arrived: [["completed", "completed"]],
};

export default function AdminReservations() {
  useAdminAuth();
  const { language } = useCustomerPreferences();
  const t = key => reservationLabel(language, key);
  const [day, setDay] = useState(bookingDay);
  const [range, setRange] = useState("day");
  const [focusDay, setFocusDay] = useState("");
  const [calendar, setCalendar] = useState(null);
  const [table, setTable] = useState(null);
  const [editing, setEditing] = useState(false);
  const [highlighted, setHighlighted] = useState(null);
  const [movement, setMovement] = useState(null);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  useEffect(() => {
    if (!day) return;
    const controller = new AbortController();
    let pending = false;
    async function load() {
      if (pending || locked.current) return;
      pending = true;
      try {
        const value = await reservationRequest("/admin/calendar?" + new URLSearchParams({ day, range }),
          { admin: true, signal: controller.signal });
        if (!controller.signal.aborted && !locked.current) setCalendar(value);
      } catch { if (!controller.signal.aborted) setError("error"); }
      finally { pending = false; }
    }
    void load();
    const timer = setInterval(load, 8000);
    const resume = () => { if (document.visibilityState === "visible") void load(); };
    document.addEventListener("visibilitychange", resume);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [day, range, revision]);

  const refresh = () => setRevision(value => value + 1);
  async function mutate(path, method, body, reportError = setError) {
    if (locked.current) return null;
    locked.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try { return await reservationRequest(path, { admin: true, method, body }); }
    catch (reason) { reportError(reservationErrorKey(reason)); return null; }
    finally { locked.current = false; setBusy(false); refresh(); }
  }
  const update = async (id, status, reportError) => {
    const record = await mutate("/admin/" + id, "PATCH", { status }, reportError);
    if (record && !reportError) setNotice(status === "arrived" ? "checkInSuccess" :
      status === "completed" ? "completionSuccess" : "reservationSaved");
    return record;
  };
  const layoutUpdate = body => mutate("/admin/layout", "PUT", { ...body, revision: calendar.revision });

  const days = new Map();
  const rows = calendar?.reservations ?? [];
  for (const reservation of rows) {
    if (table !== null && !numbersFor(reservation).includes(table)) continue;
    const key = bookingDay(new Date(reservation.startsAt));
    if (!days.has(key)) days.set(key, []);
    days.get(key).push(reservation);
  }
  const start = +new Date(calendar?.startsAt);
  const end = +new Date(calendar?.endsAt);
  const cells = range === "day" || !Number.isFinite(start) ? [] :
    Array.from({ length: (end - start) / dayMs }, (_, index) => bookingDay(new Date(start + index * dayMs)));
  const weekday = new Intl.DateTimeFormat(language, { weekday: "short", timeZone: "Asia/Bishkek" });
  const leading = cells.length ? (new Date(start + 6 * 3600_000).getUTCDay() + 6) % 7 : 0;
  const visible = [...days].filter(([date]) => !focusDay || date === focusDay);
  const resetCalendar = () => { setCalendar(null); setError(""); setFocusDay(""); setMovement(null); setHighlighted(null); };

  return <AdminLayout title={t("calendar")} actions={<button className="pos-button pos-button--quiet" onClick={() => {
    setError(""); refresh();
  }}>{t("refresh")}</button>}>
    <div className="smart-dashboard reservation-admin">
      {error && <p role="alert" className="pos-alert">{t(error)}</p>}
      {notice && <p role="status">{t(notice)}</p>}
      <section className="pos-panel">
        <div className="reservation-actions">
          <label className="pos-field">{t("day")} (UTC+6)<input type="date" value={day} onChange={event => {
            setDay(event.target.value); resetCalendar();
          }} /></label>
          {[["day", "daily"], ["week", "weekly"], ["month", "monthly"]].map(([value, key]) =>
            <button type="button" className="pos-button pos-button--quiet" aria-pressed={range === value} key={value}
              onClick={() => { if (range !== value) { setRange(value); resetCalendar(); } }}>{t(key)}</button>)}
        </div>
        {!calendar && !error && day && <p role="status">{t("loading")}</p>}
        {cells.length > 0 && <div className="reservation-calendar-grid">
          {Array.from({ length: 7 }, (_, index) => <span key={index} aria-hidden="true">{weekday.format(new Date(Date.UTC(2024, 0, 1 + index)))}</span>)}
          {Array.from({ length: leading }, (_, index) => <span key={"blank-" + index} aria-hidden="true" />)}
          {cells.map(date => <button type="button" key={date}
          aria-pressed={focusDay === date} className="pos-button pos-button--quiet" onClick={() => setFocusDay(value => value === date ? "" : date)}>
          <span>{date.slice(5)}</span><strong>{days.get(date)?.length || 0}</strong>
        </button>)}</div>}
        {calendar && <div className="reservation-admin-metrics">
          <div><strong>{calendar.statistics.activeTables - calendar.statistics.busyTables}</strong><span>{t("free")}</span></div>
          <div><strong>{calendar.statistics.busyTables}</strong><span>{t("booked")}</span></div>
          {calendar.statistics.peak.length > 0 && <div><span>{t("peakHours")}</span><strong>
            {calendar.statistics.peak.map(([hour, count]) => String(hour).padStart(2, "0") + ":00 (" + count + ")").join(" · ")}
          </strong></div>}
        </div>}
      </section>
      {calendar && <>
        <section className="pos-panel">
          <div className="reservation-actions"><h2>{t("layout")}</h2>
            <button className="pos-button pos-button--quiet" aria-pressed={editing} onClick={() => setEditing(value => !value)}>{t("editLayout")}</button>
            {table !== null && <button className="pos-button pos-button--quiet" onClick={() => setTable(null)}>{t("addTable")}</button>}
          </div>
          <ReservationLayoutEditor layout={calendar} selected={table}
            highlighted={movement?.numbers ?? (rows.find(row => row.id === highlighted)?.tableNumbers || [])}
            onSelect={number => { setHighlighted(null); setTable(value => value === number ? null : number); }}
            editing={editing} busy={busy} onSave={layoutUpdate} t={t} />
        </section>
        <section className="pos-panel">
          <h2>{t("timeline")}{table !== null && ` · №${table}`}</h2>
          {!visible.length && <p>{t("empty")}</p>}
          {visible.map(([date, reservations]) => <div className="reservation-timeline" key={date}>
            {range !== "day" && <h3>{date}</h3>}
            {reservations.map(reservation => <article className="reservation-timeline-row" key={reservation.id}>
              <div><strong>{bookingTime(reservation.startsAt, language)}–{bookingTime(reservation.endsAt, language)} · {tableList(numbersFor(reservation))}</strong>
                <small>{reservation.guestCount} {t("guests")} · {t(reservation.status)}</small>
                {numbersFor(reservation).length > 1 && <small>{t("groupBooking")} · {t("capacity")}: {reservation.capacity}</small>}
                {reservation.status === "pending" && <small>{t("expires")} · {bookingTime(reservation.holdUntil, language)}</small>}
                {reservation.contact && <small>{reservation.contact.name} · {reservation.contact.phone}</small>}
                {(reservation.occasion || reservation.contact?.note) && <small>{[reservation.occasion && t(reservation.occasion), reservation.contact?.note].filter(Boolean).join(" · ")}</small>}
                {reservation.preorder?.length > 0 && <small>{reservation.preorder.map(item => `${item.qty} × ${item.name}`).join(", ")}</small>}
              </div>
              <div className="reservation-actions">
                {numbersFor(reservation).length > 1 && <button type="button" className="pos-button pos-button--quiet"
                  aria-pressed={highlighted === reservation.id} onClick={() => {
                    setEditing(false); setTable(null); setHighlighted(value => value === reservation.id ? null : reservation.id);
                  }}>{t("mapGroup")}</button>}
                {["pending", "confirmed"].includes(reservation.status) && +new Date(reservation.startsAt) > Date.now() &&
                  <button type="button" className="pos-button pos-button--quiet" disabled={busy} onClick={() => {
                    setEditing(false);
                    setMovement(value => value?.id === reservation.id ? null : { id: reservation.id, numbers: numbersFor(reservation) });
                  }}>{t("moveGroup")}</button>}
                {actions[reservation.status]?.filter(([status]) => {
                  if (status === "arrived") return (reservation.checkInOpensAt ? +new Date(reservation.checkInOpensAt) :
                    +new Date(reservation.startsAt) - 30 * 60_000) <= Date.now() && +new Date(reservation.endsAt) > Date.now();
                  if (status === "no_show") return +new Date(reservation.startsAt) <= Date.now();
                  if (status === "cancelled") return +new Date(reservation.startsAt) > Date.now();
                  return true;
                }).map(([status, label]) => <button className="pos-button pos-button--quiet" disabled={busy} key={status}
                  onClick={() => update(reservation.id, status)}>{t(label)}</button>)}
              </div>
              {movement?.id === reservation.id && <form className="reservation-move" onSubmit={async event => {
                event.preventDefault();
                const result = await mutate("/admin/" + reservation.id + "/tables", "PATCH", { tableNumbers: movement.numbers });
                if (result) { setMovement(null); setTable(null); setHighlighted(result.id); setNotice("reservationSaved"); }
              }}>
                <fieldset disabled={busy} className="reservation-editor-fields">
                  <legend>{t("moveGroup")}</legend>
                  {calendar.tables.filter(item => item.active).map(item => <label key={item.number}>
                    <input type="checkbox" checked={movement.numbers.includes(item.number)} onChange={() =>
                      setMovement(value => ({ ...value, numbers: toggleTable(value.numbers, item.number) }))} />
                    №{item.number} · {item.capacity}
                  </label>)}
                  <button className="pos-button pos-button--primary"
                    disabled={!selectionFor(calendar.tables.filter(item => item.active), movement.numbers,
                      calendar.links ?? [], reservation.guestCount).valid}>{t("moveGroup")}</button>
                </fieldset>
              </form>}
            </article>)}
          </div>)}
        </section>
        <section className="pos-panel">
          <h2>{t("waitingList")}</h2>
          {calendar.waiting.length === 0 && <p>{t("empty")}</p>}
          {calendar.waiting.map(wait => <article className="reservation-timeline-row" key={wait.id}><div>
            <strong>{bookingDay(new Date(wait.startsAt))} · {bookingTime(wait.startsAt, language)} · {wait.guestCount} {t("guests")}</strong>
            <small>{t(wait.status)}{wait.matchedTable && ` · ${tableList(wait.matchedTables?.length ? wait.matchedTables : [wait.matchedTable])}`}</small>
            {wait.contact && <small>{wait.contact.name} · {wait.contact.phone}</small>}
          </div></article>)}
        </section>
        <ReservationTicketCheck busy={busy} onUpdate={update} t={t} language={language} />
      </>}
    </div>
  </AdminLayout>;
}
