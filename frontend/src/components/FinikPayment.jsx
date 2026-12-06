import { useCallback, useEffect, useRef, useState } from "react";
import QRCode from "react-qr-code";
import { paymentRequest } from "../services/payments";
import { betaPaymentUrl } from "../utils/finikPayment.mjs";
import "./finikPayment.css";

const labels = {
  ky: ["Төлөм күтүлүүдө", "Төлөм шилтемесин алуу", "Finik аркылуу төлөө", "Тесттик төлөм ырасталды. Заказ кабыл алынды.", "Мөөнөтү бүттү. Мурунку төлөмдү текшерүү үчүн админге кайрылыңыз.", "Шилтеме ачылган жок. Ушул эле төлөмдү кайра жүктөңүз."],
  ru: ["Ожидаем оплату", "Получить ссылку", "Оплатить через Finik", "Тестовая оплата подтверждена. Заказ принят.", "Срок истёк. Обратитесь к администратору для проверки прежней оплаты.", "Ссылка недоступна. Повторите запрос для того же платежа."],
  en: ["Waiting for payment", "Get payment link", "Pay with Finik", "Test payment verified. Order accepted.", "Payment expired. Contact staff to reconcile the previous payment.", "Could not load the link. Retry the same payment."],
  tr: ["Ödeme bekleniyor", "Ödeme bağlantısı al", "Finik ile öde", "Test ödemesi doğrulandı. Sipariş kabul edildi.", "Süre doldu. Önceki ödemeyi doğrulamak için görevliye başvurun.", "Bağlantı alınamadı. Aynı ödeme için tekrar deneyin."],
};

export default function FinikPayment({ orderId, data, language, money, refresh }) {
  const [waiting, getLink, pay, accepted, expired, failed] = labels[language] || labels.ky;
  const [createdUrl, setUrl] = useState("");
  const url = betaPaymentUrl(data.url) || createdUrl;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const locked = useRef(false);
  const requested = useRef(false);
  function openPayment(event) {
    const webApp = window.Telegram?.WebApp;
    if (typeof webApp?.openLink !== "function") return;
    try {
      webApp.openLink(url);
      event.preventDefault();
    } catch { /* The browser can still follow the validated link. */ }
  }
  const loadLink = useCallback(async () => {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError(false);
    try {
      const result = await paymentRequest("/orders/" + orderId + "/finik", { orderId, method: "POST" });
      const link = betaPaymentUrl(result.url);
      if (!link) throw new Error("Invalid Finik link");
      setUrl(link);
    } catch { setError(true); }
    finally { locked.current = false; setBusy(false); await refresh(); }
  }, [orderId, refresh]);
  useEffect(() => {
    if (requested.current || url || data.status !== "pending") return;
    requested.current = true;
    void loadLink();
  }, [data.status, url, loadLink]);
  return <section className="cafe-payment-note cafe-finik-card">
    <div className="cafe-payment-state"><strong>Finik QR</strong><span>Beta</span></div>
    <div className="cafe-finik-amount">{money(data.amount / 100)}</div>
    {data.status === "paid" ? <p className="cafe-finik-success" role="status"><span aria-hidden="true">✓ </span>{accepted}</p> :
      data.status !== "pending" ? <>
        {data.retryAvailable ? <button type="button" className="cafe-button cafe-button-primary" disabled={busy} onClick={loadLink}>{getLink}</button>
          : <p role="status">{expired}</p>}
        {error && <p role="alert">{failed}</p>}
      </> : <>
        <p role="status" aria-live="polite"><span className="cafe-spinner" /> {waiting}</p>
        {url ? <>
          <div className="cafe-demo-qr"><QRCode value={url} size={196} title={pay} /></div>
          <a className="cafe-button cafe-button-primary" href={url} target="_blank" rel="noopener noreferrer" onClick={openPayment}>{pay}</a>
        </> : <button type="button" className="cafe-button cafe-button-primary" disabled={busy} onClick={loadLink}>{getLink}</button>}
        {error && <p role="alert">{failed}</p>}
      </>}
  </section>;
}
