import { CalendarX2, Lock } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { cn } from "@/lib/utils";
import { usePeriodLock } from "@/hooks/use-fiscal-years";

/**
 * تنبيه صغير بجوار تاريخ المستند عندما يقع في فترة مقفلة أو خارج أي سنة مفتوحة.
 * القاعدة والخادم يرفضان الترحيل على أي حال؛ هذا يمنع المفاجأة عند الحفظ.
 */
export function FiscalLockHint({
  date,
  isArabic,
  className,
}: {
  date: string;
  isArabic: boolean;
  className?: string;
}) {
  const lock = usePeriodLock(date);
  if (lock.state !== "closed" && lock.state !== "missing") return null;
  const closed = lock.state === "closed";
  const title = closed
    ? isArabic
      ? `الفترة ${lock.code} مقفلة — لن يُقبل أي مستند بهذا التاريخ. اختر تاريخًا في فترة مفتوحة.`
      : `Period ${lock.code} is closed — documents with this date will be rejected.`
    : isArabic
      ? "لا توجد سنة مالية مفتوحة لهذا التاريخ. افتحها من شاشة الإقفال السنوي."
      : "No open fiscal year covers this date. Open it from the year-end close screen.";
  return (
    <Link
      to="/fiscal-periods"
      title={title}
      aria-label={title}
      role="status"
      className={cn(
        "ms-1.5 inline-flex h-7 shrink-0 items-center gap-1 rounded-full border px-2 text-[10px] font-bold animate-in fade-in-0 zoom-in-95",
        closed
          ? "border-destructive/35 bg-destructive/10 text-destructive"
          : "border-warning/40 bg-warning/10 text-warning",
        className,
      )}
    >
      {closed ? <Lock className="size-3" /> : <CalendarX2 className="size-3" />}
      {closed
        ? isArabic
          ? "فترة مقفلة"
          : "Closed period"
        : isArabic
          ? "خارج السنة"
          : "No open year"}
    </Link>
  );
}
