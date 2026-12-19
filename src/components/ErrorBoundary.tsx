import React from "react";
import { AlertTriangle, RefreshCw, RotateCcw } from "lucide-react";

interface ErrorBoundaryProps {
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

function isChunkLoadError(error: Error | null): boolean {
  if (!error) return false;
  const message = `${error.name} ${error.message}`.toLowerCase();
  return (
    message.includes("chunkloaderror") ||
    message.includes("loading chunk") ||
    message.includes("failed to fetch dynamically imported module") ||
    message.includes("importing a module script failed") ||
    message.includes("error loading dynamically imported module")
  );
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    error: null,
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      error,
    };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    console.error("[ErrorBoundary] Uncaught UI error:", error, errorInfo);
  }

  private handleRetry = () => {
    this.setState({ hasError: false, error: null });
  };

  private handleReload = () => {
    window.location.reload();
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const chunkError = isChunkLoadError(this.state.error);

    return (
      <div className="min-h-screen flex items-center justify-center bg-[#faf9f6] px-4 py-10 text-zinc-900 dark:bg-[#09090b] dark:text-zinc-100">
        <div className="w-full max-w-md rounded-3xl border border-zinc-200/80 bg-white p-6 text-center shadow-xl dark:border-zinc-800 dark:bg-zinc-900">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-100 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400">
            <AlertTriangle className="h-6 w-6" aria-hidden="true" />
          </div>

          <h1 className="text-lg font-extrabold tracking-tight text-zinc-900 dark:text-zinc-50">
            {chunkError ? "Không thể tải một phần ứng dụng" : "Đã xảy ra sự cố hiển thị"}
          </h1>

          <p className="mt-2 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
            {chunkError
              ? "Kết nối mạng gián đoạn hoặc phiên bản ứng dụng vừa được cập nhật. Dữ liệu của bạn trên thiết bị vẫn được giữ nguyên."
              : "Giao diện vừa gặp lỗi ngoài ý muốn. Dữ liệu của bạn trên thiết bị vẫn an toàn, hãy thử khôi phục hoặc tải lại trang."}
          </p>

          <div className="mt-5 flex items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={this.handleRetry}
              className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-zinc-200 bg-zinc-100 px-4 text-xs font-bold text-zinc-800 transition hover:bg-zinc-200 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Thử lại</span>
            </button>

            <button
              type="button"
              onClick={this.handleReload}
              className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-4 text-xs font-extrabold text-zinc-950 transition hover:bg-amber-400"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Tải lại trang</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
