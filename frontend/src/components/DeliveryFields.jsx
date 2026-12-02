import React, { useEffect, useState } from "react";
import { MapPin } from "lucide-react";
import useCustomerPreferences from "../i18n/useCustomerPreferences";
import { reservationLabel } from "../i18n/reservations";
import { deliveryLabel } from "../i18n/delivery";
import { liveMapLabel } from "../i18n/liveMap";
import { deliveryRequest } from "../services/delivery";
import DeliveryMap from "./DeliveryMap";
import "./deliveryAddress.css";

export default function DeliveryFields({ value, onChange, zone, quote, quoteError, subtotal }) {
  const { language, money } = useCustomerPreferences();
  const [open, setOpen] = useState(false);
  const [lookup, setLookup] = useState(null);
  const [suggestion, setSuggestion] = useState(null);
  const t = key => deliveryLabel(language, key);
  const m = key => liveMapLabel(language, key);
  const update = (key, next) => onChange(current => ({ ...current, [key]: next }));
  const point = value.point;
  const geocoding = zone?.reverseGeocoding;
  useEffect(() => {
    if (!geocoding || !point) return;
    const controller = new AbortController();
    setLookup("addressLookup");
    deliveryRequest("/reverse-geocode", { method: "POST", body: { point, language }, signal: controller.signal })
      .then(suggestion => {
        if (controller.signal.aborted) return;
        setSuggestion(suggestion ? { point, ...suggestion } : null);
        setLookup(suggestion ? null : "addressLookupUnavailable");
      })
      .catch(() => { if (!controller.signal.aborted) setLookup("addressLookupUnavailable"); });
    return () => controller.abort();
  }, [geocoding, point, language]);

  return <section className="delivery-address">
    <div className="delivery-address-title"><MapPin size={20} /><h2>{m("addressPicker")}</h2></div>
    <button type="button" className="cafe-button cafe-button-outline" disabled={!zone} onClick={() => setOpen(true)}>
      <MapPin size={17} />{m(point ? "adjustPoint" : "choosePoint")}
    </button>
    {point && <p className="delivery-address-coordinates">{point.lat.toFixed(5)}, {point.lng.toFixed(5)}</p>}
    {!zone && !quoteError && <p role="status">{m("loading")}</p>}
    {lookup && <p role="status">{m(lookup)}</p>}
    {suggestion?.point === point && <div className="delivery-address-suggestion">
      <p>{[suggestion.address, suggestion.house].filter(Boolean).join(", ")}</p>
      <button type="button" className="cafe-button cafe-button-outline" onClick={() => {
        onChange(current => current.point === point ? {
          ...current, address: suggestion.address || current.address, house: suggestion.house || current.house,
        } : current);
        setSuggestion(null);
      }}>{m("useAddress")}</button>
    </div>}
    <div className="delivery-address-grid">
      {[["name", 80], ["phone", 24], ["address", 180], ["house", 35], ["apartment", 35], ["entrance", 35], ["floor", 35]].map(([key, max], index) =>
        <label key={key} className={"cafe-option pickup-contact-field" + (key === "address" ? " delivery-address-street" : "")}>
          {index < 2 ? reservationLabel(language, key) : t(key)}
          <input type={key === "phone" ? "tel" : "text"} maxLength={max} required={index < 4}
            value={value[key]} onChange={event => update(key, event.target.value)} />
        </label>)}
    </div>
    <label className="cafe-option pickup-contact-field">{t("comment")}
      <textarea rows={2} maxLength={300} value={value.comment} onChange={event => update("comment", event.target.value)} />
    </label>
    {zone?.demo && <strong>DEMO</strong>}
    {quoteError && <p className="cafe-alert" role="alert">{t(quoteError === "outside_zone" ? "outside" : "error")}</p>}
    {point && !quote && !quoteError && <p className="delivery-quote-loading" role="status">{m("quoteLoading")}</p>}
    <dl className="delivery-address-totals" aria-live="polite">
      <dt>{t("subtotal")}</dt><dd>{money(subtotal)}</dd>
      <dt>{t("fee")}</dt><dd>{quote ? money(quote.deliveryFee) : "—"}</dd>
      {quote && <><dt>{t("minutes")}</dt><dd>{quote.deliveryMinutes}</dd></>}
    </dl>
    {open && zone && <DeliveryMap language={language} zone={zone} point={point} onClose={() => setOpen(false)}
      onConfirm={selected => { update("point", selected); setOpen(false); }} />}
  </section>;
}
