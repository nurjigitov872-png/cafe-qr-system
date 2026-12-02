import React, { useCallback, useState } from "react";
import AdminLayout from "../components/AdminLayout";
import { UserRound } from "lucide-react";
import { DashboardDialog, DashboardMetrics, DashboardPages, DashboardSelect, DashboardSkeleton } from "../components/DashboardControls";
import LogisticsTracking from "./LogisticsTracking";
import { dashboardLabel } from "../i18n/dashboard";
import { paymentLabel } from "../i18n/payments";
import "./logisticsDashboard.css";
import useAdminAuth from "./useAdminAuth";
import useDeliveryData from "./useDeliveryData";
import useCustomerPreferences from "../i18n/useCustomerPreferences";
import { deliveryLabel } from "../i18n/delivery";
import { reservationLabel } from "../i18n/reservations";
import { deliveryRequest } from "../services/delivery";

const states = ["unassigned", "assigned", "accepted", "picked_up", "en_route", "delivered", "cancelled"];
const courierErrors = new Set(["courier_busy", "courier_unavailable"]);
const terminal = state => ["delivered", "cancelled"].includes(state);
const number = id => "#" + id.slice(-8).toUpperCase();
const deliveryTone = { delivered: "paid", cancelled: "failed", en_route: "sent", unassigned: "pending", accepted: "review", assigned: "sending", picked_up: "sending" };
const allowedPayment = order => (order.paymentProvider ?? order.paymentMethod) === "cash" || order.paymentStatus === "paid";
const api = (path, options) => deliveryRequest("/admin" + path, { admin: true, ...options });

function CourierForm({ courier, resetting, language, onSave, busy }) {
  const t = key => deliveryLabel(language, key);
  return <form onSubmit={event => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    onSave(courier?._id, values);
  }}>
    {resetting ? <p>{courier.name} · {courier.username}</p> : <>
      <label className="pos-field">{reservationLabel(language, "name")}<input name="name" required maxLength={80} defaultValue={courier?.name} /></label>
      <label className="pos-field">{t("username")}<input name="username" required maxLength={40} defaultValue={courier?.username} /></label>
    </>}
    {(resetting || !courier) && <label className="pos-field">{t(resetting ? "newPassword" : "password")}
      <input name="password" type="password" autoComplete="new-password" required minLength={12} maxLength={72} />
    </label>}
    <button className="pos-button pos-button--primary" disabled={busy}>{t("save")}</button>
  </form>;
}

function TariffForm({ config, language, onSave, onPreview, busy }) {
  const t = key => deliveryLabel(language, key);
  const [provider, setProvider] = useState("internal");
  const numbers = ["radiusKm", "baseFee", "feePerKm", "speedKmh"];
  return <form onSubmit={event => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    onSave({
      center: { lat: Number(fields.get("latitude")), lng: Number(fields.get("longitude")) },
      ...Object.fromEntries(numbers.map(field => [field, Number(fields.get(field))])),
      demo: fields.has("demo"),
    });
  }} className="logistics-tariffs">
    <div className="logistics-form-grid">{["latitude", "longitude", ...numbers].map(key => <label key={key} className="pos-field">{t(key)}
      <input type="number" name={key} required step="any" defaultValue={key === "latitude" ? config.center.lat : key === "longitude" ? config.center.lng : config[key]} /></label>)}</div>
    <label className="smart-check"><input type="checkbox" name="demo" defaultChecked={config.demo} /> DEMO</label>
    <button className="pos-button pos-button--primary" disabled={busy}>{t("save")}</button>
    <label className="pos-field">{t("providers")}<select value={provider} onChange={event => setProvider(event.target.value)}>
      <option value="internal">{t("internal")}</option><option value="yandex">Yandex Delivery · DEMO</option><option value="glovo">Glovo On-Demand · DEMO</option>
    </select></label>
    <button type="button" className="pos-button pos-button--quiet" disabled={busy} onClick={() => onPreview(provider)}>{t("preview")}</button>
  </form>;
}

export default function AdminDelivery() {
  const { loading } = useAdminAuth();
  const { language, money } = useCustomerPreferences();
  const t = key => deliveryLabel(language, key);
  const d = key => dashboardLabel(language, key);
  const p = key => paymentLabel(language, key);
  const [filters, setFilters] = useState({ state: "", courier: "", search: "", sort: "newest", phase: "" });
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState(null);
  const [formOpen, setFormOpen] = useState(false);
  const update = (key, value) => { setFilters(current => ({ ...current, [key]: value, ...(key === "state" && { phase: "" }) })); setPage(0); };
  const [editing, setEditing] = useState(null);
  const [resetting, setResetting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [preview, setPreview] = useState(null);
  const loader = useCallback(async () => {
    const params = new URLSearchParams({ ...filters, dashboard: "true", page });
    const [dashboard, couriers, settings] = await Promise.all([
      api("/orders?" + params), api("/couriers"), api("/settings"),
    ]);
    return { ...dashboard, couriers, settings };
  }, [filters, page]);
  const { data, load, error: loadError } = useDeliveryData(loader, !loading);
  const run = async action => {
    if (busy) return;
    setBusy(true); setError(null);
    try { await action(); await load(); }
    catch (reason) {
      setError(courierErrors.has(reason.code) ? reason.code : "error");
      if (reason.status === 409) await load();
    }
    finally { setBusy(false); }
  };
  const saveCourier = (id, body) => run(async () => {
    const path = "/couriers" + (id ? "/" + id : "");
    await api(resetting ? path + "/password" : path, { method: resetting ? "PATCH" : id ? "PUT" : "POST", body });
    setEditing(null);
    setResetting(false);
    setFormOpen(false);
  });
  const selectCourier = (courier, reset = false) => {
    setEditing(courier);
    setResetting(reset);
    setFormOpen(true);
  };
  const previewProvider = provider => run(async () => {
    const { center, radiusKm } = data.settings;
    const offset = Math.min(radiusKm / 4, 1) / 111;
    const result = await api("/provider-preview", { method: "POST", body: { provider, point: { lat: center.lat + (center.lat >= 89 ? -offset : offset), lng: center.lng } } });
    setPreview(result);
  });

  const orders = data?.orders ?? [];
  const couriers = new Map(data?.couriers.map(courier => [courier._id, courier]));
  const selectedOrder = orders.find(order => order._id === selected);
  const count = (predicate, buckets = data?.stats ?? []) => buckets.reduce((sum, bucket) => sum + (predicate(bucket._id) ? bucket.count : 0), 0);
  const active = id => !terminal(id.delivery);
  const orderLabel = status => status === "pending" ? p("pending") : t(status);
  const headers = [p("orderNumber"), p("amount"), t("fee"), t("courier"), t("orderStatus"), p("status"), d("actions")];
  const options = (keys, label) => [["", d("all")], ...keys.map(key => [key, label(key)])];
  const browseCourier = (id, phase) => {
    setFilters(current => ({ ...current, courier: id, phase, state: "", search: "" }));
    setPage(0);
    document.getElementById("logistics-orders")?.scrollIntoView({ block: "start" });
  };

  function values(order) {
    return [
      number(order._id), money(order.totalAmount), money(order.deliveryFee), couriers.get(order.courierId)?.name ?? "—",
      <div className="logistics-order-status">
        <strong>{orderLabel(order.status)}</strong>
        <span className="smart-badge" data-tone={deliveryTone[order.deliveryState]}>{t(order.deliveryState)}</span>
      </div>,
      <span className="smart-badge" data-tone={order.paymentStatus}>{p(order.paymentStatus)}{order.paymentDemo && " · DEMO"}</span>,
    ];
  }

  return <AdminLayout title={"SMART LOGISTICS · " + t("logistics")}>
    <div className="smart-dashboard logistics-dashboard">
      {(error || loadError) && <div className="pos-alert smart-toolbar" role="alert">{t(error || "error")}
        {loadError && <button className="pos-button pos-button--quiet" onClick={load}>{d("refresh")}</button>}
      </div>}
      {!data && !loadError && <DashboardSkeleton label={t("logistics")} />}
      {data && <DashboardMetrics metrics={[
        { label: t("totalDeliveries"), value: count(() => true), tone: "delivery" },
        ...["unassigned", "en_route", "delivered", "cancelled"].map(state => ({
          label: t(state), value: count(id => id.delivery === state), tone: state,
        })),
        { label: t("preparing"), value: count(id => active(id) && id.order === "preparing"), tone: "preparing" },
        { label: t("free"), value: data.couriers.filter(courier => courier.active && !courier.busy).length, tone: "free" },
        { label: t("busy"), value: data.couriers.filter(courier => courier.active && courier.busy).length, tone: "busy" },
      ]} />}
      {!loading && <section id="logistics-orders" className="pos-panel">
        <h2>{t("delivery")}</h2>
        <div className="smart-controls">
          <label className="pos-field">{d("search")}<input type="search" maxLength={25} placeholder={p("orderNumber")} value={filters.search}
            onChange={event => update("search", event.target.value)} /></label>
          <DashboardSelect label={t("delivery")} value={filters.state} onChange={value => update("state", value)} options={options(states, t)} />
          <DashboardSelect label={t("courier")} value={filters.courier} onChange={value => update("courier", value)}
            options={[["", d("all")], ...Array.from(couriers.values(), courier => [courier._id, courier.name])]} />
          <DashboardSelect label={t("history")} value={filters.phase} onChange={value => {
            setFilters(current => ({ ...current, phase: value, state: "" }));
            setPage(0);
          }} options={[["", d("all")], ["active", t("active")], ["history", t("history")]]} />
          <DashboardSelect label={d("sort")} value={filters.sort} onChange={value => update("sort", value)}
            options={["newest", "oldest", "highest", "lowest"].map(key => [key, d(key)])} />
        </div>
        {orders.length > 0 ? <table className="smart-table logistics-table">
          <thead><tr>{headers.map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
          <tbody>{orders.map(order => <tr key={order._id}>
            {values(order).map((value, index) => <td key={headers[index]} data-label={headers[index]}>
              <div>{value}{index === 0 && order.deliveryDemo && <small className="logistics-demo">DEMO</small>}</div>
            </td>)}
            <td data-label={d("actions")}><button className="pos-button pos-button--quiet" onClick={() => setSelected(order._id)}>{d("details")}</button></td>
          </tr>)}</tbody>
        </table> : data && <p>{t("noOrders")}</p>}
        <DashboardPages page={page} next={data?.next} setPage={setPage} label={p} disabled={busy} />
      </section>}
      {data && <LogisticsTracking live={data.live} enabled={data.gpsEnabled} more={data.moreLive} couriers={couriers}
        center={data.settings.center} language={language} t={t} d={d} />}
      {data && <>
        <section className="pos-panel">
          <div className="smart-toolbar"><h2>{t("couriers")}</h2>
            <button className="pos-button pos-button--primary" disabled={busy} onClick={() => selectCourier(null)}>{t("addCourier")}</button>
          </div>
          <div className="logistics-couriers">{data.couriers.map(courier => {
            const buckets = data.stats.filter(bucket => bucket._id.courier === courier._id);
            const state = !courier.active ? "disabled" : courier.busy ? "busy" : "free";
            return <article key={courier._id} className="logistics-courier">
              <header className="smart-toolbar"><span className="smart-metric-icon"><UserRound size={19} aria-hidden="true" /></span>
                <span className="smart-badge" data-tone={state === "free" ? "paid" : state === "busy" ? "review" : undefined}>{t(state)}</span>
              </header>
              <h3>{courier.name}</h3><small>{courier.username}</small>
              <div className="pos-row-actions">
                <button className="pos-button pos-button--quiet" onClick={() => browseCourier(courier._id, "active")}>{t("active")} · {count(active, buckets)}</button>
                <button className="pos-button pos-button--quiet" onClick={() => browseCourier(courier._id, "history")}>{t("history")} · {count(id => terminal(id.delivery), buckets)}</button>
              </div>
              <div className="pos-row-actions">
                <button className="pos-button pos-button--quiet" disabled={busy} onClick={() => selectCourier(courier)}>{t("edit")}</button>
                <button className="pos-button pos-button--quiet" disabled={busy} onClick={() => selectCourier(courier, true)}>{t("resetPassword")}</button>
                <button className="pos-button pos-button--quiet" disabled={busy || (courier.active && courier.busy)} onClick={() => {
                  if (courier.active && !window.confirm(t("deactivate"))) return;
                  const path = "/couriers/" + courier._id;
                  run(() => api(courier.active ? path : path + "/activate", { method: courier.active ? "DELETE" : "POST" }));
                }}>{t(courier.active ? "deactivate" : "activate")}</button>
              </div>
            </article>;
          })}</div>
          {!data.couriers.length && <p>{t("noCouriers")}</p>}
        </section>
        <section className="pos-panel">
          <h2>{t("tariffs")}</h2>
          <TariffForm key={JSON.stringify(data.settings)} config={data.settings} language={language} busy={busy}
            onSave={body => run(() => api("/settings", { method: "PUT", body }))} onPreview={previewProvider} />
          {preview && <p>DEMO · {t("fee")} {money(preview.deliveryFee)} · {t("minutes")} {preview.deliveryMinutes}</p>}
        </section>
      </>}
      {selectedOrder && <DashboardDialog title={number(selectedOrder._id)} closeLabel={d("close")} onClose={() => { if (!busy) setSelected(null); }}>
        <dl className="smart-fields">{values(selectedOrder).slice(1).map((value, index) =>
          <React.Fragment key={headers[index + 1]}><dt>{headers[index + 1]}</dt><dd>{value}</dd></React.Fragment>)}</dl>
        <ul>{selectedOrder.items.map((item, index) => <li key={index}>{item.name} × {item.qty}</li>)}</ul>
        {error && <p className="pos-alert" role="alert">{t(error)}</p>}
        {["unassigned", "assigned", "accepted"].includes(selectedOrder.deliveryState) && (
          allowedPayment(selectedOrder) ? <label className="pos-field">{t("assign")}
            <select disabled={busy} value={selectedOrder.courierId || ""} onChange={event => {
              const courierId = event.target.value;
              if (courierId) run(() => api("/orders/" + selectedOrder._id + "/assign", {
                method: "PATCH", body: { courierId, revision: selectedOrder.deliveryRevision },
              }));
            }}>
              <option value="" disabled>{t("unassigned")}</option>
              {data.couriers.filter(courier => courier.active).map(courier =>
                <option key={courier._id} value={courier._id} disabled={courier.busy && courier._id !== selectedOrder.courierId}>
                  {courier.name} · {t(courier.busy ? "busy" : "free")}
                </option>)}
            </select>
          </label> : <p className="smart-badge" data-tone="pending">{t("paymentRequired")}</p>
        )}
        {!terminal(selectedOrder.deliveryState) && <button className="pos-button pos-button--quiet" disabled={busy} onClick={() => {
          if (window.confirm(reservationLabel(language, "cancel"))) run(() => deliveryRequest("/orders/" + selectedOrder._id + "/cancel", { admin: true, method: "PATCH" }));
        }}>{reservationLabel(language, "cancel")}</button>}
      </DashboardDialog>}
      {formOpen && <DashboardDialog title={t(resetting ? "resetPassword" : editing ? "edit" : "addCourier")}
        closeLabel={d("close")} onClose={() => { if (!busy) setFormOpen(false); }}>
        {error && <p className="pos-alert" role="alert">{t(error)}</p>}
        <CourierForm courier={editing} resetting={Boolean(editing && resetting)} language={language} busy={busy} onSave={saveCourier} />
      </DashboardDialog>}
    </div>
  </AdminLayout>;
}
