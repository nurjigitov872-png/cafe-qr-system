import React, { useEffect, useId, useRef } from "react";
import { Activity, CircleCheck, CircleX, Clock3, FlaskConical, ListChecks, MessagesSquare, Package, PackageCheck, PackageX, Route, SearchCheck, Send, Truck, UserCheck, UserRound, Utensils } from "lucide-react";
import "../pages/smartDashboard.css";

const metricIcons = {
  paid: CircleCheck, pending: Clock3, review: SearchCheck, failed: CircleX, demo: FlaskConical,
  total: MessagesSquare, sent: Send, attempts: ListChecks,
  delivery: Truck, unassigned: Package, preparing: Utensils, en_route: Route,
  delivered: PackageCheck, cancelled: PackageX, free: UserCheck, busy: UserRound,
};

export function DashboardDialog({ title, closeLabel, onClose, children }) {
  const dialog = useRef(null);
  const titleId = useId();
  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);
  return <dialog ref={dialog} className="smart-dialog" aria-labelledby={titleId} onCancel={event => {
    event.preventDefault();
    onClose();
  }}>
    <div className="smart-toolbar">
      <h2 id={titleId}>{title}</h2>
      <button type="button" className="pos-button pos-button--quiet" onClick={onClose}>{closeLabel}</button>
    </div>
    {children}
  </dialog>;
}

export function DashboardMetrics({ metrics }) {
  return <div className="smart-metrics">
    {metrics.map(({ label, value, amount, tone }) => {
      const Icon = metricIcons[tone] ?? Activity;
      return <article key={label} className="pos-panel smart-metric" data-tone={tone}>
        <span className="smart-metric-icon"><Icon size={19} aria-hidden="true" /></span>
        <h2>{label}</h2>
        <strong>{value}</strong>
        {amount != null && <span className="smart-metric-amount">{amount}</span>}
      </article>;
    })}
  </div>;
}

export function DashboardSelect({ label, value, onChange, options }) {
  return <label className="pos-field">{label}
    <select value={value} onChange={event => onChange(event.target.value)}>
      {options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
    </select>
  </label>;
}

export function DashboardPages({ page, next, setPage, label, disabled }) {
  return <div className="pos-row-actions">
    <button className="pos-button pos-button--quiet" disabled={!page || disabled} onClick={() => setPage(page - 1)}>{label("previous")}</button>
    <span>{page + 1}</span>
    <button className="pos-button pos-button--quiet" disabled={!next || page >= 10000 || disabled} onClick={() => setPage(page + 1)}>{label("next")}</button>
  </div>;
}

export function DashboardSkeleton({ label }) {
  return <div className="smart-metrics" role="status" aria-label={label}>
    {[0, 1, 2, 3, 4].map(key => <div key={key} className="smart-skeleton" aria-hidden="true" />)}
  </div>;
}

export function DashboardToast({ message, error, clear, closeLabel }) {
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(clear, 4500);
    return () => clearTimeout(timer);
  }, [message, clear]);
  if (!message) return null;
  return <div className="pos-panel smart-toast smart-toolbar" role={error ? "alert" : "status"}>
    {message}<button type="button" className="pos-button pos-button--quiet" onClick={clear}>{closeLabel}</button>
  </div>;
}
