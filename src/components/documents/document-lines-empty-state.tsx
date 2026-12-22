import type { ReactNode } from "react";
import { Plus, ScanLine, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * الحالة الفارغة الموحّدة لبنود المستندات (مبيعات، مشتريات، إنتاج، جرد).
 *
 * بدل نص طويل «لا توجد بنود بعد، ابدأ الكتابة…» تظهر دعوة واحدة واضحة لإضافة
 * أول صنف: أيقونة دائرية متحركة بلطف، عنوان قصير، وزر «أضف صنفاً» يركّز حقل
 * البحث مباشرة، مع تلميح مختصر بالاختصار. مدمجة الارتفاع حتى تبقى مساحة البنود
 * متاحة على الجوال.
 */
export function DocumentLinesEmptyState({
  isRtl,
  onRequestAdd,
  title,
  hint,
  actionLabel,
  shortcut = "F2",
  icon: Icon = ScanLine,
  accentClassName = "from-primary/20 to-primary/5 text-primary ring-primary/20",
  extra,
  className,
}: {
  isRtl: boolean;
  onRequestAdd?: () => void;
  title?: string;
  hint?: string;
  actionLabel?: string;
  shortcut?: string | null;
  icon?: LucideIcon;
  accentClassName?: string;
  extra?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "relative overflow-hidden rounded-2xl border border-dashed border-border/80 bg-gradient-to-b from-surface/70 to-surface/30",
        "animate-in fade-in-0 slide-in-from-bottom-1 duration-300",
        className,
      )}
    >
      <div className="flex flex-col items-center gap-3 px-4 py-7 text-center sm:py-9">
        <span className="relative grid place-items-center">
          <span
            aria-hidden
            className={cn(
              "absolute inset-0 rounded-full bg-gradient-to-br opacity-60 motion-safe:animate-ping [animation-duration:2.6s]",
              accentClassName,
            )}
          />
          <span
            className={cn(
              "relative grid size-12 place-items-center rounded-full bg-gradient-to-br ring-1 shadow-sm",
              accentClassName,
            )}
          >
            <Icon className="size-5" strokeWidth={2.1} />
          </span>
        </span>

        <div className="space-y-0.5">
          <p className="text-sm font-bold text-foreground">
            {title ?? (isRtl ? "أضف أول صنف" : "Add your first item")}
          </p>
          <p className="mx-auto max-w-xs text-[11px] leading-relaxed text-muted-foreground">
            {hint ?? (isRtl ? "ابحث بالاسم أو امسح الباركود" : "Search by name or scan a barcode")}
          </p>
        </div>

        {onRequestAdd ? (
          <button
            type="button"
            onClick={onRequestAdd}
            className="group inline-flex h-9 items-center gap-2 rounded-full bg-primary px-4 text-xs font-bold text-primary-foreground shadow-md shadow-primary/20 transition hover:-translate-y-0.5 hover:shadow-lg hover:shadow-primary/25 active:translate-y-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          >
            <span className="grid size-5 place-items-center rounded-full bg-primary-foreground/20 transition group-hover:rotate-90">
              <Plus className="size-3.5" strokeWidth={2.6} />
            </span>
            {actionLabel ?? (isRtl ? "أضف صنفاً" : "Add item")}
            {shortcut ? (
              <kbd className="hidden rounded-md bg-primary-foreground/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold sm:inline">
                {shortcut}
              </kbd>
            ) : null}
          </button>
        ) : null}
        {extra}
      </div>
    </div>
  );
}
