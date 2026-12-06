import { useCallback, useState } from "react";
import AdminLayout from "../components/AdminLayout";
import useDeliveryData from "./useDeliveryData";
import { paymentRequest } from "../services/payments";
import useCustomerPreferences from "../i18n/useCustomerPreferences";
import { betaPaymentUrl } from "../utils/finikPayment.mjs";
import "./smartDashboard.css";

const endpoint = "/admin/integrations";
const defaults = {
  FINIK_API_URL: "https://beta.api.acquiring.averspay.kg",
  FINIK_CREATE_API_MODE: "web_sdk",
  FINIK_PLATFORM_MANAGED_MERCHANTS: "false",
  FINIK_WEBHOOK_SIGNATURE_HEADER: "signature",
};

export default function AdminPaymentIntegrations() {
  const { money } = useCustomerPreferences();
  const [page, setPage] = useState(0);
  const loader = useCallback(() => paymentRequest(endpoint + "?page=" + page), [page]);
  const { data, error, load } = useDeliveryData(loader, true, 15000);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [testUrl, setTestUrl] = useState("");
  async function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const inputs = new FormData(form);
    const action = event.nativeEvent.submitter?.value;
    const password = inputs.get("password");
    if (!password || busy) return;
    setBusy(true);
    setNotice("");
    setTestUrl("");
    try {
      if (action === "save") {
        const pem = inputs.get("privateKey");
        if (!pem?.size || pem.size > 8192) throw new Error("Upload an RSA PEM file up to 8 KB");
        const credentials = Object.fromEntries(Object.keys(defaults).map(key => [key, inputs.get(key)]));
        credentials.FINIK_ACCOUNT_ID = inputs.get("FINIK_ACCOUNT_ID")?.trim();
        credentials.FINIK_API_KEY = inputs.get("FINIK_API_KEY")?.trim();
        credentials.FINIK_PRIVATE_PEM = await pem.text();
        await paymentRequest(endpoint + "/credentials", { method: "PUT", body: { password, credentials } });
        setNotice("Beta credentials saved. Checkout is disabled until enabled.");
      } else if (action === "test") {
        const result = await paymentRequest(endpoint + "/test", { method: "POST", body: { password } });
        const link = betaPaymentUrl(result.url);
        if (!link) throw new Error("Invalid Beta URL");
        setTestUrl(link);
        setNotice("Finik accepted a 1 KGS Beta payment request.");
      } else {
        await paymentRequest(endpoint + "/enabled", { method: "PUT", body: { password, enabled: !data.enabled } });
        setNotice(data.enabled ? "Finik checkout disabled." : "Finik Beta checkout enabled.");
      }
      await load();
    } catch (reason) {
      setNotice(reason.status === 403 ? "Super Admin reauthorization failed."
        : reason.status === 429 ? "Wait before trying again." : "The Finik operation could not be completed.");
    } finally {
      form.reset();
      setBusy(false);
    }
  }

  return <AdminLayout title="Finik payment integrations" subtitle="Beta">
    {error && <p role="alert">{error.status === 403 ? "Super Admin access required." : "Finik staging configuration is unavailable."}</p>}
    {data && <div className="smart-dashboard">
      <section className="pos-panel">
        <div className="pos-panel-heading"><h2>Finik Web SDK</h2><strong>{data.enabled ? "Enabled" : "Disabled"}</strong></div>
        <form onSubmit={submit}>
          <fieldset disabled={busy}>
            <div className="smart-controls">
              <label>FINIK_ACCOUNT_ID <input name="FINIK_ACCOUNT_ID" autoComplete="off" /></label>
              <label>FINIK_API_KEY <input name="FINIK_API_KEY" type="password" autoComplete="off" /></label>
              {Object.entries(defaults).map(([key, value]) => <label key={key}>{key}
                <select name={key} defaultValue={data.options?.[key] || value}><option value={value}>{value}</option></select>
              </label>)}
              <label>RSA Private Key PEM <input name="privateKey" type="file" accept=".pem" /></label>
              <label>Super Admin password <input name="password" type="password" required autoComplete="current-password" /></label>
            </div>
            <div className="pos-kitchen-actions">
              <button className="pos-button pos-button--primary" value="save">Save credentials</button>
              <button className="pos-button" value="test" disabled={!data.configured}>Check connection and create test payment</button>
              <button className="pos-button" value="toggle" disabled={!data.configured}>{data.enabled ? "Disable" : "Enable"}</button>
            </div>
          </fieldset>
        </form>
        {notice && <p role="status">{notice}</p>}
        {testUrl && <a className="pos-button" href={testUrl} target="_blank" rel="noopener noreferrer">Open Beta test payment</a>}
      </section>
      <section className="pos-panel"><h2>Beta payment statistics</h2>
        <table className="smart-table"><thead><tr><th>Status</th><th>Orders</th><th>Test amount</th></tr></thead>
          <tbody>{data.totals.map(row => <tr key={row._id}><td>{row._id}</td><td>{row.count}</td><td>{money(row.amount / 100)}</td></tr>)}</tbody>
        </table>
      </section>
      {[["Awaiting payment", order => order.payment.status === "pending"], ["Paid orders", order => order.payment.status === "paid"],
        ["Expired and unsuccessful payments", order => !["pending", "paid"].includes(order.payment.status)]].map(([title, filter]) =>
        <section className="pos-panel" key={title}><h2>{title}</h2>
          <table className="smart-table"><thead><tr><th>Order</th><th>Channel</th><th>Payment ID</th><th>Amount</th><th>Status</th></tr></thead>
            <tbody>{data.orders.filter(filter).map(order => <tr key={order._id}><td>{order._id}</td><td>{order.channel || "QR"}</td>
              <td>{order.payment.id}</td><td>{money(order.payment.amount / 100)}</td><td>{order.payment.status}</td></tr>)}</tbody>
          </table>
        </section>)}
      {[["Webhook and transaction history", row => !["late", "needs_review"].includes(row.outcome)],
        ["Late payments and exceptions", row => ["late", "needs_review"].includes(row.outcome)]].map(([title, filter]) =>
        <section className="pos-panel" key={title}><h2>{title}</h2>
          <table className="smart-table"><thead><tr><th>Received</th><th>Transaction ID</th><th>Payment ID</th><th>Amount</th><th>Result</th></tr></thead>
            <tbody>{data.events.filter(filter).map(row => <tr key={row._id}><td>{new Date(row.receivedAt).toLocaleString()}</td>
              <td>{row._id}</td><td>{row.paymentId}</td><td>{money(row.amount / 100)}</td><td>{row.outcome}</td></tr>)}</tbody>
          </table>
        </section>)}
      <div className="pos-kitchen-actions" aria-label="Payment history pages">
        <button className="pos-button" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
        <span>Page {page + 1}</span>
        <button className="pos-button" disabled={!data.next || page >= 2000} onClick={() => setPage(page + 1)}>Next</button>
      </div>
    </div>}
  </AdminLayout>;
}
