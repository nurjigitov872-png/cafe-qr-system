import React, { useEffect, useState } from "react";
import { MapPin, Navigation } from "lucide-react";
import { DashboardSelect } from "../components/DashboardControls";
import { bookingTime } from "../services/reservations";

const number = id => "#" + id.slice(-8).toUpperCase();

export default function LogisticsTracking({ live, enabled, more, couriers, center, language, t, d }) {
  const [selected, setSelected] = useState("");
  const [now, setNow] = useState(Date.now);
  const order = live.find(row => row._id === selected) ?? live[0];
  const point = order?.tracking;
  useEffect(() => {
    if (!point) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, [point?.updatedAt]);
  const stale = point && now - Date.parse(point.updatedAt) > 30000;
  const options = live.map(row => [row._id, number(row._id) + " · " + (couriers.get(row.courierId)?.name ?? t("courier"))]);
  const deltaLng = point ? ((point.lng - center.lng + 540) % 360) - 180 : 0;
  const deltaLat = point ? point.lat - center.lat : 0;
  const scale = Math.max(Math.abs(deltaLat), Math.abs(deltaLng), 0.005);
  const markers = [
    { Icon: MapPin, name: t("center"), kind: "center", x: 50 - 28 * deltaLng / scale, y: 50 + 28 * deltaLat / scale },
    ...(point ? [{ Icon: Navigation, name: t("courier"), kind: "courier", x: 50 + 28 * deltaLng / scale, y: 50 - 28 * deltaLat / scale }] : []),
  ];
  return <section className="pos-panel logistics-tracking">
    <div className="smart-toolbar"><h2>{t("tracking")}</h2>
      {order && <DashboardSelect label={t("courier")} value={order._id} onChange={setSelected} options={options} />}
    </div>
    <div className="logistics-tracking-grid">
      <div className="logistics-map" role="img" aria-label={t("coordinateMap") + " · " + markers.map(marker => marker.name).join(", ")}>
        <span className="logistics-map-caption">{t("coordinateMap")}</span>
        {markers.map(({ Icon, name, kind, x, y }) => <span className="logistics-map-pin" data-marker={kind} key={kind} title={name} style={{ left: x + "%", top: y + "%" }}>
          <Icon size={20} aria-hidden="true" />
        </span>)}
      </div>
      <div className="logistics-tracking-details">
        {order?.deliveryDemo && <span className="smart-badge" data-tone="demo">DEMO · {t("delivery")}</span>}
        {more && <p>{t("moreTracking")}</p>}
        {!point ? <p>{!enabled ? t("trackingDisabled") : order ? t("waiting") : t("noTrackingOrders")}</p> : <>
          <span className="smart-badge" data-tone="sent">{t("gpsSource")}</span>
          {stale && <p className="smart-badge" role="status" data-tone="pending">{t("trackingStale")}</p>}
          <dl className="smart-fields">
            <dt>{t("latitude")}</dt><dd>{point.lat.toFixed(5)}</dd>
            <dt>{t("longitude")}</dt><dd>{point.lng.toFixed(5)}</dd>
            <dt>{d("updated")}</dt><dd>{bookingTime(point.updatedAt, language)} (UTC+6)</dd>
            <dt>{t("km")}</dt><dd>{point.distanceKm}</dd>
            <dt>{t("minutes")}</dt><dd>{point.deliveryMinutes}</dd>
          </dl>
        </>}
      </div>
    </div>
  </section>;
}
