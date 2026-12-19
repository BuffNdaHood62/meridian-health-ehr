// ============================================================================
// Folder unlock-window helpers (pure, testable).
// The server owns expiry; the client only displays and reacts to the exact
// `unlocked_until` timestamp returned by the folder RPCs.
// ============================================================================

/** Whole seconds left before expiry, clamped to 0 for invalid/elapsed dates. */
export function remainingSeconds(expiresAt: string | null | undefined, nowMs: number = Date.now()): number {
  if (!expiresAt) return 0;
  const expiry = new Date(expiresAt).getTime();
  if (isNaN(expiry)) return 0;
  return Math.max(0, Math.ceil((expiry - nowMs) / 1000));
}

/** Countdown label shaped as mm:ss (minutes can exceed 59 for long windows). */
export function formatRemaining(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}
