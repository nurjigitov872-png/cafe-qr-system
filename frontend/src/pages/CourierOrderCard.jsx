import React, { useState } from "react";
import { Bike, Check, CheckCircle2, ClipboardCheck, MapPin, PackageCheck, Phone, Utensils } from "lucide-react";

export const courierNext = { assigned: ["accepted", "accept"], accepted: ["picked_up", "pickup"], picked_up: ["en_route", "travel"], en_route: ["delivered", "complete"] };
const progress = ["assigned", "accepted", "picked_up", "en_route", "delivered"];
const steps = [
  ["assigned", ClipboardCheck], ["accepted", CheckCircle2], ["preparing", Utensils],
  ["picked_up", PackageCheck], ["en_route", Bike], ["delivered", Check],
];
export const courierOrderNumber = id => "#" + id.slice(-8).toUpperCase();

export function CourierOrderSummary({ order, money, t, p }) {
  const method = order.paymentProvider ?? order.paymentMethod;
  const paymentStatus = order.paymentStatus;
  return <>
    <dl className="courier-data">
      <dt>{p("amount")}</dt><dd>{money(order.totalAmount)}</dd>
      <dt>{t("fee")}</dt><dd>{money(order.deliveryFee)}</dd>
      <dt>{p("payment")}</dt><dd>{["online", "card_online"].includes(method) ? t("online") : p(method)}{order.paymentDemo && " · DEMO"}</dd>
      <dt>{p("status")}</dt><dd><span className="courier-badge" data-tone={paymentStatus === "paid" ? "positive" : paymentStatus === "failed" ? "danger" : "warning"}>{p(paymentStatus)}</span></dd>
    </dl>
    <h3>{t("items")}</h3>
    <ul className="courier-items">{order.items.map((item, index) => <li key={index}><span>{item.name}</span><strong>× {item.qty}</strong></li>)}</ul>
  </>;
}

function Timeline({ order, t }) {
  const stage = progress.indexOf(order.deliveryState);
  const kitchenStarted = ["preparing", "ready", "served"].includes(order.status);
  const current = stage === 1 && kitchenStarted && order.status !== "ready" ? "preparing" : order.deliveryState;
  return <div className="courier-timeline">
    <h3>{t("timeline")}</h3>
    <ol>{steps.map(([key, Icon]) => {
      const reached = key === "preparing" ? kitchenStarted || stage > 1 : stage >= progress.indexOf(key);
      return <li key={key} data-stage={key === current ? "current" : reached ? "reached" : "future"} aria-current={key === current ? "step" : undefined}>
        <span><Icon size={17} aria-hidden="true" /></span>{t(key)}
      </li>;
    })}</ol>
  </div>;
}

export default function CourierOrderCard({ order, money, t, p, busy, error, onChange }) {
  const [code, setCode] = useState("");
  const action = courierNext[order.deliveryState];
  const needsCode = order.deliveryState === "en_route";
  const waitingKitchen = order.deliveryState === "accepted" && order.status !== "ready";
  const canDeliver = (order.paymentProvider ?? order.paymentMethod) === "cash" || order.paymentStatus === "paid";
  const contact = order.contact;
  const phone = contact && /^\+?\d{7,15}$/.test(contact.phone) ? contact.phone : null;
  return <article className="courier-panel courier-order">
    <div className="courier-row">
      <h2>{courierOrderNumber(order._id)}</h2>
      <div className="courier-row courier-row--inline">
        {order.deliveryDemo && <span className="courier-badge" data-tone="demo">DEMO</span>}
        <span className="courier-badge" data-tone="positive">{t(order.deliveryState)}</span>
      </div>
    </div>
    {contact && <address className="courier-address">
      <MapPin size={20} aria-hidden="true" />
      <div>
        <strong>{contact.name}</strong>
        <p>{[contact.address, contact.house, contact.apartment && t("apartment") + " " + contact.apartment, contact.entrance && t("entrance") + " " + contact.entrance, contact.floor && t("floor") + " " + contact.floor].filter(Boolean).join(" · ")}</p>
        {contact.comment && <p>{t("comment")} · {contact.comment}</p>}
        {phone && <a className="courier-button" href={"tel:" + phone}><Phone size={16} aria-hidden="true" />{t("call")}</a>}
      </div>
    </address>}
    <div className="courier-order-grid">
      <div><CourierOrderSummary order={order} money={money} t={t} p={p} /></div>
      <Timeline order={order} t={t} />
    </div>
    {waitingKitchen && <p className="courier-muted">{t("waitingKitchen")}</p>}
    {!canDeliver && <p className="courier-alert">{t("paymentRequired")}</p>}
    {error && <p className="courier-alert" role="alert">{t(error)}</p>}
    {action && <form className="courier-delivery-form" onSubmit={event => {
      event.preventDefault();
      if (!busy && canDeliver && !waitingKitchen && (!needsCode || /^[A-F0-9]{12}$/.test(code))) onChange(order, action[0], needsCode ? code : undefined);
    }}>
      {needsCode && <label>{t("code")}
        <input value={code} onChange={event => setCode(event.target.value.toUpperCase().replace(/[^A-F0-9]/g, "").slice(0, 12))}
          autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={12} dir="ltr" aria-describedby={"courier-code-hint-" + order._id} />
        <small id={"courier-code-hint-" + order._id}>{t("codeHint")}</small>
      </label>}
      <button className="courier-button courier-button--primary" disabled={busy || !canDeliver || waitingKitchen || (needsCode && code.length !== 12)}>{t(action[1])}</button>
    </form>}
  </article>;
}
