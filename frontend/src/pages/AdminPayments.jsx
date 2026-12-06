import React, { useCallback, useState } from "react";
import AdminLayout from "../components/AdminLayout";
import useAdminAuth from "./useAdminAuth";
import useDeliveryData from "./useDeliveryData";
import useCustomerPreferences from "../i18n/useCustomerPreferences";
import { paymentLabel } from "../i18n/payments";
import { dashboardLabel } from "../i18n/dashboard";
import PaymentSettings from "../components/PaymentSettings";
import { DashboardDialog, DashboardPages, DashboardSelect, DashboardSkeleton, DashboardToast } from "../components/DashboardControls";
import PaymentAnalytics from "./PaymentAnalytics";
import { manualPaymentsEnabled } from "../config/payments";
import { paymentRequest } from "../services/payments";

const statuses = ["pending", "review", "paid", "failed", "expired", "cancelled", "refunded"];
const methods = ["mbank", "bank_qr", "cash", "o_dengi", "finik"];
const channels = ["qr", "pickup", "delivery"];
const fields = ["orderNumber", "paymentId", "method", "channel", "amount", "status", "date", "actions"];

function paymentPage(filters, page) {
  return paymentRequest("/admin?" + new URLSearchParams({ ...filters, page }));
}

function csvCell(value) {
  const text = String(value ?? "");
  const safe = /^[\s]*[=+@-]/.test(text) || /^[\t\r\n]/.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export default function AdminPayments() {
  const { loading } = useAdminAuth();
  const { language, money } = useCustomerPreferences();
  const t = key => paymentLabel(language, key);
  const d = key => dashboardLabel(language, key);
  const label = key => ["orderNumber", "paymentId", "amount", "status"].includes(key) ? t(key) : d(key);
  const [page, setPage] = useState(0);
  const [filters, setFilters] = useState({ search: "", provider: "", status: "", channel: "", sort: "newest" });
  const [selected, setSelected] = useState(null);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [toast, setToast] = useState(null);
  const [decisionError, setDecisionError] = useState(null);
  const updateFilter = (key, value) => { setFilters(current => ({ ...current, [key]: value })); setPage(0); };
  const clearToast = useCallback(() => setToast(null), []);
  const query = useCallback(() => paymentPage(filters, page), [filters, page]);
  const { data, error, load } = useDeliveryData(query, !loading);
  const time = new Intl.DateTimeFormat(language, { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Bishkek" });
  const formatDate = value => value && Number.isFinite(+new Date(value)) ? time.format(new Date(value)) : "—";
  const all = (items, translate) => [["", d("all")], ...items.map(item => [item, translate(item)])];
  const modal = data?.payments.find(payment => payment.id === selected);
  const close = () => { if (!saving) { setSelected(null); setDecisionError(null); } };

  function rowValues(payment) {
    return [
      "#" + payment.orderId.slice(-8).toUpperCase(), payment.id, t(payment.provider) + (payment.demo ? " · DEMO" : ""),
      d(payment.channel), money(payment.amount / 100), t(payment.status), formatDate(payment.createdAt),
    ];
  }

  async function act(payment, action, transaction) {
    if (!window.confirm(t(action) + " · " + money(payment.amount / 100))) return;
    setSaving(true);
    setDecisionError(null);
    try {
      const suffix = action === "confirm" ? "/cash" : "/decision";
      await paymentRequest("/admin/" + payment.orderId + suffix, {
        method: "POST", ...(suffix === "/decision" && { body: { action, transaction } }),
      });
      setToast({ key: "saved" });
      await load();
    } catch (reason) {
      setDecisionError(["duplicate_payment_transaction", "invalid_payment_transaction"].includes(reason.code) ? reason.code : "error");
    } finally { setSaving(false); }
  }

  async function exportCsv() {
    setExporting(true);
    try {
      const rows = [fields.slice(0, -1).map(label).map(csvCell).join(",")];
      const exportedIds = new Set();
      for (let index = 0; index <= 10000; index++) {
        const result = await paymentPage({ ...filters, summary: "false" }, index);
        for (const payment of result.payments) {
          if (exportedIds.has(payment.id)) continue;
          exportedIds.add(payment.id);
          const values = rowValues(payment);
          values[4] = (payment.amount / 100).toFixed(2) + " " + payment.currency;
          rows.push(values.map(csvCell).join(","));
        }
        if (!result.next) break;
        if (index === 10000) throw new Error("Export exceeded page limit");
      }
      const url = URL.createObjectURL(new Blob(["\uFEFF", rows.join("\r\n")], { type: "text/csv;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = "smart-payments.csv";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setToast({ key: "exported" });
    } catch { setToast({ key: "error", error: true }); }
    finally { setExporting(false); }
  }

  return <AdminLayout title={"SMART PAYMENT · " + t("title")}>
    <div className="smart-dashboard">
      {error && <div className="pos-alert smart-toolbar" role="alert">{t("error")}
        <button className="pos-button pos-button--quiet" onClick={load}>{d("refresh")}</button>
      </div>}
      {!data && !error && <DashboardSkeleton label={t("loading")} />}
      {data && <PaymentAnalytics data={data} t={t} d={d} money={money} language={language} />}
      {manualPaymentsEnabled && !loading && <PaymentSettings />}
      {!loading && <section className="pos-panel">
        <div className="smart-toolbar"><h2>{t("history")}</h2>
          <button className="pos-button pos-button--quiet" onClick={exportCsv} disabled={!data?.payments.length || exporting}>{d("csv")}</button>
        </div>
        <div className="smart-controls">
          <label className="pos-field">{d("search")}<input type="search" maxLength={80} value={filters.search}
            placeholder={t("orderNumber") + " / " + t("paymentId")} onChange={event => updateFilter("search", event.target.value)} /></label>
          <DashboardSelect label={d("method")} value={filters.provider} onChange={value => updateFilter("provider", value)} options={all(methods, t)} />
          <DashboardSelect label={t("status")} value={filters.status} onChange={value => updateFilter("status", value)} options={all(statuses, t)} />
          <DashboardSelect label={d("channel")} value={filters.channel} onChange={value => updateFilter("channel", value)} options={all(channels, d)} />
          <DashboardSelect label={d("sort")} value={filters.sort} onChange={value => updateFilter("sort", value)}
            options={["newest", "oldest", "highest", "lowest"].map(key => [key, d(key)])} />
        </div>
        {data?.payments.length ? <table className="smart-table">
          <thead><tr>{fields.map(key => <th key={key} scope="col">{label(key)}</th>)}</tr></thead>
          <tbody>{data.payments.map(payment => <tr key={payment.id}>
            {rowValues(payment).map((value, index) => <td key={fields[index]} data-label={label(fields[index])}>
              {index === 5 ? <span className="smart-badge" data-tone={payment.status}>{value}</span> : <span>{value}</span>}
            </td>)}
            <td data-label={d("actions")}><button className="pos-button pos-button--quiet" onClick={() => setSelected(payment.id)}>{d("details")}</button></td>
          </tr>)}</tbody>
        </table> : data && <p>{t("empty")}</p>}
        <DashboardPages page={page} next={data?.next} setPage={setPage} label={t} disabled={saving} />
      </section>}
      {modal && <DashboardDialog title={t("details")} closeLabel={d("close")} onClose={close}>
        <dl className="smart-fields">{rowValues(modal).map((value, index) => <React.Fragment key={fields[index]}>
          <dt>{label(fields[index])}</dt><dd>{value}</dd>
        </React.Fragment>)}</dl>
        {!modal.demo && modal.orderCancelled && modal.status === "paid" && <p>{t("refundPending")}</p>}
        <h3>{t("history")}</h3>
        {modal.history.length ? <ul>{modal.history.map((entry, index) => <li key={entry.eventId ?? index}>
          {[t(entry.status), formatDate(entry.at), entry.actor, entry.bankTransaction].filter(Boolean).join(" · ")}
        </li>)}</ul> : <p>{t("empty")}</p>}
        {decisionError && <p className="pos-alert" role="alert">{t(decisionError)}</p>}
        {manualPaymentsEnabled && modal.provider === "mbank_manual" && modal.status === "review" && <form onSubmit={event => {
          event.preventDefault();
          const action = event.nativeEvent.submitter?.value || "approve";
          void act(modal, action, new FormData(event.currentTarget).get("transaction"));
        }}>
          <label className="pos-field">{t("transaction")}
            <input name="transaction" required minLength={4} maxLength={96} autoComplete="off" />
          </label>
          <div className="pos-row-actions">
            <button className="pos-button pos-button--primary" type="submit" value="approve" disabled={saving}>{t("approve")}</button>
            <button className="pos-button pos-button--quiet" type="submit" value="reject" formNoValidate disabled={saving}>{t("reject")}</button>
          </div>
        </form>}
        {modal.provider === "cash" && modal.status === "pending" &&
          <button className="pos-button pos-button--primary" disabled={saving} onClick={() => act(modal, "confirm")}>{t("confirm")}</button>}
      </DashboardDialog>}
      <DashboardToast message={toast && (toast.error ? t(toast.key) : d(toast.key))} error={toast?.error} clear={clearToast} closeLabel={d("close")} />
    </div>
  </AdminLayout>;
}
