import { useEffect, useRef, useState } from "react";
import { bookingTime, reservationRequest } from "../services/reservations";
import { numbersFor, tableList } from "../utils/reservationSelection.mjs";
import { reservationErrorKey } from "../i18n/reservations";

export default function ReservationTicketCheck({ busy, t, language, onUpdate }) {
  const [code, setCode] = useState("");
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [phase, setPhase] = useState("");
  const [now, setNow] = useState(Date.now);
  const [scanning, setScanning] = useState(false);
  const video = useRef(null);
  const lock = useRef(false);
  async function verify(value) {
    if (lock.current || busy) return;
    lock.current = true;
    setScanning(false);
    setPhase("loading");
    setError("");
    setNotice("");
    setResult(null);
    try {
      const ticket = await reservationRequest("/admin/ticket", { method: "POST", admin: true, body: { ticket: value } });
      setNow(Date.now());
      setResult(ticket);
    } catch (reason) { setError(reservationErrorKey(reason)); }
    finally { lock.current = false; setPhase(""); }
  }

  async function transition(status) {
    if (lock.current || busy || !result) return;
    lock.current = true;
    setScanning(false);
    setPhase(status === "arrived" ? "arriving" : "completing");
    setError("");
    setNotice("");
    try {
      const updated = await onUpdate(result.id, status, setError);
      if (updated) {
        setResult(updated);
        setNotice(status === "arrived" ? "checkInSuccess" : "completionSuccess");
      }
    } finally { lock.current = false; setPhase(""); }
  }

  useEffect(() => {
    if (!scanning) return;
    let stopped = false, stream, timer, detecting = false;
    async function start() {
      try {
        const detector = new window.BarcodeDetector({ formats: ["qr_code"] });
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
        if (stopped) { stream.getTracks().forEach(track => track.stop()); return; }
        video.current.srcObject = stream;
        timer = setInterval(async () => {
          if (detecting || stopped || !video.current || video.current.readyState < 2) return;
          detecting = true;
          try {
            const [ticket] = await detector.detect(video.current);
            if (!stopped && ticket?.rawValue) {
              setCode(ticket.rawValue); setResult(null); setError(""); setNotice(""); setScanning(false);
            }
          } catch { if (!stopped) { setScanning(false); setError("error"); } }
          finally { detecting = false; }
        }, 300);
      } catch { if (!stopped) { setScanning(false); setError("error"); } }
    }
    void start();
    return () => { stopped = true; clearInterval(timer); stream?.getTracks().forEach(track => track.stop()); };
  }, [scanning]);

  const confirmed = result?.status === "confirmed";
  useEffect(() => {
    if (!confirmed) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [confirmed]);

  const opensAt = result?.checkInOpensAt;
  const tooEarly = confirmed && now < +new Date(opensAt);
  const closed = confirmed && now >= +new Date(result.endsAt);
  return <section className="pos-panel" aria-busy={Boolean(phase)}>
    <h2>{t("verifyTicket")}</h2>
    <form onSubmit={event => { event.preventDefault(); void verify(code); }}>
      <label className="pos-field">{t("verifyHelp")}<input value={code} disabled={Boolean(phase)} onChange={event => {
        setCode(event.target.value); setResult(null); setError(""); setNotice("");
      }} maxLength="82" autoComplete="off" required /></label>
      <div className="reservation-actions">
        <button className="pos-button pos-button--primary" disabled={busy || Boolean(phase)}>{t("verifyTicket")}</button>
        {typeof window.BarcodeDetector === "function" && <button type="button" className="pos-button pos-button--quiet" disabled={busy || Boolean(phase)}
          onClick={() => setScanning(value => !value)}>{t(scanning ? "stopScan" : "scan")}</button>}
      </div>
    </form>
    {scanning && <video ref={video} className="reservation-camera" muted autoPlay playsInline />}
    {phase && <p role="status">{t(phase)}</p>}
    {notice && <p role="status">{t(notice)}</p>}
    {error && <p role="alert">{t(error)}</p>}
    {result && <p role="status">{tableList(numbersFor(result))} · {t(result.status)} · {result.guestCount} {t("guests")}</p>}
    {tooEarly && <p role="status">{t("check_in_too_early")} {t("checkInOpens")} · {bookingTime(opensAt, language)} (UTC+6)</p>}
    {closed && <p role="status">{t("check_in_closed")}</p>}
    {confirmed && <button type="button" className="pos-button pos-button--quiet"
      disabled={busy || Boolean(phase) || tooEarly || closed} onClick={() => transition("arrived")}>{t("arrived")}</button>}
    {result?.status === "arrived" && <button type="button" className="pos-button pos-button--quiet"
      disabled={busy || Boolean(phase)} onClick={() => transition("completed")}>{t("completed")}</button>}
  </section>;
}
