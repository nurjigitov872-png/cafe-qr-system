import React, { useState } from "react";
import { DashboardSelect } from "../components/DashboardControls";
import LiveDeliveryMap from "../components/LiveDeliveryMap";

const number = id => "#" + id.slice(-8).toUpperCase();

export default function LogisticsTracking({ live, enabled, more, couriers, center, language, t }) {
  const [selected, setSelected] = useState("");
  const order = live.find(row => row._id === selected) ?? live[0];
  const options = live.map(row => [row._id,
    number(row._id) + " · " + (couriers.get(row.courierId)?.name ?? t("unassigned")),
  ]);
  return <section className="pos-panel logistics-tracking">
    <div className="smart-toolbar"><h2>{t("tracking")}</h2>
      {order && <DashboardSelect label={t("active")} value={order._id} onChange={setSelected} options={options} />}
    </div>
    {more && <p>{t("moreTracking")}</p>}
    {!enabled && <p>{t("trackingDisabled")}</p>}
    <LiveDeliveryMap key={order?._id ?? "restaurant"} path={enabled && order ? "/admin/orders/" + order._id + "/live-map" : null}
      credentials={{ admin: true }} language={language} center={center} allowFullscreen />
  </section>;
}
