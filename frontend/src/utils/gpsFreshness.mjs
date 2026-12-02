export const gpsFreshnessMs = 30_000;

export function isGpsFresh(updatedAt, observedAt, receivedAt, now) {
  const ageOnServer = Date.parse(observedAt) - Date.parse(updatedAt);
  if (!Number.isFinite(ageOnServer) || ageOnServer < -5000 || !Number.isFinite(receivedAt) || !Number.isFinite(now)) return false;
  const elapsed = Math.max(0, now - receivedAt);
  return Math.max(0, ageOnServer) + elapsed <= gpsFreshnessMs;
}
