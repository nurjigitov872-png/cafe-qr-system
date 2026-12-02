import React, { useEffect, useMemo, useState } from "react";
import { divIcon, latLngBounds } from "leaflet";
import { MapContainer, Marker, Polyline, TileLayer, Tooltip, ZoomControl, useMap, useMapEvents } from "react-leaflet";
import "leaflet/dist/leaflet.css";

const tileUrl = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const attribution = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const icons = Object.fromEntries(["restaurant", "destination", "courier"].map(key => [
  key, divIcon({ className: "delivery-map-marker delivery-map-marker--" + key, iconSize: [30, 30], iconAnchor: [15, 26] }),
]));
const position = point => [point.lat, point.lng];

function Viewport({ markers, tracking, follow, focus, onPan }) {
  const map = useMap();
  useMapEvents({ dragstart: onPan });
  const markerKeys = markers.map(marker => marker.key).join(",");
  useEffect(() => {
    if (markers.length > 1) map.fitBounds(latLngBounds(markers.map(marker => position(marker.point))), { padding: [32, 32], maxZoom: 15 });
    // Fit when new kinds of markers become available. GPS updates only move the courier.
  }, [map, markerKeys]);
  const lat = tracking?.lat;
  const lng = tracking?.lng;
  useEffect(() => {
    if (follow && Number.isFinite(lat) && Number.isFinite(lng)) map.panTo([lat, lng], { animate: false });
  }, [map, follow, lat, lng, focus]);
  useEffect(() => {
    const element = map.getContainer();
    const resize = new ResizeObserver(() => map.invalidateSize({ pan: false }));
    resize.observe(element);
    return () => resize.disconnect();
  }, [map]);
  return null;
}

export default function LeafletDeliveryMap({ markers, route, tracking, follow, focus, onPan, onTileState, zoomIn, zoomOut }) {
  const [tileState, setTileState] = useState("loading");
  const handlers = useMemo(() => ({
    tileload: () => setTileState(current => current === "error" ? current : "ready"),
    tileerror: () => setTileState("error"),
  }), []);
  useEffect(() => {
    if (tileState !== "loading") return;
    const timer = setTimeout(() => setTileState("error"), 7000);
    return () => clearTimeout(timer);
  }, [tileState]);
  useEffect(() => { onTileState(tileState); }, [onTileState, tileState]);

  return <MapContainer className="delivery-leaflet" center={position(markers[0].point)} zoom={14} minZoom={3} maxZoom={19}
    scrollWheelZoom={false} zoomControl={false} worldCopyJump>
    <TileLayer url={tileUrl} attribution={attribution} referrerPolicy="strict-origin-when-cross-origin"
      eventHandlers={handlers} updateWhenIdle />
    <ZoomControl position="topleft" zoomInTitle={zoomIn} zoomOutTitle={zoomOut} />
    <Viewport markers={markers} tracking={tracking} follow={follow} focus={focus} onPan={onPan} />
    {route?.kind === "road" && <Polyline positions={route.coordinates} pathOptions={{ color: "#357ac6", weight: 5, opacity: .9 }} />}
    {markers.map(({ key, label, point }) => <Marker key={key} position={position(point)} icon={icons[key]} title={label} alt={label}>
      <Tooltip direction="top" offset={[0, -24]}>{label}</Tooltip>
    </Marker>)}
  </MapContainer>;
}
