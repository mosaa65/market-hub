/**
 * الهوية البصرية لأمانات الحبوب في المطحنة: سنبلة بلون ذهبي دافئ.
 *
 * تُستخدم في الباحث وبنود السند وملخص الاستلام حتى تحمل كل أجزاء الشاشة نفس
 * الإيحاء: «هذه حبوب العميل محفوظة لدينا أمانة» — لا بضاعة المنشأة.
 */
import { ShieldCheck, Wheat } from "lucide-react";
import { cn } from "@/lib/utils";

const AVATAR_SIZES = {
  xs: { box: "size-7", icon: "size-3.5" },
  sm: { box: "size-9", icon: "size-[18px]" },
  md: { box: "size-11", icon: "size-5" },
} as const;

export function CustodyGrainAvatar({
  active = false,
  size = "sm",
  className,
}: {
  active?: boolean;
  size?: keyof typeof AVATAR_SIZES;
  className?: string;
}) {
  const dims = AVATAR_SIZES[size];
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
