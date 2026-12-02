import React, { useCallback, useEffect, useState } from "react";
import { History, Search } from "lucide-react";
import { DashboardDialog } from "../components/DashboardControls";
import { deliveryRequest } from "../services/delivery";
import { bookingDay, bookingTime } from "../services/reservations";
import { CourierOrderSummary, courierOrderNumber } from "./CourierOrderCard";
import useDeliveryData from "./useDeliveryData";

export default function CourierHistory({ token, onSessionEnd, language, money, t, d, p }) {
  const [filters, setFilters] = useState({ days: "7", state: "", search: "" });
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState(null);
  const update = (key, value) => {
    setFilters(current => ({ ...current, [key]: value }));
    setPage(0);
    setSelected(null);
  };
  const loader = useCallback(() => deliveryRequest("/courier/orders?" + new URLSearchParams({ ...filters, page, view: "history" }), { token }), [filters, page, token]);
  const { data, error, load } = useDeliveryData(loader, Boolean(token));
  useEffect(() => {
    if ([401, 403].includes(error?.status)) onSessionEnd();
  }, [error, onSessionEnd]);
  const timestamp = value => bookingDay(new Date(value)) + " · " + bookingTime(value, language);
  const orderBadge = order => <span className="courier-badge" data-tone={order.deliveryState === "delivered" ? "positive" : "danger"}>
    {t(order.deliveryState)}{order.deliveryDemo && " · DEMO"}
  </span>;
  return <section className="courier-panel">
    <h2><History size={21} aria-hidden="true" /> {t("history")}</h2>
    <div className="courier-filters">
      <label><span><Search size={15} aria-hidden="true" /> {d("search")}</span>
        <input type="search" placeholder={p("orderNumber")} maxLength={25} value={filters.search} onChange={event => update("search", event.target.value)} />
      </label>
      <label>{d("date")}<select value={filters.days} onChange={event => update("days", event.target.value)}>
        <option value="1">{t("today")}</option><option value="7">{d("week")}</option><option value="30">{d("month")}</option>
      </select></label>
      <label>{t("historyStatus")}<select value={filters.state} onChange={event => update("state", event.target.value)}>
        <option value="">{t("all")}</option><option value="delivered">{t("delivered")}</option><option value="cancelled">{t("cancelled")}</option>
      </select></label>
    </div>
    {!data && !error && <div className="courier-skeleton" role="status" aria-label={t("loading")} />}
    {error && <div className="courier-alert courier-row" role="alert">{t("error")}
      <button className="courier-button" onClick={load}>{d("refresh")}</button>
    </div>}
    {data?.orders.map(order => <article key={order._id} className="courier-history-row">
      <div><strong>{courierOrderNumber(order._id)}</strong><small>{timestamp(order.completedAt)}</small></div>
      {orderBadge(order)}
      <button className="courier-button" onClick={() => setSelected(order)}>{d("details")}</button>
    </article>)}
    {data && !data.orders.length && <p>{t("noOrders")}</p>}
    {(page > 0 || data?.next) && <div className="courier-pages">
      <button className="courier-button" disabled={page === 0} onClick={() => setPage(page - 1)}>{p("previous")}</button>
      <span>{page + 1}</span>
      <button className="courier-button" disabled={!data?.next || page >= 10000} onClick={() => setPage(page + 1)}>{p("next")}</button>
    </div>}
    {selected && <DashboardDialog title={courierOrderNumber(selected._id)} closeLabel={d("close")} onClose={() => setSelected(null)}>
      {orderBadge(selected)}
      <p className="courier-muted">{timestamp(selected.completedAt)} (UTC+6)</p>
      <CourierOrderSummary order={selected} money={money} t={t} p={p} />
    </DashboardDialog>}
  </section>;
}
