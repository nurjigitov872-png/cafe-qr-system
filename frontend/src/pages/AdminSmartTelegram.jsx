import React, { useCallback, useState } from "react";
import { Bell, Bike, CalendarDays, CircleAlert, CircleCheck, CircleX, CreditCard, Package, ShoppingBag, UserRound, Utensils } from "lucide-react";
import AdminLayout from "../components/AdminLayout";
import { DashboardDialog, DashboardMetrics, DashboardPages, DashboardSelect, DashboardSkeleton } from "../components/DashboardControls";
import { Link } from "react-router-dom";
import { telegramPreviewPath } from "../utils/telegramAdminLinks.mjs";
import { telegramPreviewParts } from "../utils/telegramPreview.mjs";
import { API } from "../config/connections";
import { authHeaders } from "../services/api";
import useCustomerPreferences from "../i18n/useCustomerPreferences";
import { dashboardLabel } from "../i18n/dashboard";
import { paymentLabel } from "../i18n/payments";
import { smartTelegramLabel } from "../i18n/smartTelegram";
import useAdminAuth from "./useAdminAuth";
import useDeliveryData from "./useDeliveryData";
import "./smartTelegramDashboard.css";

const kinds = [
  "order.new", "order.status", "reservation.new", "reservation.confirmed", "reservation.cancelled", "waiter.called",
  "payment.review", "payment.paid", "payment.rejected", "payment.failed", "courier.assigned", "courier.en_route", "courier.delivered",
];
const states = ["queued", "sending", "retrying", "sent", "failed", "unknown"];
const initialFilters = { issues: false, kind: "", state: "", from: "", to: "", search: "" };
const eventIcons = {
  "reservation.new": CalendarDays, "reservation.confirmed": CalendarDays,
  "reservation.cancelled": CircleX, "payment.review": CreditCard, "payment.paid": CreditCard,
  "payment.rejected": CircleAlert, "payment.failed": CircleAlert, "waiter.called": Bell,
  "courier.assigned": UserRound, "courier.en_route": Bike, "courier.delivered": CircleCheck,
};
const newOrderIcons = { qr: Utensils, pickup: ShoppingBag, delivery: Bike };
const orderIcons = { preparing: Utensils, ready: Package, served: CircleCheck, cancelled: CircleX };
const shortOrder = entry => /^(order|courier|payment)\./.test(entry.kind || "") && entry.entityId
  ? " · #" + entry.entityId.slice(-8).toUpperCase() : "";

function EventIcon({ entry }) {
  const Icon = (entry.kind === "order.new" ? newOrderIcons[entry.channel]
    : entry.kind === "order.status" ? orderIcons[entry.orderStatus] : eventIcons[entry.kind]) ?? Bell;
  return <span className="smart-metric-icon telegram-event-icon"><Icon size={19} aria-hidden="true" /></span>;
}

function previewHeadline(entry) {
  const lines = entry.preview.split("\n");
  return entry.previewFormat === "html"
    ? telegramPreviewParts(lines[1] ?? lines[0]).map(part => part.text).join("")
    : lines[0];
}

function MessagePreview({ entry }) {
  const parts = entry.previewFormat === "html" ? telegramPreviewParts(entry.preview) : [{ text: entry.preview }];
  const actions = entry.previewActions?.flatMap(action => {
    const path = telegramPreviewPath(action.url, window.location.origin);
    return path ? [{ text: action.text, path }] : [];
  }) ?? [];
  return <>
    <div className="telegram-preview-text">{parts.map(({ bold, text }, index) =>
      bold ? <strong key={index}>{text}</strong> : <React.Fragment key={index}>{text}</React.Fragment>
    )}</div>
    {actions.length > 0 && <div className="telegram-preview-actions">{actions.map(({ text, path }) =>
      <Link key={path} className="pos-button pos-button--quiet" to={path}>{text}</Link>
    )}</div>}
  </>;
}

export default function AdminSmartTelegram() {
  const { loading } = useAdminAuth();
  const { language } = useCustomerPreferences();
  const t = key => smartTelegramLabel(language, key);
  const d = key => dashboardLabel(language, key);
  const p = key => paymentLabel(language, key);
  const [page, setPage] = useState(0);
  const [filters, setFilters] = useState(initialFilters);
  const [selectedId, setSelectedId] = useState(null);
  const set = (key, value) => { setFilters(current => ({ ...current, [key]: value })); setPage(0); };
  const query = useCallback(async () => {
    const params = new URLSearchParams({ page, issues: filters.issues, preview: "true" });
    for (const key of ["kind", "state", "from", "to", "search"]) if (filters[key]) params.set(key, filters[key]);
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
  const selected = data?.notifications.find(entry => entry._id === selectedId);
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
          <label className="pos-field">{d("search")}<input type="search" maxLength={27} placeholder={p("orderNumber")}
            value={filters.search} onChange={event => set("search", event.target.value)} /></label>
          <DashboardSelect label={d("event")} value={filters.kind} onChange={value => set("kind", value)} options={options(kinds)} />
          <DashboardSelect label={t("notificationStatus")} value={filters.state} onChange={value => set("state", value)} options={options(states)} />
          <label className="pos-field">{d("from")}<input type="date" max={filters.to || undefined} value={filters.from}
            onChange={event => set("from", event.target.value)} /></label>
          <label className="pos-field">{d("to")}<input type="date" min={filters.from || undefined} value={filters.to}
            onChange={event => set("to", event.target.value)} /></label>
        </div>
        <label className="smart-check"><input type="checkbox" checked={filters.issues} onChange={event => set("issues", event.target.checked)} /> {t("issues")}</label>
        {data?.notifications.map(entry => <article className="telegram-history-entry" key={entry._id}>
          <EventIcon entry={entry} />
          <div className="telegram-history-content">
            <strong>{t(entry.kind || "unknown")}{shortOrder(entry)}{entry.demo && " · DEMO"}</strong>
            {entry.preview && <p className="telegram-preview-excerpt">{previewHeadline(entry)}</p>}
            <div className="telegram-history-meta">
              <span className="smart-badge" data-tone={entry.state}>{t(entry.state)}</span>
              <span>{entry.sentAt ? t("sentAt") : d("updated")} · {formatDate(entry.sentAt || entry.updatedAt || entry.createdAt)}</span>
              <span>{t("attempts")} · {entry.attempts ?? "—"}</span>
            </div>
            {entry.reason && <p className="telegram-history-reason">{t(entry.reason === "unconfirmed" ? "unknown" : entry.reason)}</p>}
            {entry.nextAttemptAt && <p className="telegram-history-reason">{t("nextAttempt")} · {formatDate(entry.nextAttemptAt)}</p>}
          </div>
          <button className="pos-button pos-button--quiet" onClick={() => setSelectedId(entry._id)}>{d("details")}</button>
        </article>)}
        {data && !data.notifications.length && <p>{t("empty")}</p>}
        <DashboardPages page={page} next={data?.next} setPage={setPage} label={p} />
      </section>}
      {selected && <DashboardDialog title={t(selected.kind || "unknown")} closeLabel={d("close")} onClose={() => setSelectedId(null)}>
        <dl className="smart-fields">
          <dt>{d("event")}</dt><dd>{t(selected.kind || "unknown")}{shortOrder(selected)}</dd>
          <dt>{t("notificationStatus")}</dt><dd>{t(selected.state)}{selected.demo && " · DEMO"}</dd>
          <dt>{t("attempts")}</dt><dd>{selected.attempts ?? "—"}</dd>
          <dt>{d("created")}</dt><dd>{formatDate(selected.createdAt)}</dd>
          <dt>{d("updated")}</dt><dd>{formatDate(selected.updatedAt)}</dd>
          {selected.sentAt && <><dt>{t("sentAt")}</dt><dd>{formatDate(selected.sentAt)}</dd></>}
          {selected.reason && <><dt>{t("reason")}</dt><dd>{t(selected.reason === "unconfirmed" ? "unknown" : selected.reason)}</dd></>}
          {selected.nextAttemptAt && <><dt>{t("nextAttempt")}</dt><dd>{formatDate(selected.nextAttemptAt)}</dd></>}
        </dl>
        {selected.state === "sent" && <section className="telegram-preview" aria-label={t("preview")}>
          <h3>{t("preview")}</h3>
          {selected.preview ? <MessagePreview entry={selected} /> : <p>{t("previewUnavailable")}</p>}
        </section>}
      </DashboardDialog>}
    </div>
  </AdminLayout>;
}
