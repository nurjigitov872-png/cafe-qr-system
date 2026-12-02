import React from "react";
import { LocateFixed, Radio, Square } from "lucide-react";
import LiveDeliveryMap from "../components/LiveDeliveryMap";
import { liveMapLabel } from "../i18n/liveMap";

export default function CourierTracking({ enabled, order, token, sharing, setSharing, error, language, t }) {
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
        <span className="courier-badge" data-tone={sharing && !error ? "positive" : "neutral"}>
          {t(sharing && !error ? "shareActive" : "shareStopped")}
        </span>
      </div>
      <p className="courier-muted">{t("background")}</p>
      {error && <p className="courier-alert" role="alert">{error === "gpsDenied" ? liveMapLabel(language, "denied") : t(error)}</p>}
      <LiveDeliveryMap key={order._id} path={"/courier/orders/" + order._id + "/live-map"} credentials={{ token }} language={language} navigation />
    </>}
  </section>;
}
