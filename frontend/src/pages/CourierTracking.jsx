import React, { useEffect, useState } from "react";
import { LocateFixed, MapPin, Radio, Square } from "lucide-react";
import { bookingDay, bookingTime } from "../services/reservations";

export default function CourierTracking({ enabled, order, sharing, setSharing, error, language, t }) {
  const tracking = order?.tracking;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!tracking) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, [tracking?.updatedAt]);
  const stale = tracking && now - Date.parse(tracking.updatedAt) > 30000;
  return <section className="courier-panel">
    <div className="courier-row"><h2><LocateFixed size={21} aria-hidden="true" /> GPS</h2>
      {order?.deliveryDemo && <span className="courier-badge" data-tone="demo">DEMO</span>}
    </div>
    {!enabled ? <p>{t("trackingDisabled")}</p> : order?.deliveryState !== "en_route" ? <p>{t("trackingOrder")}</p> : <>
      <div className="courier-gps-controls">
        <button type="button" className="courier-button courier-button--primary" onClick={() => setSharing(sharing ? null : order._id)}>
          {sharing ? <Square size={16} aria-hidden="true" /> : <Radio size={18} aria-hidden="true" />}
          {t(sharing ? "stop" : "share")}
        </button>
        <span className="courier-badge" data-tone={sharing && !error && !stale && tracking ? "positive" : "neutral"}>
          {t(sharing ? "shareActive" : "shareStopped")}
        </span>
      </div>
      <p className="courier-muted">{t("background")}</p>
      {error && <p className="courier-alert" role="alert">{t(error)}</p>}
      {stale && <p className="courier-alert" role="status">{t("trackingStale")}</p>}
      {!tracking ? <p>{t("waiting")}</p> : <div className="courier-coordinate-panel">
        <MapPin size={26} aria-hidden="true" />
        <dl className="courier-data">
          <dt>{t("latitude")}</dt><dd>{tracking.lat.toFixed(5)}</dd>
          <dt>{t("longitude")}</dt><dd>{tracking.lng.toFixed(5)}</dd>
          <dt>{t("stale")}</dt><dd>{bookingDay(new Date(tracking.updatedAt))} · {bookingTime(tracking.updatedAt, language)} (UTC+6)</dd>
          <dt>{t("km")}</dt><dd>{tracking.distanceKm}</dd>
          <dt>{t("minutes")}</dt><dd>{tracking.deliveryMinutes}</dd>
        </dl>
      </div>}
    </>}
  </section>;
}
