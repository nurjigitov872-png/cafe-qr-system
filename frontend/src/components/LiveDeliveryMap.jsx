import React, { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { LocateFixed, Maximize, Navigation } from "lucide-react";
import { DashboardDialog } from "./DashboardControls";
import { dashboardLabel } from "../i18n/dashboard";
import { deliveryLabel } from "../i18n/delivery";
import { liveMapLabel } from "../i18n/liveMap";
import { deliveryRequest } from "../services/delivery";
import { bookingDay, bookingTime } from "../services/reservations";
import useDeliveryData from "../pages/useDeliveryData";
import { isGpsFresh } from "../utils/gpsFreshness.mjs";
import "./liveDeliveryMap.css";

const LeafletMap = lazy(() => import("./LeafletDeliveryMap"));
const validPoint = point => Number.isFinite(point?.lat) && Math.abs(point.lat) <= 90 && Number.isFinite(point?.lng) && Math.abs(point.lng) <= 180;

export class MapErrorBoundary extends React.Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { this.props.onFail?.(); }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

function Coordinates({ markers }) {
  return <dl className="delivery-map-coordinates">{markers.map(({ key, label, point }) =>
    <React.Fragment key={key}><dt>{label}</dt><dd>{point.lat.toFixed(5)}, {point.lng.toFixed(5)}</dd></React.Fragment>
  )}</dl>;
}

export default function LiveDeliveryMap({ path, credentials, language, center, allowFullscreen = false, navigation = false }) {
  const m = key => liveMapLabel(language, key);
  const t = key => deliveryLabel(language, key);
  const d = key => dashboardLabel(language, key);
  const { token, admin } = credentials ?? {};
  const loader = useCallback(async () => {
    const snapshot = await deliveryRequest(path, { token, admin });
    return { ...snapshot, receivedAt: performance.now() };
  }, [path, token, admin]);
  const { data, error, load } = useDeliveryData(loader, Boolean(path && (token || admin)), 10000);
  const [now, setNow] = useState(() => performance.now());
  const [tileState, setTileState] = useState("loading");
  const [revision, setRevision] = useState(0);
  const [mapCrashed, setMapCrashed] = useState(false);
  const [focus, setFocus] = useState(0);
  const [follow, setFollow] = useState(true);
  const [full, setFull] = useState(false);
  const tracking = data?.tracking;
  useEffect(() => {
    if (!tracking) return;
    setNow(performance.now());
    const timer = setInterval(() => setNow(performance.now()), 1000);
    return () => clearInterval(timer);
  }, [tracking?.updatedAt, data?.receivedAt]);
  useEffect(() => {
    if (!path) return;
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      setNow(performance.now());
      void load();
    };
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, [path, load]);
  const stale = tracking && !isGpsFresh(tracking.updatedAt, data.observedAt, data.receivedAt, now);
  const route = !stale && !error && data?.route?.kind === "road" ? data.route : null;
  const markers = [
    { key: "restaurant", point: data?.center ?? center },
    { key: "destination", point: data?.destination },
    { key: "courier", point: tracking },
  ].filter(marker => validPoint(marker.point)).map(marker => ({ ...marker, label: m(marker.key) }));
  const estimate = route ?? tracking;
  const status = !tracking ? "gpsMissing" : stale ? "gpsStale" : "gpsLive";
  const loading = <div className="delivery-map-skeleton" role="status">{m("loading")}</div>;
  const mapFallback = <div className="delivery-map-fallback" role="status"><p>{m("tileError")}</p><Coordinates markers={markers} /></div>;
  const map = markers.length > 0 && <>
    <div className="delivery-map-canvas">
      <MapErrorBoundary key={revision} fallback={mapFallback} onFail={() => setMapCrashed(true)}>
        <Suspense fallback={loading}>
          <LeafletMap markers={markers} route={route} tracking={tracking} follow={follow}
            focus={focus} onPan={() => setFollow(false)} onTileState={setTileState} zoomIn={m("zoomIn")} zoomOut={m("zoomOut")} />
        </Suspense>
      </MapErrorBoundary>
      {!mapCrashed && tileState === "loading" && <div className="delivery-map-loading-label">{m("loading")}</div>}
    </div>
    {!mapCrashed && tileState === "error" && <div className="delivery-map-fallback">
      <p role="status">{m("tileError")}</p><Coordinates markers={markers} />
      <button type="button" onClick={() => { setTileState("loading"); setRevision(value => value + 1); }}>{d("refresh")}</button>
    </div>}
  </>;
  const destination = data?.destination;
  const navigationUrl = navigation && validPoint(destination) && "https://www.google.com/maps/dir/?" + new URLSearchParams({
    api: "1", destination: destination.lat + "," + destination.lng, travelmode: "driving", dir_action: "navigate",
  });
  return <section className="delivery-live-map" aria-label={m("title")}>
    <div className="delivery-map-toolbar">
      <span className="delivery-map-status" data-status={status}>{m(status)}</span>
      {data?.demo && <span className="delivery-map-status">DEMO</span>}
      {tracking && <button type="button" onClick={() => { setFollow(true); setFocus(value => value + 1); }}>
        <LocateFixed size={16} aria-hidden="true" />{m("focus")}
      </button>}
      {allowFullscreen && markers.length > 0 && <button type="button" onClick={() => setFull(true)}>
        <Maximize size={16} aria-hidden="true" />{m("fullscreen")}
      </button>}
    </div>
    {error && <div className="delivery-map-toolbar" role="alert">{m("dataError")} <button type="button" onClick={load}>{d("refresh")}</button></div>}
    {!error && path && !data && !markers.length && loading}
    {full ? <DashboardDialog title={m("title")} closeLabel={d("close")} onClose={() => setFull(false)}>
      <div className="delivery-map-expanded">{map}</div>
    </DashboardDialog> : map}
    {tracking && <p className="delivery-map-time">{t("stale")} · {bookingDay(new Date(tracking.updatedAt))} · {bookingTime(tracking.updatedAt, language)} (UTC+6)</p>}
    {markers.length > 0 && <ul className="delivery-map-legend">{markers.map(marker =>
      <li key={marker.key} data-marker={marker.key}>{marker.label}</li>
    )}</ul>}
    {estimate && <p className="delivery-map-estimate"><strong>{route ? m("road") : m("straight")}</strong>
      <span>{new Intl.NumberFormat(language).format(estimate.distanceKm)} km</span>
      <span>{t("minutes")} · {estimate.deliveryMinutes}</span>
    </p>}
    <div className="delivery-map-toolbar">
      {navigationUrl && <a href={navigationUrl} target="_blank" rel="noopener noreferrer"><Navigation size={16} aria-hidden="true" />{m("navigate")}</a>}
      {markers.length > 0 && <a className="delivery-map-report" href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noopener noreferrer">{m("report")}</a>}
    </div>
  </section>;
}
