import React, { useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { registerSW } from "virtual:pwa-register";

const SW_UPDATE_CHECK_COOLDOWN_MS = 60_000;

export const PwaUpdateBanner: React.FC = () => {
  const [needRefresh, setNeedRefresh] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const registrationRef = useRef<ServiceWorkerRegistration | null>(null);
  const updateSWRef = useRef<((reloadPage?: boolean) => Promise<void>) | null>(null);
  const lastCheckAtRef = useRef<number>(0);
  const resetTimerRef = useRef<number | null>(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;

    const updateSW = registerSW({
      immediate: true,
      onNeedRefresh() {
        if (isMountedRef.current) setNeedRefresh(true);
      },
      onRegisteredSW(_swUrl, registration) {
        if (isMountedRef.current && registration) {
          registrationRef.current = registration;
        }
      },
    });
    updateSWRef.current = updateSW;

    const handleVisibilityChange = () => {
      if (document.visibilityState !== "visible" || !navigator.onLine) return;
      const registration = registrationRef.current;
      if (!registration) return;
      const now = Date.now();
      if (now - lastCheckAtRef.current < SW_UPDATE_CHECK_COOLDOWN_MS) return;
      lastCheckAtRef.current = now;
      void registration.update().catch(() => {});
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      isMountedRef.current = false;
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
        resetTimerRef.current = null;
      }
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, []);

  if (!needRefresh) return null;

  const handleApplyUpdate = async () => {
    if (isUpdating || !updateSWRef.current) return;
    setIsUpdating(true);
    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current);
    }
    resetTimerRef.current = window.setTimeout(() => {
      resetTimerRef.current = null;
      if (isMountedRef.current) {
        setIsUpdating(false);
      }
    }, 6_000);
    try {
      await updateSWRef.current(true);
    } catch (error) {
      console.error("Không thể cập nhật ứng dụng:", error);
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
        resetTimerRef.current = null;
      }
      if (isMountedRef.current) {
        setIsUpdating(false);
      }
    }
  };

  return (
    <div
      className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[80] w-[calc(100%-1.5rem)] max-w-md pb-[env(safe-area-inset-bottom)]"
      role="status"
      aria-live="polite"
    >
      <div className="flex items-center gap-2.5 rounded-2xl border border-amber-300/80 bg-white/95 px-3 py-2.5 shadow-2xl backdrop-blur-xl dark:border-amber-700/70 dark:bg-zinc-900/95">
        <RefreshCw className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
        <p className="min-w-0 flex-1 text-xs font-bold text-zinc-800 dark:text-zinc-100">
          Đã có bản cập nhật mới
        </p>
        <button
          type="button"
          onClick={() => void handleApplyUpdate()}
          disabled={isUpdating}
          className="shrink-0 rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-extrabold text-zinc-950 transition hover:bg-amber-400 disabled:opacity-60"
        >
          {isUpdating ? "Đang cập nhật..." : "Cập nhật ngay"}
        </button>
        <button
          type="button"
          onClick={() => setNeedRefresh(false)}
          disabled={isUpdating}
          className="shrink-0 rounded-lg px-2 py-1.5 text-xs font-semibold text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-white"
        >
          Để sau
        </button>
      </div>
    </div>
  );
};
