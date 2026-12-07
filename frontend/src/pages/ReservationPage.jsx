import { useEffect, useRef, useState } from "react";
import QRCode from "react-qr-code";
import { CafeFrame } from "../components/CustomerUI";
import ReservationFloorPlan from "../components/ReservationFloorPlan";
import useCustomerPreferences from "../i18n/useCustomerPreferences";
import { localizedField } from "../i18n/customer";
import { reservationLabel } from "../i18n/reservations";
import { fetchProducts } from "../services/api";
import { telegramLaunch } from "../services/customerTelegram";
import { bookingDay, bookingTime, reservationRequest } from "../services/reservations";
import { numbersFor, selectionFor, tableList, toggleTable } from "../utils/reservationSelection.mjs";
import "./reservations.css";

const inactive = ["expired", "cancelled", "completed", "no_show"];
const zoneIds = ["vip", "panorama", "romantic", "family"];

export default function ReservationPage() {
  const { language } = useCustomerPreferences();
  const t = key => reservationLabel(language, key);
  const [day, setDay] = useState(bookingDay);
  const [guests, setGuests] = useState("2");
  const [time, setTime] = useState("");
  const [selectedNumbers, setSelectedNumbers] = useState([]);
  const [availability, setAvailability] = useState(null);
  const [receipt, setReceipt] = useState(() => {
    try { return JSON.parse(sessionStorage.getItem("cafe_reservation") || "null"); }
    catch { return null; }
  });
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const lock = useRef(false);
  const requestVersion = useRef(0);
  const [menu, setMenu] = useState(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuError, setMenuError] = useState(false);
  const [preorder, setPreorder] = useState([]);
  const reservation = receipt?.reservation;
  const wait = receipt?.wait;
  const entry = reservation || wait;
  const token = receipt?.token;
  const recovered = useRef(false);

  useEffect(() => {
    if (receipt || recovered.current || !telegramLaunch()) return;
    const controller = new AbortController();
    reservationRequest("/telegram/current", { telegram: true, signal: controller.signal })
      .then(current => {
        if (!controller.signal.aborted) {
          recovered.current = true;
          if (current) setReceipt(previous => previous || current);
        }
      }).catch(() => {});
    return () => controller.abort();
  }, [receipt]);

  useEffect(() => {
    if (!day || !guests || entry) return;
    const controller = new AbortController();
    if (!Number.isInteger(Number(guests)) || Number(guests) < 1 || Number(guests) > 30) return;
    const params = new URLSearchParams({ day, guests, ...(time && { time }) });
    let pending = false;
    async function load() {
      if (pending) return;
      pending = true;
      try {
        const data = await reservationRequest("/availability?" + params, { signal: controller.signal });
        if (!controller.signal.aborted) {
          setAvailability(data);
          setError(previous => previous === "error" ? "" : previous);
        }
      } catch (reason) {
        if (controller.signal.aborted) return;
        setError(reason.status === 400 ? "invalid" : "error");
        if (time && reason.status === 400) { setTime(""); setSelectedNumbers([]); }
      } finally { pending = false; }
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
  }, [day, guests, time, entry, revision]);

  useEffect(() => {
    try {
      if (receipt) sessionStorage.setItem("cafe_reservation", JSON.stringify(receipt));
      else sessionStorage.removeItem("cafe_reservation");
    } catch { /* Keep the receipt on screen when storage is unavailable. */ }
  }, [receipt]);

  const entryId = entry?.id;
  const tab = wait ? "wait" : "reservation";
  useEffect(() => {
    if (!entryId || !token) return;
    const controller = new AbortController();
    const prefix = tab === "wait" ? "/waiting-list/" : "/";
    let pending = false;
    async function load() {
      if (lock.current || pending) return;
      pending = true;
      const version = requestVersion.current;
      try {
        const current = await reservationRequest(prefix + entryId, { token, signal: controller.signal });
        if (!controller.signal.aborted && !lock.current && version === requestVersion.current) {
          setReceipt(previous => previous?.[tab]?.id === entryId ? { token, [tab]: current } : previous);
        }
      } catch (reason) {
        if (!controller.signal.aborted && version === requestVersion.current && [403, 404].includes(reason.status)) {
          setReceipt(previous => previous?.[tab]?.id === entryId ? null : previous);
          setError("error");
        }
      } finally { pending = false; }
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
  }, [entryId, token, tab]);

  useEffect(() => {
    if (!menuOpen || menu) return;
    let active = true;
    setMenuError(false);
    fetchProducts().then(rows => {
      if (active) setMenu(rows.filter(item => item.available !== false && item.hidden !== true));
    }).catch(() => { if (active) setMenuError(true); });
    return () => { active = false; };
  }, [menuOpen, menu]);

  const refresh = async cancel => {
    if (lock.current || !entry) return;
    if (cancel && !window.confirm(t("cancelPrompt"))) return;
    requestVersion.current++;
    lock.current = true;
    setSaving(true);
    setError("");
    try {
      const path = (wait ? "/waiting-list/" : "/") + entry.id + (cancel ? "/cancel" : "");
      const value = await reservationRequest(path, { token, method: cancel ? "PATCH" : "GET" });
      setReceipt({ token, [tab]: value });
    } catch (reason) {
      setError(reason.status === 409 ? "conflict" : "error");
    } finally { setSaving(false); lock.current = false; }
  };

  const submit = async event => {
    event.preventDefault();
    const joining = event.nativeEvent.submitter?.value === "wait";
    if (lock.current || !time || (!joining && !selection.valid)) return;
    const fields = new FormData(event.currentTarget);
    lock.current = true;
    setSaving(true);
    setError("");
    try {
      setReceipt(await reservationRequest(joining ? "/waiting-list" : "", { method: "POST", telegram: telegramLaunch(), body: {
        day, time, ...(!joining && { tableNumbers: selectedNumbers }), guestCount: Number(guests), name: fields.get("name"), phone: fields.get("phone"),
        ...(!joining && { occasion: fields.get("occasion"), note: fields.get("note"), preorder }),
      } }));
    } catch (reason) {
      setError(reason.status === 409 ? "conflict" : reason.status === 400 ? "invalid" : "error");
      if (reason.status === 409) { setSelectedNumbers([]); setAvailability(null); setRevision(value => value + 1); }
    } finally { setSaving(false); lock.current = false; }
  };

  function change(setter, value, resetTime = false) {
    setter(value); setAvailability(null); setSelectedNumbers([]); setError("");
    if (resetTime) setTime("");
  }

  function startAgain() {
    setReceipt(null); setTime(""); setSelectedNumbers([]); setAvailability(null); setError(""); setPreorder([]);
  }

  function takeOffer() {
    setDay(bookingDay(new Date(wait.startsAt)));
    setTime(bookingTime(wait.startsAt, "en-GB"));
    setGuests(String(wait.guestCount));
    setSelectedNumbers(wait.matchedTables?.length ? wait.matchedTables : [wait.matchedTable]);
    setAvailability(null);
    setReceipt(null);
    setError("");
  }

  const tables = availability?.tables || [];
  const links = availability?.links ?? [];
  const selection = selectionFor(tables, selectedNumbers, links, Number(guests));
  const recommendation = availability?.recommendation;
  const toggle = number => setSelectedNumbers(value => toggleTable(value, number));
  const zoneName = id => zoneIds.includes(id) ? t(id) : availability?.zones?.find(zone => zone.id === id)?.name;
  return <CafeFrame><div className="reservation-premium">
    {error && <p role="alert" className="cafe-alert">{t(error)}</p>}
    {entry ? <section className="reservation-success reservation-panel">
      <p className="reservation-eyebrow">SMART CAFÉ</p>
      <h1>{reservation ? t("requestReceived") : t("waitingList")}</h1>
      <p className="reservation-status" role="status">{t(entry.status)}{reservation && ` · ${tableList(numbersFor(reservation))}`}</p>
      <p>{bookingDay(new Date(entry.startsAt))} · {bookingTime(entry.startsAt, language)}–{bookingTime(entry.endsAt, language)} · {entry.guestCount} {t("guests")}</p>
      {reservation?.capacity && <p>
        {numbersFor(reservation).length > 1 && <strong>{t("groupBooking")} · </strong>}
        {t("capacity")} · {reservation.capacity} · {zoneName(reservation.zone) || reservation.zone}
      </p>}
      {reservation?.status === "pending" && <p>{t("expires")} · {bookingTime(reservation.holdUntil, language)} (UTC+6)</p>}
      {reservation?.ticket && !inactive.includes(reservation.status) && <div className="reservation-ticket">
        <QRCode value={reservation.ticket} size={172} title={t("bookingTicket")} />
      </div>}
      {reservation?.ticket && <p>{t("showTicket")}</p>}
      {reservation?.status === "confirmed" && +new Date(reservation.checkInOpensAt) > Date.now() &&
        <p>{t("check_in_too_early")} {t("checkInOpens")} · {bookingTime(reservation.checkInOpensAt, language)} (UTC+6)</p>}
      {reservation?.preorder?.length > 0 && <p>{reservation.preorder.map(item => `${item.qty} × ${item.name}`).join(", ")}</p>}
      <div className="reservation-actions">
        {inactive.includes(entry.status) && <button className="cafe-button cafe-button-primary" onClick={startAgain}>{t("title")}</button>}
        {wait?.status === "available" && <button className="cafe-button cafe-button-primary" onClick={takeOffer}>{t("offer")}</button>}
        <button className="cafe-button cafe-button-outline" disabled={saving} onClick={() => refresh(false)}>{t("refresh")}</button>
        {["pending", "confirmed", "waiting", "available"].includes(entry.status) &&
          <button className="cafe-button cafe-button-outline" disabled={saving} onClick={() => refresh(true)}>{t("cancel")}</button>}
      </div>
    </section> : <>
      <header className="reservation-hero">
        <div><p className="reservation-eyebrow">SMART CAFÉ</p><h1>{t("title")}</h1><p>{t("layoutIntro")}</p></div>
      </header>
      <form className="reservation-form" onSubmit={submit}>
        <fieldset className="reservation-panel reservation-selection" disabled={saving}>
          <h2>{t("chooseTable")}</h2>
          <div className="reservation-time-fields">
            <label className="cafe-option">{t("day")}<input type="date" required min={bookingDay()} value={day} onChange={event => change(setDay, event.target.value, true)} /></label>
            <label className="cafe-option">{t("guests")}<input type="number" required min="1" max="30" value={guests} onChange={event => change(setGuests, event.target.value, true)} /></label>
            <label className="cafe-option">{t("time")} (UTC+6)<select required value={time} onChange={event => change(setTime, event.target.value)}>
              <option value="">{availability?.times.length === 0 ? t("noTimes") : t("choose")}</option>
              {[...new Set([...(availability?.times ?? []), ...(time ? [time] : [])])].map(option => <option key={option}>{option}</option>)}
            </select></label>
          </div>
          {!availability && !error && Number(guests) >= 1 && Number(guests) <= 30 && Number.isInteger(Number(guests)) &&
            <p role="status">{t("loading")}</p>}
          {time && availability?.tables && !recommendation && <p role="status">{t("noGroup")}</p>}
          {availability?.alternatives?.length > 0 && <div className="reservation-actions" aria-label={t("otherTimes")}>
            {availability.alternatives.map(option => <button type="button" key={option.time}
              className="cafe-button cafe-button-outline" onClick={() => change(setTime, option.time)}>
              {option.time} · {zoneName(option.zone) || option.zone}
            </button>)}
          </div>}
          {tables.length > 0 && <>
            <div className="reservation-legend">{["free", "booked", "selected", "closed"].map(state => <span className={"is-" + state} key={state}>{t(state)}</span>)}</div>
            <ReservationFloorPlan tables={tables} label={t("layout")} seats={t("seats")} selected={selectedNumbers} links={links} onSelect={toggle} t={t} />
            {recommendation && <div className="reservation-actions reservation-recommended">
              <button type="button" className="cafe-button cafe-button-outline"
                onClick={() => setSelectedNumbers(recommendation.tableNumbers)}>
                {t("recommendation")} · {tableList(recommendation.tableNumbers)}
              </button>
              {availability.zoneOptions?.map(option => <button type="button" key={option.zone}
                className="cafe-button cafe-button-outline" onClick={() => setSelectedNumbers(option.tableNumbers)}>
                {zoneName(option.zone) || option.zone} · {tableList(option.tableNumbers)}
              </button>)}
            </div>}
            {selectedNumbers.length > 0 && <div className="reservation-group-summary" role="status">
              <strong>{tableList(selectedNumbers)}</strong>
              <span>{t("capacity")} · {selection.capacity} / {guests} {t("guests")} · {zoneName(selection.zone) || selection.zone}</span>
              {!selection.connected && <span>{t("connectTables")}</span>}
            </div>}
            <div className="reservation-table-list">{tables.map(item => <button type="button" key={item.number}
              disabled={!item.available} aria-pressed={selectedNumbers.includes(item.number) && item.available} onClick={() => toggle(item.number)}>
              <span className={`reservation-table-photo zone-${item.zone}`}>
                {item.photo && <img loading="lazy" referrerPolicy="no-referrer" src={item.photo} alt="" onError={event => { event.currentTarget.hidden = true; }} />}
              </span>
              <span><strong>№{item.number}</strong> · {zoneName(item.zone) || t("tables")}</span>
              <small>{item.capacity} {t("seats")} · {t(selectedNumbers.includes(item.number) && item.available ? "selected" : item.state)}</small>
            </button>)}</div>
          </>}
        </fieldset>
        <fieldset className="reservation-panel reservation-contact" disabled={saving}>
          <h2>{t("reservationDetails")}</h2>
          <label className="cafe-option">{t("name")}<input name="name" autoComplete="name" required maxLength="80" /></label>
          <label className="cafe-option">{t("phone")}<input name="phone" type="tel" autoComplete="tel" required maxLength="24" /></label>
          <label className="cafe-option">{t("occasion")}<select name="occasion"><option value="">{t("optional")}</option>
            {["birthday", "romantic", "business"].map(option => <option value={option} key={option}>{t(option)}</option>)}
          </select></label>
          <label className="cafe-option">{t("note")}<input name="note" maxLength="300" /></label>
          <details onToggle={event => setMenuOpen(event.currentTarget.open)}>
            <summary>{t("menuRequest")}</summary>
            {menuError && <p role="alert">{t("error")}</p>}
            <label className="cafe-option">{t("menuItem")}<select value="" disabled={!menu || preorder.length >= 12} onChange={event => {
              const productId = event.target.value;
              if (productId) setPreorder(items => [...items, { productId, qty: 1 }]);
            }}><option value="">{t("optional")}</option>
              {menu?.filter(item => !preorder.some(pick => pick.productId === item._id)).map(item =>
                <option key={item._id} value={item._id}>{localizedField(item, "name", language)}</option>)}
            </select></label>
            {preorder.map(item => <div className="reservation-food" key={item.productId}>
              <span>{localizedField(menu.find(product => product._id === item.productId), "name", language)}</span>
              <input type="number" aria-label={t("quantity")} min="1" max="12" value={item.qty} onChange={event => {
                const qty = Math.max(1, Math.min(12, Number(event.target.value)));
                setPreorder(picks => picks.map(pick => pick.productId === item.productId ? { ...pick, qty } : pick));
              }} />
              <button type="button" className="cafe-button cafe-button-outline" onClick={() =>
                setPreorder(picks => picks.filter(pick => pick.productId !== item.productId))}>{t("remove")}</button>
            </div>)}
          </details>
          <div className="reservation-actions">
            <button className="cafe-button cafe-button-primary" disabled={!selection.valid} value="book">{saving ? t("loading") : t("submit")}</button>
            {time && availability?.tables && !recommendation &&
              <button className="cafe-button cafe-button-outline" value="wait">{t("waitJoin")}</button>}
          </div>
        </fieldset>
      </form>
    </>}
  </div></CafeFrame>;
}
