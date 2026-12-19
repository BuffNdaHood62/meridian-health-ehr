import { useEffect, useRef, useState } from "react";
import { Clock } from "lucide-react";
import { cn } from "../../utils/cn";
import { formatRemaining, remainingSeconds } from "../../utils/unlock";

/**
 * Visible countdown for an unlocked folder. Calls `onExpire` once per expiry
 * timestamp when the server-issued window reaches zero. The server remains
 * authoritative and already rejects writes once `expires_at` has passed.
 */
export function UnlockCountdown({
  expiresAt,
  onExpire,
  prefix = "Locks in",
  className,
  testId,
}: {
  expiresAt: string | null | undefined;
  onExpire?: () => void;
  prefix?: string;
  className?: string;
  testId?: string;
}) {
  const [remaining, setRemaining] = useState(() => remainingSeconds(expiresAt, Date.now()));
  const onExpireRef = useRef(onExpire);
  onExpireRef.current = onExpire;
  const firedForRef = useRef<string | null>(null);

  useEffect(() => {
    if (!expiresAt) {
      setRemaining(0);
      return;
    }
    firedForRef.current = null;
    const tick = () => {
      const next = remainingSeconds(expiresAt, Date.now());
      setRemaining(next);
      if (next <= 0 && firedForRef.current !== expiresAt) {
        firedForRef.current = expiresAt;
        onExpireRef.current?.();
      }
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [expiresAt]);

  if (!expiresAt) return null;
  const urgent = remaining <= 60;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 text-xs font-semibold tabular-nums",
        urgent ? "text-rose-600" : "text-amber-700",
        className,
      )}
      data-testid={testId}
      role="timer"
      aria-live="off"
    >
      <Clock className="h-3.5 w-3.5" />
      {remaining > 0 ? `${prefix} ${formatRemaining(remaining)}` : "Locked"}
    </span>
  );
}
