import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { BASKET_TONES, type BasketTone } from "@/components/milling/milling-basket-line";

const ROW_STRIP: Record<BasketTone, string> = {
  primary: "bg-primary",
  violet: "bg-violet-500",
  sky: "bg-sky-500",
  amber: "bg-amber-500",
  slate: "bg-muted-foreground",
};

/**
 * صف بند في حاوية «الأجور وتكاليف التشغيل» — بنفس هيكل صفوف مواد التعبئة
 * حتى تتطابق الأعمدة بين الحاويات:
 *
 *   (●)  الاسم [النوع]            [الكمية] × [السعر]   الإجمالي   [إجراء]
 *        معلومة الاحتساب                                وصفه
 *
 * الأيقونة دائرية بلون نوع البند، والحقول بعرض ثابت (w-24) مثل بقية البنود.
 */
export function MillingChargeRow({
  tone,
  icon,
  badge,
  title,
  titleSuffix,
  meta,
  controls,
  total,
  totalCaption,
  action,
  invalid,
  children,
}: {
  tone: BasketTone;
  icon: ReactNode;
  badge?: string;
  title: ReactNode;
  titleSuffix?: ReactNode;
  meta?: ReactNode;
  controls?: ReactNode;
  total: ReactNode;
  totalCaption?: ReactNode;
  /** زر صغير بعرض عمود الحذف في مواد التعبئة (إعادة الاحتساب مثلاً). */
  action?: ReactNode;
  invalid?: boolean;
  /** محتوى إضافي ظاهر تحت الصف (توزيع الديزل). */
  children?: ReactNode;
}) {
  const t = BASKET_TONES[tone];
  return (
    <li
      className={cn(
        "group relative px-3 py-2 animate-in fade-in-0 duration-200 hover:bg-muted/25",
        invalid && "bg-rose-500/[0.04]",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "absolute inset-y-2 start-0 w-[3px] rounded-full opacity-0 transition group-hover:opacity-60",
          ROW_STRIP[tone],
        )}
      />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-48 items-center gap-2.5">
          <span
            aria-hidden
            className={cn(
              "grid size-8 shrink-0 place-items-center rounded-full ring-1 [&_svg]:size-4",
              t.icon,
            )}
          >
            {icon}
          </span>
          <div className="min-w-0">
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="truncate text-[13px] font-bold text-foreground">{title}</span>
              {titleSuffix}
              {badge ? (
                <span
                  className={cn(
                    "shrink-0 rounded-full px-1.5 py-px text-[9px] font-bold leading-4",
                    t.kind,
                  )}
                >
                  {badge}
                </span>
              ) : null}
            </span>
            {meta ? (
              <span className="mt-0.5 flex min-w-0 flex-wrap items-center gap-1.5 text-[10.5px] text-muted-foreground">
                {meta}
              </span>
            ) : null}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {controls}
          <div className="min-w-[4.5rem] text-end">
            <span
              className={cn(
                "block font-mono text-[13px] font-bold tabular-nums [unicode-bidi:isolate]",
                invalid ? "text-rose-600 dark:text-rose-400" : t.total,
              )}
            >
              {total}
            </span>
            {totalCaption ? (
              <span className="block text-[9.5px] text-muted-foreground">{totalCaption}</span>
            ) : null}
          </div>
          <span className="grid size-7 shrink-0 place-items-center">{action}</span>
        </div>
      </div>
      {children}
    </li>
  );
}

/** قيمة قراءة فقط بعرض حقل البند (w-24) — الكمية المحسوبة أو السعر الثابت. */
export function ChargeValueCell({ children, title }: { children: ReactNode; title?: string }) {
  return (
    <span
      title={title}
      className="inline-flex h-8 w-24 items-center justify-center gap-1 rounded-lg bg-muted/40 px-2 font-mono text-xs font-bold tabular-nums text-foreground ring-1 ring-border/60 [unicode-bidi:isolate]"
    >
      {children}
    </span>
  );
}

/** حقل البند — نفس حقول مواد التعبئة. */
export const CHARGE_INPUT_CLASS =
  "h-8 w-full rounded-lg border-border/70 bg-surface px-2 text-center text-xs font-bold tabular-nums [text-align:center] [direction:ltr] focus:border-primary/60 focus:ring-2 focus:ring-primary/15";

export function ChargeTimes() {
  return (
    <span aria-hidden className="text-[11px] font-black text-muted-foreground/60">
      ×
    </span>
  );
}
