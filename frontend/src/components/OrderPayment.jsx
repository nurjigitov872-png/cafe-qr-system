import React, { useCallback, useState } from "react";
import { Link } from "react-router-dom";
import QRCode from "react-qr-code";
import useDeliveryData from "../pages/useDeliveryData";
import useCustomerPreferences from "../i18n/useCustomerPreferences";
import { paymentLabel } from "../i18n/payments";
import { paymentRequest } from "../services/payments";
import PaymentQrImage from "./PaymentQrImage";
import FinikPayment from "./FinikPayment";
import { demoPaymentPath, manualPaymentsEnabled } from "../config/payments";

export default function OrderPayment({ orderId, fallback, expectedProvider }) {
  const { language, money } = useCustomerPreferences();
  const t = key => paymentLabel(language, key);
  const loadPayment = useCallback(() => paymentRequest("/orders/" + orderId, { orderId }), [orderId]);
  const { data, error, load } = useDeliveryData(loadPayment, true, expectedProvider ? 5000 : 15000);
  const [reporting, setReporting] = useState(false);
  const [reportError, setReportError] = useState(false);
  const manual = data?.provider === "mbank_manual";
  const matches = data && (!expectedProvider || data.provider === expectedProvider || (manual && expectedProvider === "mbank"));
  const pagePath = matches && !expectedProvider ? demoPaymentPath(orderId, data.provider) : null;

  const qrPath = matches && expectedProvider && data.qrToken ? "/payment/demo#" + data.qrToken : null;

  async function report() {
    setReporting(true);
    setReportError(false);
    try { await paymentRequest("/orders/" + orderId + "/report", { method: "POST", orderId }); }
    catch { setReportError(true); }
    finally { await load(); setReporting(false); }
  }

  if (error?.status === 404 && !expectedProvider) return fallback;
  if (matches && data.provider === "finik") {
    return <FinikPayment key={data.id} orderId={orderId} data={data} language={language} money={money} refresh={load} />;
  }
  return <section className="cafe-payment-note">
    {expectedProvider && <h1>{matches ? t(data.provider) + (data.demo ? " · DEMO" : "") : t("payment")}</h1>}
    {(error || reportError || (data && !matches)) && <p role="alert">{t("error")}</p>}
    {expectedProvider && !data && !error && <p className="cafe-menu-loading" role="status"><span className="cafe-spinner" />{t("loading")}</p>}
    {matches && <>
      {manualPaymentsEnabled && manual && expectedProvider && data.qrAvailable && <PaymentQrImage path={"/orders/" + orderId + "/manual-qr"} orderId={orderId} />}
      {qrPath && <div className="cafe-demo-qr"><QRCode value={window.location.origin + qrPath} size={208} level="M" bgColor="#FFFFFF" fgColor="#000000" title={t("scanQr")} /></div>}
      <div className="cafe-payment-state">
        <span>{t(data.provider)}{data.demo && " · DEMO"}</span>
        <strong>{t("status")} · {t(data.status)}</strong>
      </div>
      <div className="cafe-cart-total"><span>{t("amount")}</span><strong>{money(data.amount / 100)}</strong></div>
      {manual && expectedProvider && <p>{t("orderNumber")} · №{orderId.slice(-6).toUpperCase()} · {t("recipient")} · {data.recipient}</p>}
      <p><small>{t("paymentId")} · {data.id}</small></p>
      {data.demo && <p>{t("notice")}</p>}
      {!data.demo && data.orderCancelled && data.status === "paid" && <p>{t("refundPending")}</p>}
      {manualPaymentsEnabled && manual && expectedProvider && data.qrAvailable && <>
        <p>{t("manualInstructions")}</p>
        <button className="cafe-button cafe-button-primary" disabled={reporting} onClick={report}>{t("reportPaid")}</button>
      </>}
      {pagePath && <Link className="cafe-button cafe-button-outline" to={pagePath}>{t("details")}</Link>}
      {qrPath && <Link className="cafe-button cafe-button-primary" to={qrPath} referrerPolicy="no-referrer">{t("openDemo")}</Link>}
      {expectedProvider && <button className="cafe-button cafe-button-outline" onClick={load}>{t("refresh")}</button>}
    </>}
  </section>;
}
