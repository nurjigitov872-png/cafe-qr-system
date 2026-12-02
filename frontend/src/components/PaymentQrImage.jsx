import React, { useEffect, useState } from "react";
import { paymentRequest } from "../services/payments";
import { paymentLabel } from "../i18n/payments";
import useCustomerPreferences from "../i18n/useCustomerPreferences";

export default function PaymentQrImage({ path, orderId, large = false, admin = false }) {
  const { language } = useCustomerPreferences();
  const [state, setState] = useState({});
  useEffect(() => {
    let mounted = true;
    let url;
    setState({});
    paymentRequest(path, { orderId, asBlob: true }).then(image => {
      if (!mounted) return;
      url = URL.createObjectURL(image);
      setState({ url });
    }).catch(() => { if (mounted) setState({ error: true }); });
    return () => {
      mounted = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [path, orderId]);
  if (state.error) return <p role="alert">{paymentLabel(language, "error")}</p>;
  if (!state.url) return <p role="status">{paymentLabel(language, "loading")}</p>;
  if (admin) return <div className={"smart-qr-frame" + (large ? " smart-qr-frame--large" : "")}>
    <img alt={paymentLabel(language, "manualQr")} src={state.url} />
  </div>;
  return <div className="cafe-demo-qr"><img width="208" style={{ maxWidth: "100%", height: "auto", display: "block" }}
    alt={paymentLabel(language, "manualQr")} src={state.url} /></div>;
}
