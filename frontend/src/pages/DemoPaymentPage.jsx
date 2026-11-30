import React from "react";
import { Link, useParams } from "react-router-dom";
import { CafeFrame } from "../components/CustomerUI";
import OrderPayment from "../components/OrderPayment";
import useCustomerPreferences from "../i18n/useCustomerPreferences";
import { paymentLabel } from "../i18n/payments";

export default function DemoPaymentPage({ provider }) {
  const { orderId } = useParams();
  const { language } = useCustomerPreferences();
  return <CafeFrame>
    <section className="cafe-result-card cafe-tracking">
      <h1>{paymentLabel(language, provider)} · DEMO</h1>
      <OrderPayment key={orderId} orderId={orderId} expectedProvider={provider} />
      <div className="cafe-result-actions">
        <Link className="cafe-button cafe-button-primary" to={"/my-order/" + orderId}>{paymentLabel(language, "order")}</Link>
      </div>
    </section>
  </CafeFrame>;
}
