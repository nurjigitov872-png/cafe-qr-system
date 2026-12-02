import React from "react";
import { Check, Circle, Truck } from "lucide-react";
import { deliveryGpsEnabled } from "../config/delivery";
import { deliveryLabel } from "../i18n/delivery";
import { liveMapLabel } from "../i18n/liveMap";
import LiveDeliveryMap from "./LiveDeliveryMap";

const stages = ["orderReceived", "preparing", "handedToCourier", "en_route", "delivered"];
const stageByDelivery = { picked_up: 2, en_route: 3, delivered: 4 };

export default function DeliveryTracking({ order, language, orderId, token }) {
  const t = key => deliveryLabel(language, key);
  const m = key => liveMapLabel(language, key);
  const current = order.deliveryState === "cancelled" ? -1
    : stageByDelivery[order.deliveryState] ?? (["preparing", "ready"].includes(order.status) ? 1 : 0);
  return <>
    {current >= 0 && <ol className="delivery-map-timeline" aria-label={t("history")}>{stages.map((stage, index) => {
      const Icon = index < current ? Check : index === current ? Truck : Circle;
      return <li key={stage} data-reached={index <= current} aria-current={index === current ? "step" : undefined}>
        <Icon size={15} aria-hidden="true" />{index < 3 ? m(stage) : t(stage)}
      </li>;
    })}</ol>}
    {deliveryGpsEnabled && order.deliveryState === "en_route" && token && <LiveDeliveryMap key={orderId}
      path={"/orders/" + orderId + "/live-map"} credentials={{ token }} language={language} />}
  </>;
}
