import React, { useCallback, useState } from "react";
import { useLocation } from "react-router-dom";
import { CafeFrame } from "../components/CustomerUI";
import useCustomerPreferences from "../i18n/useCustomerPreferences";
import { paymentLabel } from "../i18n/payments";
import { paymentRequest } from "../services/payments";
import useDeliveryData from "./useDeliveryData";

const tokenPattern = /^[a-f0-9-]{36}\.[A-Za-z0-9_-]{43}$/;

function DemoQrPayment({ token }) {
  const { language, money } = useCustomerPreferences();
  const t = key => paymentLabel(language, key);
  const [settled, setSettled] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [failure, setFailure] = useState(null);
  const valid = tokenPattern.test(token);
  const load = useCallback(() => paymentRequest("/demo/qr", { qrToken: token }), [token]);
  const { data, error } = useDeliveryData(load, valid && !settled, 5000);
  const payment = settled || data;
  const problem = failure || error;
  const unavailable = !valid || [401, 404, 410].includes(problem?.status);

  async function confirm() {
    if (submitting || settled || unavailable) return;
    setFailure(null);
    setSubmitting(true);
    try { setSettled(await paymentRequest("/demo/qr", { method: "POST", qrToken: token })); }
    catch (reason) { setFailure(reason); }
    finally { setSubmitting(false); }
  }

  return <CafeFrame>
    <section className="cafe-result-card cafe-tracking">
      <h1>{payment ? t(payment.provider) + " · DEMO" : t("payment") + " · DEMO"}</h1>
      <p>{t("notice")}</p>
      {unavailable ? <p role="alert">{t("qrUnavailable")}</p> : <>
        {problem && <p role="alert">{t("error")}</p>}
        {!payment && !problem && <p className="cafe-menu-loading" role="status"><span className="cafe-spinner" />{t("loading")}</p>}
        {payment && <>
          <div className="cafe-cart-total"><span>{t("amount")}</span><strong>{money(payment.amount / 100)}</strong></div>
          <p><small>{t("paymentId")} · {payment.id}</small></p>
          <p role="status">{t("status")} · {t(payment.status)}</p>
          {settled ? <p role="status">{t("demoConfirmed")}</p>
            : <button className="cafe-button cafe-button-primary" disabled={submitting} onClick={confirm}>{t("confirmDemo")}</button>}
        </>}
      </>}
    </section>
  </CafeFrame>;
}

export default function DemoQrPaymentPage() {
  const token = useLocation().hash.slice(1);
  return <DemoQrPayment key={token} token={token} />;
}
