import { useEffect, useState } from "react";
import { deliveryRequest } from "../services/delivery";

export default function useCourierGps(shareId, token, onUpdate, onSessionEnd) {
  const [error, setError] = useState(null);
  useEffect(() => {
    if (!shareId) return;
    setError(null);
    if (!navigator.geolocation) { setError("locationError"); return; }
    let lastSent = 0;
    const controller = new AbortController();
    const watch = navigator.geolocation.watchPosition(({ coords }) => {
      if (controller.signal.aborted || Date.now() - lastSent < 5000 || document.visibilityState === "hidden") return;
      lastSent = Date.now();
      deliveryRequest("/courier/orders/" + shareId + "/gps", {
        method: "PATCH", token, signal: controller.signal, body: { lat: coords.latitude, lng: coords.longitude },
      }).then(() => {
        if (!controller.signal.aborted) { setError(null); void onUpdate(); }
      }).catch(reason => {
        if (controller.signal.aborted) return;
        if ([401, 403].includes(reason.status)) onSessionEnd();
        else if (reason.status === 409) void onUpdate();
        else if (reason.status !== 429) setError("gpsUploadError");
      });
    }, reason => {
      if (controller.signal.aborted) return;
      setError(reason.code === 1 ? "gpsDenied" : "locationError");
    },
    { enableHighAccuracy: true, maximumAge: 4000, timeout: 15000 });
    return () => { controller.abort(); navigator.geolocation.clearWatch(watch); };
  }, [shareId, token, onUpdate, onSessionEnd]);
  return error;
}
