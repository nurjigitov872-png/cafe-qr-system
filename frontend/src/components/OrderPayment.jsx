import React, { useCallback } from "react";
import { Link } from "react-router-dom";
import QRCode from "react-qr-code";
import useDeliveryData from "../pages/useDeliveryData";
import useCustomerPreferences from "../i18n/useCustomerPreferences";
import { paymentLabel } from "../i18n/payments";
import { paymentRequest } from "../services/payments";
import { demoPaymentPath } from "../config/payments";

export default function OrderPayment({ orderId, fallback, expectedProvider }) {
  const { language, money } = useCustomerPreferences();
  const t = key => paymentLabel(language, key);
  const loadPayment = useCallback(() => paymentRequest("/orders/" + orderId, { orderId }), [orderId]);
  const { data, error, load } = useDeliveryData(loadPayment, true, expectedProvider ? 5000 : 15000);
  const matches = data && (!expectedProvider || (data.provider === expectedProvider && data.demo));
  const pagePath = matches && !expectedProvider ? demoPaymentPath(orderId, data.provider) : null;

  const qrPath = matches && expectedProvider && data.qrToken ? "/payment/demo#" + data.qrToken : null;

  if (error?.status === 404 && !expectedProvider) return fallback;
  return <section className="cafe-payment-note">
    {(error || (data && !matches)) && <p role="alert">{t("error")}</p>}
    {expectedProvider && !data && !error && <p className="cafe-menu-loading" role="status"><span className="cafe-spinner" />{t("loading")}</p>}
    {matches && <>
      {qrPath && <div className="cafe-demo-qr"><QRCode value={window.location.origin + qrPath} size={208} level="M" bgColor="#FFFFFF" fgColor="#000000" title={t("scanQr")} /></div>}
      <div className="cafe-payment-state">
        <span>{t(data.provider)}{data.demo && " · DEMO"}</span>
        <strong>{t("status")} · {t(data.status)}</strong>
      </div>
      <div className="cafe-cart-total"><span>{t("amount")}</span><strong>{money(data.amount / 100)}</strong></div>
      <p><small>{t("paymentId")} · {data.id}</small></p>
      {data.demo && <p>{t("notice")}</p>}
      {!data.demo && data.orderCancelled && data.status === "paid" && <p>{t("refundPending")}</p>}
      {pagePath && <Link className="cafe-button cafe-button-outline" to={pagePath}>{t("details")}</Link>}
      {qrPath && <Link className="cafe-button cafe-button-primary" to={qrPath} referrerPolicy="no-referrer">{t("openDemo")}</Link>}
      {expectedProvider && <button className="cafe-button cafe-button-outline" onClick={load}>{t("refresh")}</button>}
    </>}
  </section>;
}
