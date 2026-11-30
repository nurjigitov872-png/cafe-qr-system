import React, { useCallback, useState } from "react";
import AdminLayout from "../components/AdminLayout";
import useAdminAuth from "./useAdminAuth";
import useDeliveryData from "./useDeliveryData";
import useCustomerPreferences from "../i18n/useCustomerPreferences";
import { paymentLabel } from "../i18n/payments";
import PaymentSettings from "../components/PaymentSettings";
import { manualPaymentsEnabled } from "../config/payments";
import { paymentRequest } from "../services/payments";

export default function AdminPayments() {
  const { loading } = useAdminAuth();
  const { language, money } = useCustomerPreferences();
  const t = key => paymentLabel(language, key);
  const [page, setPage] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const query = useCallback(() => paymentRequest("/admin?page=" + page), [page]);
  const { data, error, load } = useDeliveryData(query, !loading);
  const formatDate = value => new Intl.DateTimeFormat(language, {
    dateStyle: "short", timeStyle: "short", timeZone: "Asia/Bishkek",
  }).format(new Date(value));

  async function confirm(payment) {
    if (!window.confirm(t("confirm") + " · " + money(payment.amount / 100))) return;
    setSaving(true);
    setSaveError(false);
    try { await paymentRequest("/admin/" + payment.orderId + "/cash", { method: "POST" }); }
    catch { setSaveError(true); }
    finally { await load(); setSaving(false); }
  }

  async function decide(event, payment) {
    event.preventDefault();
    const action = event.nativeEvent.submitter?.value || "approve";
    if (!window.confirm(t(action) + " · " + money(payment.amount / 100))) return;
    const transaction = new FormData(event.currentTarget).get("transaction");
    setSaving(true);
    setSaveError(false);
    try { await paymentRequest("/admin/" + payment.orderId + "/decision", { method: "POST", body: { action, transaction } }); }
    catch (reason) {
      setSaveError(["duplicate_payment_transaction", "invalid_payment_transaction"].includes(reason.code) ? reason.code : "error");
    }
    finally { await load(); setSaving(false); }
  }

  return <AdminLayout title={t("title")}>
    {(error || saveError) && <p className="pos-alert" role="alert">{t(typeof saveError === "string" ? saveError : "error")}</p>}
    {manualPaymentsEnabled && !loading && <PaymentSettings />}
    {data && <>
      <section className="pos-panel">
        <h2>{t("statistics")}</h2>
        {[false, true].map(demo => {
          const totals = data.totals.filter(bucket => bucket.demo === demo);
          return totals.length > 0 && <div key={String(demo)}>
            <h3>{t(demo ? "demoStatistics" : "actualStatistics")}</h3>
            {totals.map(({ _id, count, amount }) => <p key={_id.provider + _id.status}>
              {t(_id.provider)} · {t(_id.status)} · {count} · {money(amount / 100)}
            </p>)}
          </div>;
        })}
        {!data.totals.length && <p>{t("empty")}</p>}
      </section>
      <section className="pos-panel">
        <h2>{t("history")}</h2>
        {data.payments.map(payment => <article key={payment.id} className="pos-product-row">
          <div className="pos-product-info">
            <strong>{payment.id}</strong>
            <p>#{payment.orderId.slice(-8)} · {payment.channel.toUpperCase()} · {t(payment.provider)}{payment.demo && " · DEMO"}</p>
            <p>{t(payment.status)} · {money(payment.amount / 100)}</p>
            {!payment.demo && payment.orderCancelled && payment.status === "paid" && <p>{t("refundPending")}</p>}
            {payment.history.map(entry => <p key={entry.eventId ?? entry.at}>{t(entry.status)} · {formatDate(entry.at)}{entry.actor && " · " + entry.actor}{entry.bankTransaction && " · " + entry.bankTransaction}</p>)}
          </div>
          {manualPaymentsEnabled && payment.provider === "mbank_manual" && payment.status === "review" && <form onSubmit={event => decide(event, payment)}>
            <label className="pos-field">{t("transaction")}<input name="transaction" required minLength={4} maxLength={96} autoComplete="off" /></label>
            <div className="pos-row-actions">
              <button className="pos-button pos-button--primary" type="submit" value="approve" disabled={saving}>{t("approve")}</button>
              <button className="pos-button pos-button--quiet" type="submit" value="reject" formNoValidate disabled={saving}>{t("reject")}</button>
            </div>
          </form>}
          {payment.provider === "cash" && payment.status === "pending" &&
            <button className="pos-button pos-button--quiet" disabled={saving} onClick={() => confirm(payment)}>{t("confirm")}</button>}
        </article>)}
        <div className="pos-row-actions">
          <button className="pos-button pos-button--quiet" disabled={!page || saving} onClick={() => setPage(page - 1)}>{t("previous")}</button>
          <button className="pos-button pos-button--quiet" disabled={!data.next || saving} onClick={() => setPage(page + 1)}>{t("next")}</button>
        </div>
      </section>
    </>}
  </AdminLayout>;
}
