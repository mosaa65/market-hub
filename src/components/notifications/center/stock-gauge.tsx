import { cn } from "@/lib/utils";
import { num } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";

/** مقياس بصري للرصيد مقابل حد الأمان: أحمر للسالب/النفاد وكهرماني تحت الحد. */
export function StockGauge({
  quantity,
  minStock,
  isAr,
  className,
  size = "sm",
}: {
  quantity: number;
  minStock: number;
  isAr: boolean;
  className?: string;
  size?: "sm" | "lg";
}) {
  const negative = quantity < 0;
  const ratio = minStock > 0 ? Math.max(0, Math.min(1, quantity / minStock)) : quantity > 0 ? 1 : 0;
  const bar =
    negative || quantity === 0 ? "bg-rose-500" : ratio < 0.5 ? "bg-orange-500" : "bg-amber-500";
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <div
        className={cn(
          "relative flex-1 overflow-hidden rounded-full bg-muted",
          size === "lg" ? "h-2.5" : "h-1.5",
        )}
        role="meter"
        aria-valuemin={0}
        aria-valuemax={Math.max(1, minStock)}
        aria-valuenow={quantity}
      >
        {negative ? (
          <div className="absolute inset-0 bg-[repeating-linear-gradient(135deg,var(--color-rose-500)_0_6px,transparent_6px_12px)] opacity-50" />
        ) : (
          <div
            className={cn("h-full rounded-full transition-[width] duration-500", bar)}
            style={{ width: `${Math.max(4, ratio * 100)}%` }}
          />
        )}
      </div>
      <span
        className={cn(
          "shrink-0 tabular-nums text-muted-foreground",
          size === "lg" ? "text-xs" : "text-[10.5px]",
        )}
      >
        {toSystemDigits(num(quantity))}
        {minStock > 0 ? (
          <span className="opacity-70"> / {toSystemDigits(num(minStock))}</span>
        ) : null}
        {size === "lg" ? (
          <span className="ms-1">{isAr ? "متوفر / الحد" : "on hand / min"}</span>
        ) : null}
      </span>
    </div>
  );
}
