import React from "react";
import { Check, Circle, Truck } from "lucide-react";
import { deliveryGpsEnabled } from "../config/delivery";
import { deliveryLabel } from "../i18n/delivery";
import LiveDeliveryMap from "./LiveDeliveryMap";

const stages = ["unassigned", "assigned", "accepted", "picked_up", "en_route", "delivered"];

export default function DeliveryTracking({ order, language, orderId, token }) {
  const t = key => deliveryLabel(language, key);
  const current = stages.indexOf(order.deliveryState);
  return <>
    {current >= 0 && <ol className="delivery-map-timeline" aria-label={t("history")}>{stages.map((stage, index) => {
      const Icon = index < current ? Check : index === current ? Truck : Circle;
      return <li key={stage} data-reached={index <= current} aria-current={index === current ? "step" : undefined}>
        <Icon size={15} aria-hidden="true" />{t(stage)}
      </li>;
    })}</ol>}
    {deliveryGpsEnabled && order.deliveryState === "en_route" && token && <LiveDeliveryMap key={orderId}
      path={"/orders/" + orderId + "/live-map"} credentials={{ token }} language={language} />}
  </>;
}
