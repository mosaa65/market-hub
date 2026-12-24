/**
 * الهوية البصرية لأمانات الحبوب في المطحنة: سنبلة بلون ذهبي دافئ.
 *
 * تُستخدم في الباحث وبنود السند وملخص الاستلام حتى تحمل كل أجزاء الشاشة نفس
 * الإيحاء: «هذه حبوب العميل محفوظة لدينا أمانة» — لا بضاعة المنشأة.
 */
import { Package, ShieldCheck, Wheat } from "lucide-react";
import { cn } from "@/lib/utils";
import { isRawGrainClass } from "./custody-grain-format";

const AVATAR_SIZES = {
  xs: { box: "size-7", icon: "size-3.5" },
  sm: { box: "size-9", icon: "size-[18px]" },
  md: { box: "size-11", icon: "size-5" },
} as const;

export function CustodyGrainAvatar({
  active = false,
  size = "sm",
  variant = "grain",
  className,
}: {
  active?: boolean;
  size?: keyof typeof AVATAR_SIZES;
  /** grain: سنبلة ذهبية للحبوب الخام، product: كيس أخضر لنواتج الطحن. */
  variant?: "grain" | "product";
  className?: string;
}) {
  const dims = AVATAR_SIZES[size];
  if (variant === "product") {
    return (
      <span
        aria-hidden
        className={cn(
          "relative grid shrink-0 place-items-center rounded-full ring-1 transition-all duration-200",
          dims.box,
          active
            ? "scale-105 bg-gradient-to-br from-emerald-400 to-teal-600 text-white shadow-md shadow-emerald-500/25 ring-emerald-500/40"
            : "bg-gradient-to-br from-emerald-300/30 via-emerald-400/15 to-teal-500/5 text-emerald-600 ring-emerald-500/25 dark:text-emerald-300",
          className,
        )}
      >
        <Package className={dims.icon} strokeWidth={2.1} />
      </span>
    );
  }
  return (
    <span
      aria-hidden
      className={cn(
        "relative grid shrink-0 place-items-center rounded-full ring-1 transition-all duration-200",
        dims.box,
        active
          ? "scale-105 bg-gradient-to-br from-amber-400 to-amber-600 text-white shadow-md shadow-amber-500/25 ring-amber-500/40"
          : "bg-gradient-to-br from-amber-300/30 via-amber-400/15 to-yellow-500/5 text-amber-600 ring-amber-500/25 dark:text-amber-300",
        className,
      )}
    >
      <Wheat className={dims.icon} strokeWidth={2.1} />
    </span>
  );
}

/** شارة «أمانة» — الحبوب مملوكة للعميل ومحفوظة لدينا. */
export function CustodyBadge({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-0.5 rounded-md border border-amber-500/30 bg-amber-500/10 px-1.5 py-px text-[10px] font-bold text-amber-700 dark:text-amber-300",
        className,
      )}
      title="حبوب مملوكة للعميل ومحفوظة لدى المطحنة أمانة"
    >
      <ShieldCheck className="size-2.5" strokeWidth={2.5} />
      أمانة
    </span>
  );
}

/** شارة نوع صنف الأمانة: «حبوب خام» ذهبية أو «ناتج طحن» خضراء. */
export function CustodyClassBadge({
  itemClass,
  className,
}: {
  itemClass?: string | null;
  className?: string;
}) {
  const raw = isRawGrainClass(itemClass);
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-0.5 rounded-md border px-1.5 py-px text-[10px] font-bold",
        raw
          ? "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
          : "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
        className,
      )}
    >
      {raw ? (
        <Wheat className="size-2.5" strokeWidth={2.5} />
      ) : (
        <Package className="size-2.5" strokeWidth={2.5} />
      )}
      {raw ? "حبوب خام" : itemClass === "BY_PRODUCT" ? "ناتج ثانوي" : "ناتج طحن"}
    </span>
  );
}
