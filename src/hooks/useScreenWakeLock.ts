import { useEffect, useRef, useState } from "react";

interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
  addEventListener?: (type: string, listener: () => void) => void;
}

function getWakeLockApi(): { request: (type: "screen") => Promise<WakeLockSentinelLike> } | undefined {
  if (typeof navigator === "undefined") return undefined;
  const candidate = (navigator as unknown as { wakeLock?: { request?: (type: "screen") => Promise<WakeLockSentinelLike> } }).wakeLock;
  return candidate && typeof candidate.request === "function"
    ? (candidate as { request: (type: "screen") => Promise<WakeLockSentinelLike> })
    : undefined;
}

export function useScreenWakeLock(enabled: boolean): {
  supported: boolean;
  active: boolean;
} {
  const supported = Boolean(getWakeLockApi());
  const [active, setActive] = useState(false);
  const sentinelRef = useRef<WakeLockSentinelLike | null>(null);
  const requestingRef = useRef(false);

  useEffect(() => {
    if (!supported || !enabled) {
      const current = sentinelRef.current;
      sentinelRef.current = null;
      requestingRef.current = false;
      setActive(false);
      if (current && !current.released) {
        void current.release().catch(() => {});
      }
      return;
    }

    let cancelled = false;
    const requestLock = async () => {
      if (requestingRef.current) return;
      const wakeLock = getWakeLockApi();
      if (!wakeLock || document.visibilityState !== "visible") return;
      requestingRef.current = true;
      try {
        const sentinel = await wakeLock.request("screen");
        if (cancelled) {
          void sentinel.release().catch(() => {});
          return;
        }
        const previous = sentinelRef.current;
        if (previous && previous !== sentinel && !previous.released) {
          void previous.release().catch(() => {});
        }
        sentinelRef.current = sentinel;
        setActive(!sentinel.released);
        sentinel.addEventListener?.("release", () => {
          if (sentinelRef.current === sentinel) {
            sentinelRef.current = null;
            setActive(false);
          }
        });
      } catch {
        if (!cancelled) {
          setActive(false);
        }
      } finally {
        requestingRef.current = false;
      }
    };

    void requestLock();

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible" && (!sentinelRef.current || sentinelRef.current.released)) {
        void requestLock();
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      cancelled = true;
      requestingRef.current = false;
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      const current = sentinelRef.current;
      sentinelRef.current = null;
      setActive(false);
      if (current && !current.released) {
        void current.release().catch(() => {});
      }
    };
  }, [enabled, supported]);

  return { supported, active };
}
