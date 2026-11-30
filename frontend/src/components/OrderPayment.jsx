import React, { useCallback, useState } from "react";
import useDeliveryData from "../pages/useDeliveryData";
import useCustomerPreferences from "../i18n/useCustomerPreferences";
import { paymentLabel } from "../i18n/payments";
import { paymentRequest } from "../services/payments";

export default function OrderPayment({ orderId, fallback }) {
  const { language, money } = useCustomerPreferences();
  const t = key => paymentLabel(language, key);
  const path = "/orders/" + orderId;
  const loadPayment = useCallback(() => paymentRequest(path, { orderId }), [path, orderId]);
  const { data, error, load } = useDeliveryData(loadPayment);
  const [provider, setProvider] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);

  if (error?.status === 404) return fallback;
  async function submit(event) {
    event.preventDefault();
    setSaveError(false);
    setSaving(true);
    try {
      await paymentRequest(path + "/provider", { orderId, method: "PUT", body: { provider } });
    } catch {
      setSaveError(true);
    } finally {
      await load();
      setSaving(false);
    }
  }

  return <section className="cafe-payment-note">
    {(error || saveError) && <p role="alert">{t("error")}</p>}
    {data && <>
      <p><strong>{t("payment")}</strong> · {t(data.provider)} · {t(data.status)} · {money(data.amount / 100)}</p>
      <p><small>{data.id}</small></p>
      {data.demo && <p>{t("notice")}</p>}
      {!data.demo && data.orderCancelled && data.status === "paid" && <p>{t("refundPending")}</p>}
      {data.status === "pending" && data.provider === "cash" && <form onSubmit={submit}>
        <label className="cafe-option">{t("choose")}
          <select value={provider} required disabled={saving} onChange={event => setProvider(event.target.value)}>
            <option value="">—</option>
            {["mbank", "o_dengi", "bank_qr"].map(key => <option key={key} value={key}>{t(key)} · DEMO</option>)}
          </select>
        </label>
        <button className="cafe-button cafe-button-outline" disabled={saving || !provider}>{t("save")}</button>
      </form>}
    </>}
  </section>;
}
