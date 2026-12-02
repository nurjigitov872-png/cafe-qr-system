import React, { useCallback, useEffect, useState } from "react";
import { Bike, ClipboardList, History, House, LocateFixed, LogOut, Moon, PackageCheck, PackageX, Sun, UserRound } from "lucide-react";
import { deliveryGpsEnabled } from "../config/delivery";
import { LANGUAGES } from "../i18n/customer";
import { courierLabel } from "../i18n/courier";
import { dashboardLabel } from "../i18n/dashboard";
import { paymentLabel } from "../i18n/payments";
import useCustomerPreferences from "../i18n/useCustomerPreferences";
import { deliveryRequest } from "../services/delivery";
import CourierHistory from "./CourierHistory";
import CourierOrderCard from "./CourierOrderCard";
import CourierTracking from "./CourierTracking";
import useCourierGps from "./useCourierGps";
import useDeliveryData from "./useDeliveryData";
import "./courierDashboard.css";

const sessionKey = "cafe_courier_token";
const themeKey = "cafe_courier_theme";
const navigation = [["home", House], ["orders", ClipboardList], ["gps", LocateFixed], ["history", History], ["profile", UserRound]];

function sessionToken() {
  try { return sessionStorage.getItem(sessionKey) || ""; } catch { return ""; }
}

function savedTheme() {
  try { return localStorage.getItem(themeKey) === "light" ? "light" : "dark"; } catch { return "dark"; }
}

function CourierMetrics({ data, t }) {
  return <div className="courier-metrics">
    {[
      ["active", data.activeCount, ClipboardList, "warning"],
      ["todayDelivered", data.todayDelivered, Bike, "blue"],
      ["delivered", data.delivered, PackageCheck, "positive"],
      ["cancelled", data.cancelled, PackageX, "danger"],
    ].map(([label, value, Icon, tone]) => <article key={label} className="courier-panel courier-metric" data-tone={tone}>
      <span className="courier-icon"><Icon size={20} aria-hidden="true" /></span><h2>{t(label)}</h2><strong>{value}</strong>
    </article>)}
  </div>;
}

export default function CourierPage() {
  const { language, money, setLanguage } = useCustomerPreferences();
  const t = key => courierLabel(language, key);
  const d = key => dashboardLabel(language, key);
  const p = key => paymentLabel(language, key);
  const [token, setToken] = useState(sessionToken);
  const [theme, setTheme] = useState(savedTheme);
  const [tab, setTab] = useState("home");
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [sharing, setSharing] = useState(null);
  const loader = useCallback(() => deliveryRequest("/courier/orders?view=dashboard", { token }), [token]);
  const { data, error: loadError, load } = useDeliveryData(loader, Boolean(token));
  const active = data?.orders ?? [];
  const enRoute = active.find(order => order.deliveryState === "en_route");
  const gpsEnabled = deliveryGpsEnabled && data?.gpsEnabled;
  const shareId = gpsEnabled && enRoute && sharing === enRoute._id ? sharing : null;

  const logout = useCallback((reason = "") => {
    setToken("");
    setSharing(null);
    setActionError(null);
    setTab("home");
    setError(reason);
    try { sessionStorage.removeItem(sessionKey); } catch { /* Session remains in memory. */ }
  }, []);
  const sessionEnded = useCallback(() => logout("sessionEnded"), [logout]);
  const gpsError = useCourierGps(shareId, token, load, sessionEnded);
  useEffect(() => { if (gpsError === "gpsDenied") setSharing(null); }, [gpsError]);
  useEffect(() => {
    if ([401, 403].includes(loadError?.status)) sessionEnded();
  }, [loadError, sessionEnded]);
  useEffect(() => {
    if (data && sharing && (!gpsEnabled || sharing !== enRoute?._id)) setSharing(null);
  }, [data, sharing, gpsEnabled, enRoute?._id]);

  function changeTheme() {
    const value = theme === "dark" ? "light" : "dark";
    setTheme(value);
    try { localStorage.setItem(themeKey, value); } catch { /* Theme remains in memory. */ }
  }

  async function login(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    const fields = new FormData(event.currentTarget);
    try {
      const result = await deliveryRequest("/courier/login", {
        method: "POST", body: { username: fields.get("username"), password: fields.get("password") },
      });
      try { sessionStorage.setItem(sessionKey, result.token); } catch { /* Token remains in memory. */ }
      setToken(result.token);
    } catch (reason) {
      setError(reason.status === 429 ? "lock" : reason.status === 401 ? "signInError" : "error");
    } finally { setBusy(false); }
  }

  async function change(order, state, code) {
    if (busy) return;
    setBusy(true);
    setActionError(null);
    try {
      await deliveryRequest("/courier/orders/" + order._id + "/state", {
        method: "PATCH", token, body: { state, ...(code && { code }) },
      });
      if (state === "delivered") setSharing(null);
      await load();
    } catch (reason) {
      if ([401, 403].includes(reason.status)) sessionEnded();
      else {
        const key = ["invalid_code", "code_locked"].includes(reason.code) ? reason.code : "error";
        setActionError({ id: order._id, key });
        if (reason.status === 409 && key === "error") await load();
      }
    } finally { setBusy(false); }
  }

  const navigate = value => {
    setTab(value);
    window.scrollTo({ top: 0 });
  };
  const presence = data ? (!data.active ? "disabled" : data.activeCount ? "busy" : "free") : null;
  const presenceTone = presence === "busy" ? "warning" : presence === "free" ? "positive" : "neutral";
  const themeButton = <button type="button" className="courier-button" onClick={changeTheme} aria-label={t("theme") + " · " + t(theme === "dark" ? "light" : "dark")}>
    {theme === "dark" ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}
    {t(theme === "dark" ? "light" : "dark")}
  </button>;
  const languageField = <label>{t("language")}<select value={language} onChange={event => setLanguage(event.target.value)}>
    {LANGUAGES.map(option => <option key={option.code} value={option.code}>{option.label ?? option.code.toUpperCase()}</option>)}
  </select></label>;

  return <div className="courier-shell" data-theme={theme}>
    <header className="courier-header">
      <div className="courier-frame courier-row">
        <div className="courier-brand"><span className="courier-icon"><Bike size={23} aria-hidden="true" /></span><div><strong>SMART CAFÉ</strong><small>SMART COURIER</small></div></div>
        {themeButton}
      </div>
    </header>
    <main className="courier-frame courier-main">
      {!token ? <section className="courier-panel courier-login">
        <h1>{t("courier")}</h1>
        {error && <p className="courier-alert" role="alert">{t(error)}</p>}
        <form onSubmit={login}>
          <label>{t("username")}<input name="username" autoComplete="username" required maxLength={40} /></label>
          <label>{t("password")}<input name="password" type="password" autoComplete="current-password" required /></label>
          <button className="courier-button courier-button--primary" disabled={busy}>{t("signIn")}</button>
        </form>
        {languageField}
      </section> : <>
        <h1>{tab === "gps" ? "GPS" : t(tab)}</h1>
        {loadError && <div className="courier-row courier-alert" role="alert">{t("error")}
          <button className="courier-button" onClick={load}>{d("refresh")}</button>
        </div>}
        {!data && !loadError && tab !== "history" && <div className="courier-metrics" role="status" aria-label={t("loading")}>
          {[0, 1, 2, 3].map(item => <div className="courier-skeleton" key={item} />)}
        </div>}
        {tab === "home" && data && <>
          <section className="courier-panel courier-hero">
            <div className="courier-row">
              <div className="courier-profile"><span className="courier-icon"><UserRound size={25} aria-hidden="true" /></span><div><small>{t("courier")}</small><h2>{data.name}</h2></div></div>
              <span className="courier-badge" data-tone={presenceTone}>{t(presence)}</span>
            </div>
          </section>
          <CourierMetrics data={data} t={t} />
          <button className="courier-button courier-button--primary courier-start" onClick={() => navigate("orders")}><ClipboardList size={18} aria-hidden="true" />{t("active")}</button>
        </>}
        {tab === "orders" && data && (active.length ? active.map(order => <CourierOrderCard key={order._id} order={order}
          money={money} p={p} t={t} busy={busy} error={actionError?.id === order._id ? actionError.key : null} onChange={change} />)
          : <section className="courier-panel"><p>{t("noActive")}</p></section>)}
        {tab === "gps" && data && <CourierTracking enabled={gpsEnabled} order={enRoute ?? active[0]} token={token} sharing={Boolean(shareId)}
          setSharing={setSharing} error={gpsError} language={language} t={t} />}
        {tab === "history" && <CourierHistory token={token} onSessionEnd={sessionEnded} language={language} money={money} t={t} d={d} p={p} />}
        {tab === "profile" && <section className="courier-panel courier-profile-panel">
          {data && <div className="courier-row">
            <div className="courier-profile"><span className="courier-icon"><UserRound size={25} aria-hidden="true" /></span><h2>{data.name}</h2></div>
            <span className="courier-badge" data-tone={presenceTone}>{t(presence)}</span>
          </div>}
          {languageField}
          <button className="courier-button" disabled={busy} onClick={() => logout()}><LogOut size={18} aria-hidden="true" />{t("signOut")}</button>
        </section>}
      </>}
    </main>
    {token && <nav className="courier-nav" aria-label="SMART COURIER"><div className="courier-frame">
      {navigation.map(([key, Icon]) => <button key={key} type="button" aria-current={tab === key ? "page" : undefined} onClick={() => navigate(key)}>
        <Icon size={20} aria-hidden="true" /><span>{key === "gps" ? "GPS" : t(key)}</span>
      </button>)}
    </div></nav>}
  </div>;
}
