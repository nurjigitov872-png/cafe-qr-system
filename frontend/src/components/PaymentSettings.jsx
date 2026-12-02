import React, { useCallback, useEffect, useState } from "react";
import { QrCode, ScanLine } from "lucide-react";
import { DashboardDialog, DashboardToast } from "./DashboardControls";
import { dashboardLabel } from "../i18n/dashboard";
import PaymentQrImage from "./PaymentQrImage";
import useCustomerPreferences from "../i18n/useCustomerPreferences";
import { paymentLabel } from "../i18n/payments";
import { paymentRequest } from "../services/payments";

const path = "/admin/settings";
const knownErrors = ["payment_qr_required", "invalid_payment_image"];

export default function PaymentSettings() {
  const { language } = useCustomerPreferences();
  const t = key => paymentLabel(language, key);
  const d = key => dashboardLabel(language, key);
  const [zoom, setZoom] = useState(false);
  const [saved, setSaved] = useState(false);
  const clearSaved = useCallback(() => setSaved(false), []);
  const [settings, setSettings] = useState(null);
  const [draft, setDraft] = useState({ mode: "demo", recipient: "" });
  const [imageVersion, setImageVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => {
    let mounted = true;
    paymentRequest(path).then(data => {
      if (mounted) {
        setSettings(data);
        setDraft({ mode: data.mode, recipient: data.recipient });
      }
    }).catch(() => { if (mounted) setError("error"); });
    return () => { mounted = false; };
  }, []);

  async function update(suffix, method, body) {
    setError(null);
    setBusy(true);
    try {
      const data = await paymentRequest(path + suffix, { method, body });
      setSettings(data);
      if (suffix) {
        setDraft(current => ({ ...current, mode: data.mode }));
        setImageVersion(version => version + 1);
      } else setDraft({ mode: data.mode, recipient: data.recipient });
      setSaved(true);
    } catch (reason) {
      setError(knownErrors.includes(reason.code) ? reason.code : "error");
    } finally { setBusy(false); }
  }

  return <section className="pos-panel smart-settings-card">
    <header className="smart-settings-heading">
      <span className="smart-metric-icon"><QrCode size={20} aria-hidden="true" /></span>
      <div><h2>{t("settings")}</h2><small>{t("manualQr")}</small></div>
    </header>
    {error && <p className="pos-alert" role="alert">{t(error)}</p>}
    {!settings && !error && <div className="smart-skeleton" role="status" aria-label={t("loading")} />}
    {settings && <div className="smart-settings">
      <div className="smart-qr-controls">
        {settings.hasQr && <div className="smart-qr-preview">
          <PaymentQrImage key={imageVersion} path={path + "/image"} admin />
          <button type="button" className="pos-button pos-button--quiet" disabled={busy} onClick={() => setZoom(true)}><ScanLine size={16} aria-hidden="true" /> {d("zoom")}</button>
        </div>}
        <div className="pos-row-actions">
          <label className="pos-field">{settings.hasQr ? d("replace") : t("upload")}
            <input type="file" accept="image/png,image/jpeg" disabled={busy} onChange={event => {
              const image = event.target.files?.[0];
              event.target.value = "";
              if (image && image.size <= 512 * 1024) void update("/image", "PUT", image);
              else if (image) setError("invalid_payment_image");
            }} />
          </label>
          {settings.hasQr && <button className="pos-button pos-button--quiet" disabled={busy} onClick={() => {
            if (window.confirm(t("removeQr"))) void update("/image", "DELETE");
          }}>{t("removeQr")}</button>}
        </div>
      </div>
      <form onSubmit={event => {
        event.preventDefault();
        void update("", "PUT", draft);
      }}>
        <label className="pos-field">{t("recipient")}<input value={draft.recipient} maxLength={100}
          required={draft.mode === "manual"} onChange={event => setDraft({ ...draft, recipient: event.target.value })} /></label>
        <label className="pos-field">{t("mode")}<select value={draft.mode} onChange={event => setDraft({ ...draft, mode: event.target.value })}>
          <option value="demo">DEMO</option>
          <option value="manual" disabled={!settings.hasQr}>{t("manual")}</option>
          <option value="bank_api" disabled>{t("bankApiDisabled")}</option>
        </select></label>
        <button className="pos-button pos-button--primary" disabled={busy}>{t("saveSettings")}</button>
      </form>
    </div>}
    {zoom && settings?.hasQr && <DashboardDialog title={t("manualQr")} closeLabel={d("close")} onClose={() => setZoom(false)}>
      <PaymentQrImage path={path + "/image"} admin large />
    </DashboardDialog>}
    <DashboardToast message={saved && d("saved")} clear={clearSaved} closeLabel={d("close")} />
  </section>;
}
