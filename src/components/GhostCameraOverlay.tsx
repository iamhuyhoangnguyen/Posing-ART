import React, { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, FlipHorizontal2, Grid3X3, Loader2, X } from "lucide-react";

export interface GhostCameraOverlayProps {
  isOpen: boolean;
  imageUrl: string;
  poseLabel?: string;
  cuePrompt?: string;
  initialMirrored?: boolean;
  onClose: () => void;
}

export const GhostCameraOverlay: React.FC<GhostCameraOverlayProps> = ({
  isOpen,
  imageUrl,
  poseLabel,
  cuePrompt,
  initialMirrored = false,
  onClose,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [opacity, setOpacity] = useState(0.35);
  const [isMirrored, setIsMirrored] = useState(initialMirrored);
  const [showGrid, setShowGrid] = useState(true);
  const [isStartingCamera, setIsStartingCamera] = useState(false);
  const [cameraError, setCameraError] = useState("");

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore already-stopped track errors
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      setIsMirrored(initialMirrored);
    }
  }, [isOpen, initialMirrored]);

  useEffect(() => {
    if (!isOpen) {
      stopCamera();
      return;
    }

    let cancelled = false;
    setCameraError("");
    setIsStartingCamera(true);

    const startCamera = async () => {
      if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
        if (!cancelled) {
          setCameraError(
            "Thiết bị hoặc trình duyệt hiện tại chưa hỗ trợ mở camera trực tiếp (cần kết nối HTTPS hoặc ứng dụng Android).",
          );
          setIsStartingCamera(false);
        }
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
      } catch (err: any) {
        if (cancelled) return;
        const name = String(err?.name || "");
        if (name === "NotAllowedError" || name === "PermissionDeniedError") {
          setCameraError("Bạn đã từ chối quyền truy cập camera. Hãy cấp quyền camera trong cài đặt trình duyệt/thiết bị để dùng chế độ soi dáng.");
        } else if (name === "NotFoundError" || name === "DevicesNotFoundError") {
          setCameraError("Không tìm thấy camera trên thiết bị này.");
        } else if (name === "NotReadableError" || name === "TrackStartError") {
          setCameraError("Camera đang được sử dụng bởi ứng dụng khác. Hãy đóng ứng dụng kia rồi thử lại.");
        } else {
          setCameraError("Không thể khởi động camera lúc này. Vui lòng thử lại.");
        }
      } finally {
        if (!cancelled) setIsStartingCamera(false);
      }
    };

    void startCamera();

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [isOpen, stopCamera]);

  if (!isOpen) return null;

  const handleClose = () => {
    stopCamera();
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex flex-col justify-between overflow-hidden bg-black text-white select-none"
      role="dialog"
      aria-modal="true"
      aria-label="Chế độ soi camera chồng dáng mẫu"
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onTouchStart={(event) => event.stopPropagation()}
      onTouchMove={(event) => event.stopPropagation()}
      onTouchEnd={(event) => event.stopPropagation()}
    >
      {/* Live rear camera feed */}
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        className="absolute inset-0 h-full w-full object-cover"
      />

      {/* Translucent Ghost Pose Reference Overlay */}
      <img
        src={imageUrl}
        alt={poseLabel || "Ảnh dáng tham khảo"}
        draggable={false}
        style={{
          opacity,
          transform: isMirrored ? "scaleX(-1)" : undefined,
        }}
        className="pointer-events-none absolute inset-0 h-full w-full object-contain transition-transform duration-150"
      />

      {/* Rule of Thirds Grid */}
      {showGrid && (
        <div className="pointer-events-none absolute inset-0" aria-hidden="true">
          <div className="absolute inset-y-0 left-1/3 w-px bg-white/30" />
          <div className="absolute inset-y-0 left-2/3 w-px bg-white/30" />
          <div className="absolute inset-x-0 top-1/3 h-px bg-white/30" />
          <div className="absolute inset-x-0 top-2/3 h-px bg-white/30" />
        </div>
      )}

      {/* Top status bar */}
      <div className="relative z-10 flex items-center justify-between gap-2 bg-gradient-to-b from-black/75 to-transparent px-4 pb-6 pt-3">
        <div className="min-w-0">
          <span className="inline-block rounded-full bg-amber-400/90 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-zinc-950">
            Ghost Pose Camera
          </span>
          {poseLabel && (
            <p className="mt-1 truncate text-xs font-bold text-white/90">{poseLabel}</p>
          )}
        </div>
        <span className="shrink-0 rounded-full bg-black/60 px-2.5 py-1 text-[11px] font-bold text-white/90 backdrop-blur-md">
          Mờ {Math.round(opacity * 100)}%
        </span>
      </div>

      {/* Loading / Error centered feedback */}
      {(isStartingCamera || cameraError) && (
        <div className="relative z-10 mx-auto max-w-sm px-4">
          {isStartingCamera && !cameraError && (
            <div className="flex items-center justify-center gap-2 rounded-2xl border border-white/15 bg-black/75 px-4 py-3 text-xs font-bold text-white backdrop-blur-md">
              <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
              <span>Đang mở camera sau...</span>
            </div>
          )}
          {cameraError && (
            <div className="space-y-2 rounded-2xl border border-rose-400/40 bg-zinc-950/90 p-4 text-center backdrop-blur-md">
              <AlertCircle className="mx-auto h-6 w-6 text-rose-400" />
              <p className="text-xs font-semibold leading-relaxed text-rose-100">{cameraError}</p>
            </div>
          )}
        </div>
      )}

      {/* Bottom Ergonomic Thumb Zone */}
      <div
        className="relative z-10 flex flex-col items-center gap-2 bg-gradient-to-t from-black/90 via-black/65 to-transparent px-4 pt-6"
        style={{ paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }}
      >
        {cuePrompt && (
          <div className="w-full max-w-md rounded-xl border border-amber-400/35 bg-black/75 px-3 py-1.5 text-center text-xs font-bold text-amber-100 backdrop-blur-md">
            “{cuePrompt}”
          </div>
        )}

        {/* Opacity Slider (15% - 65%) */}
        <div className="flex w-full max-w-md items-center gap-3 rounded-2xl border border-white/15 bg-black/75 px-3.5 py-2 backdrop-blur-md">
          <label htmlFor="ghost-opacity-slider" className="shrink-0 text-[11px] font-bold text-zinc-200">
            Độ mờ
          </label>
          <input
            id="ghost-opacity-slider"
            type="range"
            min={15}
            max={65}
            step={1}
            value={Math.round(opacity * 100)}
            onChange={(event) => setOpacity(Number(event.target.value) / 100)}
            className="h-2 flex-1 cursor-pointer accent-amber-400"
          />
          <span className="w-9 shrink-0 text-right text-[11px] font-extrabold text-amber-300">
            {Math.round(opacity * 100)}%
          </span>
        </div>

        {/* Action Buttons */}
        <div className="grid w-full max-w-md grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => setIsMirrored((v) => !v)}
            aria-pressed={isMirrored}
            className={`flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-2xl border text-[11px] font-bold transition-colors ${
              isMirrored
                ? "border-sky-400 bg-sky-500 text-zinc-950"
                : "border-white/20 bg-black/75 text-white hover:bg-white/15"
            }`}
          >
            <FlipHorizontal2 className="h-4 w-4" />
            <span>Lật gương</span>
          </button>

          <button
            type="button"
            onClick={() => setShowGrid((v) => !v)}
            aria-pressed={showGrid}
            className={`flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-2xl border text-[11px] font-bold transition-colors ${
              showGrid
                ? "border-amber-400 bg-amber-400 text-zinc-950"
                : "border-white/20 bg-black/75 text-white hover:bg-white/15"
            }`}
          >
            <Grid3X3 className="h-4 w-4" />
            <span>Lưới 1/3</span>
          </button>

          <button
            type="button"
            onClick={handleClose}
            aria-label="Đóng chế độ soi camera"
            className="flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-2xl bg-rose-600 text-[11px] font-extrabold text-white shadow-lg hover:bg-rose-500"
          >
            <X className="h-4 w-4" />
            <span>Đóng</span>
          </button>
        </div>
      </div>
    </div>
  );
};
