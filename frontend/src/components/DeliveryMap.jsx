import React, { lazy, Suspense, useEffect, useId, useRef, useState } from "react";
import { Check, LocateFixed, Maximize, Minimize, X } from "lucide-react";
import { dashboardLabel } from "../i18n/dashboard";
import { deliveryLabel } from "../i18n/delivery";
import { liveMapLabel } from "../i18n/liveMap";
import { MapErrorBoundary } from "./LiveDeliveryMap";

const LeafletMap = lazy(() => import("./LeafletDeliveryMap"));
const radians = degrees => degrees * Math.PI / 180;

function inside(point, zone) {
  if (!point || !Number.isFinite(point.lat) || !Number.isFinite(point.lng) || Math.abs(point.lat) > 90 || Math.abs(point.lng) > 180) return false;
  const { lat, lng } = zone.center;
  const delta = Math.sin(radians(point.lat - lat) / 2) ** 2 +
    Math.cos(radians(lat)) * Math.cos(radians(point.lat)) * Math.sin(radians(point.lng - lng) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(Math.min(1, delta))) <= zone.radiusKm;
}

export default function DeliveryMap({ language, zone, point, onConfirm, onClose }) {
  const t = key => deliveryLabel(language, key);
  const m = key => liveMapLabel(language, key);
  const dialog = useRef(null);
  const mounted = useRef(false);
  const heading = useId();
  const [draft, setDraft] = useState(point);
  const [manual, setManual] = useState({ lat: point?.lat ?? "", lng: point?.lng ?? "" });
  const [tileState, setTileState] = useState("loading");
  const [full, setFull] = useState(false);
  const [finding, setFinding] = useState(false);
  const [locationError, setLocationError] = useState(null);
  const [recenter, setRecenter] = useState(null);
  useEffect(() => {
    mounted.current = true;
    const element = dialog.current;
    element.showModal();
    return () => { mounted.current = false; element.close(); };
  }, []);
  const inZone = inside(draft, zone);
  const markers = [{ key: "restaurant", point: zone.center, label: m("restaurant") },
    ...(draft ? [{ key: "destination", point: draft, label: m("destination") }] : []),
  ];

  function select(next) {
    setDraft(next);
    setManual(next);
  }

  function locate() {
    setLocationError(null);
    if (!navigator.geolocation) { setLocationError("locationError"); return; }
    setFinding(true);
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      if (!mounted.current) return;
      const next = { lat: coords.latitude, lng: coords.longitude };
      select(next);
      setRecenter(next);
      setFinding(false);
    }, reason => {
      if (!mounted.current) return;
      setFinding(false);
      setLocationError(reason.code === 1 ? "denied" : "locationError");
    }, { timeout: 10000, maximumAge: 10000 });
  }

  function editCoordinate(key, value) {
    const next = { ...manual, [key]: value };
    setManual(next);
    const converted = { lat: Number(next.lat), lng: Number(next.lng) };
    setDraft(next.lat !== "" && next.lng !== "" && Number.isFinite(converted.lat) && Number.isFinite(converted.lng) &&
      Math.abs(converted.lat) <= 90 && Math.abs(converted.lng) <= 180 ? converted : null);
  }

  const skeleton = <div className="delivery-map-skeleton" role="status">{m("loading")}</div>;
  const fallback = <div className="delivery-address-fallback">
    <p role="status">{m("mapUnavailable")}</p>
    <div className="delivery-address-grid">
      {[["lat", "latitude", 90], ["lng", "longitude", 180]].map(([key, label, limit]) =>
        <label key={key} className="cafe-option">{t(label)}<input type="number" step="any" min={-limit} max={limit}
          value={manual[key]} onChange={event => editCoordinate(key, event.target.value)} /></label>
      )}
    </div>
  </div>;
  return <dialog ref={dialog} className={"delivery-address-dialog" + (full ? " delivery-address-dialog--full" : "")}
    aria-labelledby={heading} onCancel={event => { event.preventDefault(); onClose(); }}>
    <header className="delivery-address-actions">
      <h2 id={heading}>{m("addressPicker")}</h2>
      <div className="delivery-address-actions">
        <button type="button" className="cafe-icon-button" aria-label={m(full ? "compact" : "fullscreen")} onClick={() => setFull(value => !value)}>
          {full ? <Minimize size={19} /> : <Maximize size={19} />}
        </button>
        <button type="button" className="cafe-icon-button" aria-label={dashboardLabel(language, "close")} onClick={onClose}><X size={21} /></button>
      </div>
    </header>
    <p>{m("pointHint")}</p>
    <MapErrorBoundary fallback={<div />} onFail={() => setTileState("error")}>
      <Suspense fallback={skeleton}>
        <div className="delivery-map-canvas">
          <LeafletMap markers={markers} zone={zone} onPoint={select} recenter={recenter} onTileState={setTileState}
            zoomIn={m("zoomIn")} zoomOut={m("zoomOut")} />
          {tileState === "loading" && <div className="delivery-map-loading-label">{m("loading")}</div>}
        </div>
      </Suspense>
    </MapErrorBoundary>
    {tileState === "error" && fallback}
    <p className="delivery-zone-legend">{m("zone")} · {zone.radiusKm} km</p>
    <div className="delivery-address-actions delivery-address-confirm">
      <button type="button" className="cafe-button cafe-button-outline" disabled={finding} onClick={locate}>
        <LocateFixed size={17} />{t("location")}
      </button>
      <button type="button" className="cafe-button cafe-button-primary" disabled={!inZone} onClick={() => onConfirm(draft)}>
        <Check size={17} />{m("confirmAddress")}
      </button>
    </div>
    {locationError && <p className="cafe-alert" role="alert">{locationError === "denied" ? m("denied") : t(locationError)}</p>}
    {draft && !inZone && <p className="cafe-alert" role="alert">{t("outside")}</p>}
    {draft && <p className="delivery-address-coordinates">{draft.lat.toFixed(5)}, {draft.lng.toFixed(5)}</p>}
    <a href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noopener noreferrer">{m("report")}</a>
  </dialog>;
}
