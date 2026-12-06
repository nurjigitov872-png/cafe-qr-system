import { useEffect, useRef, useState } from "react";
import { reservationRequest } from "../services/reservations";

export default function ReservationTicketCheck({ busy, t, onArrive }) {
  const [code, setCode] = useState("");
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [scanning, setScanning] = useState(false);
  const video = useRef(null);
  const lock = useRef(false);
  async function verify(value) {
    if (lock.current || busy) return;
    lock.current = true;
    setError("");
    setResult(null);
    try { setResult(await reservationRequest("/admin/ticket", { method: "POST", admin: true, body: { ticket: value } })); }
    catch (reason) { setError([404, 409].includes(reason.status) ? "conflict" : "error"); }
    finally { lock.current = false; }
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
            if (!stopped && ticket?.rawValue) { setCode(ticket.rawValue); setScanning(false); }
          } catch { if (!stopped) { setScanning(false); setError("error"); } }
          finally { detecting = false; }
        }, 300);
      } catch { if (!stopped) { setScanning(false); setError("error"); } }
    }
    void start();
    return () => { stopped = true; clearInterval(timer); stream?.getTracks().forEach(track => track.stop()); };
  }, [scanning]);

  return <section className="pos-panel">
    <h2>{t("verifyTicket")}</h2>
    <form onSubmit={event => { event.preventDefault(); void verify(code); }}>
      <label className="pos-field">{t("verifyHelp")}<input value={code} onChange={event => {
        setCode(event.target.value); setResult(null);
      }} maxLength="82" autoComplete="off" required /></label>
      <div className="reservation-actions">
        <button className="pos-button pos-button--primary" disabled={busy}>{t("verifyTicket")}</button>
        {typeof window.BarcodeDetector === "function" && <button type="button" className="pos-button pos-button--quiet"
          onClick={() => setScanning(value => !value)}>{t(scanning ? "stopScan" : "scan")}</button>}
      </div>
    </form>
    {scanning && <video ref={video} className="reservation-camera" muted autoPlay playsInline />}
    {error && <p role="alert">{t(error)}</p>}
    {result && <p role="status">№{result.tableNumber} · {t(result.status)} · {result.guestCount} {t("guests")}</p>}
    {result?.status === "confirmed" && <button className="pos-button pos-button--quiet" disabled={busy} onClick={async () => {
      const updated = await onArrive(result.id, "arrived");
      if (updated) setResult(updated);
    }}>{t("arrived")}</button>}
  </section>;
}
