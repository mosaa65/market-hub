import { LoaderCircle, WifiOff } from "lucide-react";
import type { RealtimeStatus } from "@/lib/realtime";

export function RealtimeStatusNotice({ status, lang }: { status: RealtimeStatus; lang: string }) {
  if (status === "subscribed") return null;

  const isAr = lang === "ar";
  const connecting = status === "connecting";
  const label = connecting
    ? isAr
      ? "جارٍ الاتصال بالتحديث اللحظي"
      : "Connecting live updates"
    : status === "error"
      ? isAr
        ? "تعذر الاتصال بالتحديث اللحظي"
        : "Live updates unavailable"
      : isAr
        ? "انقطع الاتصال بالتحديث اللحظي"
        : "Live updates disconnected";

  return (
    <span
      role="status"
      aria-live="polite"
      className={`inline-flex items-center gap-1.5 whitespace-nowrap text-xs ${
        connecting ? "text-muted-foreground" : "text-amber-700 dark:text-amber-400"
      }`}
    >
      {connecting ? (
        <LoaderCircle className="size-3.5 animate-spin" aria-hidden />
      ) : (
        <WifiOff className="size-3.5" aria-hidden />
      )}
      {label}
    </span>
  );
}
