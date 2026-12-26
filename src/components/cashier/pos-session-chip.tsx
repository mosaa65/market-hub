/**
 * مؤشر جلسة الكاشير في نقطة البيع (E8): يعرض الجلسة المفتوحة ويفتح تقريرها،
 * أو يتيح فتح جلسة بعهدة لكل عملة دون مغادرة الشاشة.
 */
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Loader2, PlayCircle, Timer } from "lucide-react";
import { cn } from "@/lib/utils";
import { useMyOpenCashierSession } from "@/hooks/use-cashier-sessions";
import { OpenSessionDialog } from "./open-session-dialog";

export function PosSessionChip({
  isAr,
  defaultCashboxId,
  compact = false,
  className,
}: {
  isAr: boolean;
  defaultCashboxId?: string | null;
  compact?: boolean;
  className?: string;
}) {
  const sessionQ = useMyOpenCashierSession();
  const [open, setOpen] = useState(false);
  const session = sessionQ.data ?? null;
  const base =
    "inline-flex h-10 shrink-0 items-center gap-1.5 rounded-2xl border px-2.5 text-xs font-semibold transition";

  if (sessionQ.isLoading) {
    return (
      <span className={cn(base, "border-border text-muted-foreground", className)}>
        <Loader2 className="size-3.5 animate-spin" />
      </span>
    );
  }

  if (session) {
    return (
      <Link
        to="/cashier-sessions/$sessionId"
        params={{ sessionId: session.id }}
        title={
          isAr
            ? `جلسة مفتوحة ${session.session_number} — إغلاق وعدّ`
            : `Open session ${session.session_number}`
        }
        className={cn(
          base,
          "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/15 dark:text-emerald-300",
          className,
        )}
      >
        <Timer className="size-4" />
        {!compact && <span className="font-mono">{session.session_number}</span>}
      </Link>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title={isAr ? "فتح جلسة كاشير" : "Open cashier session"}
        aria-label={isAr ? "فتح جلسة كاشير" : "Open cashier session"}
        className={cn(
          base,
          "border-amber-500/30 bg-amber-500/10 text-amber-700 hover:bg-amber-500/15 dark:text-amber-300",
          className,
        )}
      >
        <PlayCircle className="size-4" />
        {!compact && <span>{isAr ? "فتح جلسة" : "Open session"}</span>}
      </button>
      <OpenSessionDialog
        open={open}
        onOpenChange={setOpen}
        defaultCashboxId={defaultCashboxId}
        isAr={isAr}
      />
    </>
  );
}
