import React, { useState } from "react";
import { DashboardMetrics } from "../components/DashboardControls";

const dayMs = 86400000;
const bishkekOffset = 6 * 3600000;

export default function PaymentAnalytics({ data, t, d, money, language }) {
  const [days, setDays] = useState(7);
  const [selectedDate, setSelectedDate] = useState(null);
  const [hoveredDate, setHoveredDate] = useState(null);
  const summarize = predicate => data.totals.filter(predicate).reduce((sum, bucket) => ({
    count: sum.count + bucket.count, amount: sum.amount + bucket.amount,
  }), { count: 0, amount: 0 });
  const actual = summarize(bucket => !bucket.demo && bucket._id.status === "paid");
  const demo = summarize(bucket => bucket.demo && bucket._id.status === "paid");
  const metrics = [
    { label: t("actualStatistics") + " · " + t("paid"), value: actual.count, amount: money(actual.amount / 100), tone: "paid" },
    ...["pending", "review", "failed"].map(status => ({
      label: t(status), value: summarize(bucket => !bucket.demo && bucket._id.status === status).count, tone: status,
    })),
    { label: t("demoStatistics"), value: summarize(bucket => bucket.demo).count, amount: t("paid") + " · " + money(demo.amount / 100), tone: "demo" },
  ];
  const daily = new Map();
  for (const bucket of data.daily ?? []) {
    const values = daily.get(bucket._id.day) ?? [0, 0];
    values[Number(bucket.demo)] += bucket.amount;
    daily.set(bucket._id.day, values);
  }
  const now = Date.now() + bishkekOffset;
  const dates = Array.from({ length: days }, (_, index) => new Date(now - (days - 1 - index) * dayMs).toISOString().slice(0, 10));
  const points = dates.map(date => daily.get(date) ?? [0, 0]);
  const max = Math.max(...points.flat(), 1);
  const activeDate = [hoveredDate, selectedDate].find(date => dates.includes(date)) ?? dates.at(-1);
  const activePoint = daily.get(activeDate) ?? [0, 0];
  const dateLabel = new Intl.DateTimeFormat(language, { day: "numeric", month: "short", timeZone: "UTC" });
  const methods = [["mbank", ["mbank", "mbank_manual"]], ["bank_qr", ["bank_qr"]], ["cash", ["cash"]]].map(([key, providers]) => ({
    key, ...summarize(bucket => providers.includes(bucket._id.provider)),
  }));
  const methodTotal = methods.reduce((sum, method) => sum + method.count, 0);
  return <>
    <DashboardMetrics metrics={metrics} />
    <div className="smart-columns">
      <section className="pos-panel">
        <div className="smart-toolbar"><h2>{d("trend")}</h2>
          <div className="pos-row-actions">{[7, 30].map(period =>
            <button key={period} className={"pos-button " + (period === days ? "pos-button--primary" : "pos-button--quiet")}
              aria-pressed={period === days} onClick={() => { setDays(period); setSelectedDate(null); setHoveredDate(null); }}>{d(period === 7 ? "week" : "month")}</button>
          )}</div>
        </div>
        {points.some(point => point.some(Boolean)) ? <>
          <div className="smart-chart-readout" data-chart-tooltip>
            <time dateTime={activeDate}>{dateLabel.format(new Date(activeDate))}</time>
            <span className="smart-series-label">{t("actualStatistics")} <strong>{money(activePoint[0] / 100)}</strong></span>
            <span className="smart-series-label">DEMO <strong>{money(activePoint[1] / 100)}</strong></span>
          </div>
          <div className="smart-chart-layout">
            <div className="smart-chart-scale" aria-hidden="true"><span>{money(max / 100)}</span><span>{money(0)}</span></div>
            <div className="smart-chart" role="group" aria-label={d("trend")} onPointerLeave={() => setHoveredDate(null)}>
              {dates.map((date, index) => {
                const label = dateLabel.format(new Date(date)) + " · " + t("actualStatistics") + " " + money(points[index][0] / 100) + " · DEMO " + money(points[index][1] / 100);
                return <button type="button" key={date} className="smart-chart-day" aria-label={label} aria-pressed={date === activeDate}
                  onPointerEnter={() => setHoveredDate(date)} onFocus={() => setHoveredDate(date)}
                  onBlur={() => setHoveredDate(null)} onClick={() => setSelectedDate(date)}>
                  {points[index].map((amount, series) => <i key={series} aria-hidden="true" style={{ "--bar": 100 * amount / max + "%" }} />)}
                </button>;
              })}
            </div>
          </div>
          <div className="smart-toolbar smart-chart-dates">{[dates[0], dates[Math.floor(dates.length / 2)], dates.at(-1)].map(date =>
            <time key={date} dateTime={date}>{dateLabel.format(new Date(date))}</time>)}</div>
        </> : <p>{t("empty")}</p>}
      </section>
      <section className="pos-panel">
        <h2>{d("method")}</h2>
        {methodTotal ? methods.map(method => <div key={method.key} className="smart-method">
          <div className="smart-toolbar"><span>{t(method.key)}</span><strong>{method.count}</strong></div>
          <progress aria-label={t(method.key)} value={method.count} max={methodTotal} />
        </div>) : <p>{t("empty")}</p>}
      </section>
    </div>
  </>;
}
