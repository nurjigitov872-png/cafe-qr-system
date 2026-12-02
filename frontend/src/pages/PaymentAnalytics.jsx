import React, { useState } from "react";
import { DashboardMetrics } from "../components/DashboardControls";

const dayMs = 86400000;
const bishkekOffset = 6 * 3600000;

export default function PaymentAnalytics({ data, t, d, money, language }) {
  const [days, setDays] = useState(7);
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
              aria-pressed={period === days} onClick={() => setDays(period)}>{d(period === 7 ? "week" : "month")}</button>
          )}</div>
        </div>
        {points.some(point => point.some(Boolean)) ? <>
          <div className="smart-chart" role="list" aria-label={d("trend")}>
            {dates.map((date, index) => {
              const label = dateLabel.format(new Date(date)) + " · " + t("actualStatistics") + " " + money(points[index][0] / 100) + " · DEMO " + money(points[index][1] / 100);
              return <div key={date} className="smart-chart-day" role="listitem" aria-label={label} title={label}>
                {points[index].map((amount, series) => <i key={series} style={{ "--bar": 100 * amount / max + "%" }} />)}
              </div>;
            })}
          </div>
          <div className="smart-toolbar"><small>{dateLabel.format(new Date(dates[0]))}</small><small>{dateLabel.format(new Date(dates.at(-1)))}</small></div>
          <div className="pos-row-actions"><small className="smart-series-label">{t("actualStatistics")}</small><small className="smart-series-label">DEMO</small></div>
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
