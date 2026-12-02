import React, { useCallback, useState } from "react";
import AdminLayout from "../components/AdminLayout";
import { DashboardDialog, DashboardMetrics, DashboardPages, DashboardSelect, DashboardSkeleton } from "../components/DashboardControls";
import { API } from "../config/connections";
import { authHeaders } from "../services/api";
import useCustomerPreferences from "../i18n/useCustomerPreferences";
import { dashboardLabel } from "../i18n/dashboard";
import { paymentLabel } from "../i18n/payments";
import { smartTelegramLabel } from "../i18n/smartTelegram";
import useAdminAuth from "./useAdminAuth";
import useDeliveryData from "./useDeliveryData";

const kinds = [
  "order.new", "order.status", "reservation.new", "reservation.confirmed", "reservation.cancelled", "waiter.called",
  "payment.review", "payment.paid", "payment.rejected", "courier.assigned", "courier.en_route", "courier.delivered",
];
const states = ["queued", "sending", "retrying", "sent", "failed", "unknown"];
const initialFilters = { issues: false, kind: "", state: "", from: "", to: "" };

export default function AdminSmartTelegram() {
  const { loading } = useAdminAuth();
  const { language } = useCustomerPreferences();
  const t = key => smartTelegramLabel(language, key);
  const d = key => dashboardLabel(language, key);
  const p = key => paymentLabel(language, key);
  const [page, setPage] = useState(0);
  const [filters, setFilters] = useState(initialFilters);
  const [selected, setSelected] = useState(null);
  const set = (key, value) => { setFilters(current => ({ ...current, [key]: value })); setPage(0); };
  const query = useCallback(async () => {
    const params = new URLSearchParams({ page, issues: filters.issues });
    for (const key of ["kind", "state", "from", "to"]) if (filters[key]) params.set(key, filters[key]);
    const response = await fetch(API + "/smart-telegram/admin?" + params, {
      headers: authHeaders(), cache: "no-store", redirect: "error",
    });
    if (!response.ok) {
      const error = new Error("Telegram history request failed");
      error.status = response.status;
      throw error;
    }
    return response.json();
  }, [page, filters]);
  const { data, error, load } = useDeliveryData(query, !loading);
  const time = new Intl.DateTimeFormat(language, { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Bishkek" });
  const formatDate = value => value && Number.isFinite(+new Date(value)) ? time.format(new Date(value)) : "—";
  const totals = data?.totals ?? [];
  const count = (...states) => totals.filter(bucket => !states.length || states.includes(bucket._id)).reduce((sum, bucket) => sum + bucket.count, 0);
  const options = keys => [["", d("all")], ...keys.map(key => [key, t(key)])];
  return <AdminLayout title="SMART TELEGRAM">
    <div className="smart-dashboard">
      {error && <div className="pos-alert smart-toolbar" role="alert">{t("error")}
        <button className="pos-button pos-button--quiet" onClick={load}>{d("refresh")}</button>
      </div>}
      {!data && !error && <DashboardSkeleton label={d("telegramLoading")} />}
      {data && <DashboardMetrics metrics={[
        { label: d("total"), value: count(), tone: "total" },
        { label: t("sent"), value: count("sent"), tone: "sent" },
        { label: d("waiting"), value: count("queued", "sending", "retrying"), tone: "pending" },
        { label: d("errors"), value: count("failed", "unknown"), tone: "failed" },
        { label: t("attempts"), value: totals.reduce((sum, bucket) => sum + bucket.attempts, 0), tone: "attempts" },
      ]} />}
      {!loading && <section className="pos-panel">
        <h2>{p("history")}</h2>
        <div className="smart-controls">
          <DashboardSelect label={d("event")} value={filters.kind} onChange={value => set("kind", value)} options={options(kinds)} />
          <DashboardSelect label={t("notificationStatus")} value={filters.state} onChange={value => set("state", value)} options={options(states)} />
          <label className="pos-field">{d("from")}<input type="date" max={filters.to || undefined} value={filters.from}
            onChange={event => set("from", event.target.value)} /></label>
          <label className="pos-field">{d("to")}<input type="date" min={filters.from || undefined} value={filters.to}
            onChange={event => set("to", event.target.value)} /></label>
        </div>
        <label className="smart-check"><input type="checkbox" checked={filters.issues} onChange={event => set("issues", event.target.checked)} /> {t("issues")}</label>
        {data?.notifications.map(entry => <article className="pos-product-row smart-toolbar smart-notification-row" key={entry._id}>
          <div className="pos-product-info">
            <strong>{t(entry.kind || "unknown")}{entry.entityId && " · #" + entry.entityId.slice(-8)}{entry.demo && " · DEMO"}</strong>
            <p><span className="smart-badge" data-tone={entry.state}>{t(entry.state)}</span> · {formatDate(entry.updatedAt || entry.createdAt)}</p>
          </div>
          <button className="pos-button pos-button--quiet" onClick={() => setSelected(entry)}>{d("details")}</button>
        </article>)}
        {data && !data.notifications.length && <p>{t("empty")}</p>}
        <DashboardPages page={page} next={data?.next} setPage={setPage} label={p} />
      </section>}
      {selected && <DashboardDialog title={t(selected.kind || "unknown")} closeLabel={d("close")} onClose={() => setSelected(null)}>
        <dl className="smart-fields">
          <dt>{d("event")}</dt><dd>{t(selected.kind || "unknown")}{selected.entityId && " · #" + selected.entityId.slice(-8)}</dd>
          <dt>{t("notificationStatus")}</dt><dd>{t(selected.state)}{selected.demo && " · DEMO"}</dd>
          <dt>{t("attempts")}</dt><dd>{selected.attempts ?? "—"}</dd>
          <dt>{d("created")}</dt><dd>{formatDate(selected.createdAt)}</dd>
          <dt>{d("updated")}</dt><dd>{formatDate(selected.updatedAt)}</dd>
          {selected.reason && <><dt>{d("details")}</dt><dd>{t(selected.reason === "unconfirmed" ? "unknown" : selected.reason)}</dd></>}
          {selected.nextAttemptAt && <><dt>{t("nextAttempt")}</dt><dd>{formatDate(selected.nextAttemptAt)}</dd></>}
        </dl>
      </DashboardDialog>}
    </div>
  </AdminLayout>;
}
