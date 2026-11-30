import React, { useCallback, useState } from "react";
import AdminLayout from "../components/AdminLayout";
import { API } from "../config/connections";
import { authHeaders } from "../services/api";
import useCustomerPreferences from "../i18n/useCustomerPreferences";
import { paymentLabel } from "../i18n/payments";
import { smartTelegramLabel } from "../i18n/smartTelegram";
import useAdminAuth from "./useAdminAuth";
import useDeliveryData from "./useDeliveryData";

export default function AdminSmartTelegram() {
  const { loading } = useAdminAuth();
  const { language } = useCustomerPreferences();
  const t = key => smartTelegramLabel(language, key);
  const [page, setPage] = useState(0);
  const [issues, setIssues] = useState(false);
  const query = useCallback(async () => {
    const response = await fetch(API + "/smart-telegram/admin?page=" + page + "&issues=" + issues, {
      headers: authHeaders(), cache: "no-store", redirect: "error",
    });
    if (!response.ok) {
      const error = new Error("Telegram history request failed");
      error.status = response.status;
      throw error;
    }
    return response.json();
  }, [page, issues]);
  const { data, error } = useDeliveryData(query, !loading);
  const formatDate = value => new Intl.DateTimeFormat(language, {
    dateStyle: "short", timeStyle: "short", timeZone: "Asia/Bishkek",
  }).format(new Date(value));

  return <AdminLayout title="Telegram">
    {error && <p className="pos-alert" role="alert">{t("error")}</p>}
    <section className="pos-panel">
      <label className="pos-field"><input type="checkbox" checked={issues} onChange={event => {
        setIssues(event.target.checked);
        setPage(0);
      }} /> {t("issues")}</label>
      {data?.notifications.map(entry => <article className="pos-product-row" key={entry._id}>
        <div className="pos-product-info">
          <strong>{t(entry.kind || "unknown")}{entry.entityId && " · #" + entry.entityId.slice(-8)}{entry.demo && " · DEMO"}</strong>
          <p>{t(entry.state)} · {formatDate(entry.updatedAt || entry.createdAt)}</p>
          <p>{t("attempts")} · {entry.attempts ?? "—"}{entry.reason && entry.reason !== "unconfirmed" && " · " + t(entry.reason)}</p>
          {entry.state === "retrying" && entry.nextAttemptAt && <p>{t("nextAttempt")} · {formatDate(entry.nextAttemptAt)}</p>}
        </div>
      </article>)}
      {data && !data.notifications.length && <p>{t("empty")}</p>}
      <div className="pos-row-actions">
        <button className="pos-button pos-button--quiet" disabled={!page} onClick={() => setPage(page - 1)}>{paymentLabel(language, "previous")}</button>
        <button className="pos-button pos-button--quiet" disabled={!data?.next} onClick={() => setPage(page + 1)}>{paymentLabel(language, "next")}</button>
      </div>
    </section>
  </AdminLayout>;
}
