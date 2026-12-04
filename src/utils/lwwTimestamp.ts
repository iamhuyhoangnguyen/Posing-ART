export function resolveServerLwwTimestamp(
  incomingUpdatedAt: number,
  serverNow: number,
  clientTime?: number,
): number {
  if (!Number.isFinite(incomingUpdatedAt) || incomingUpdatedAt <= 0) {
    return serverNow;
  }
  if (typeof clientTime === "number" && Number.isFinite(clientTime) && clientTime > 0) {
    const skew = clientTime - serverNow;
    const normalized = incomingUpdatedAt - skew;
    return Math.min(serverNow, Math.max(1, Math.round(normalized)));
  }
  return Math.min(serverNow, Math.round(incomingUpdatedAt));
}
