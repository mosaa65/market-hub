import {
  CircleEllipsis,
  GraduationCap,
  HandHeart,
  HeartPulse,
  Home,
  type LucideIcon,
  Plane,
  Receipt,
  ShoppingBag,
  ShoppingBasket,
  Users,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { OwnerDrawingPurpose } from "@/lib/owner-drawings/purposes";

export interface PurposeVisual {
  icon: LucideIcon;
  /** تدرّج الدائرة اللونية (أيقونة بيضاء على خلفية ملونة متدرجة). */
  gradient: string;
  /** لون الشارة الخفيف المتوافق مع الوضعين الفاتح والداكن. */
  tint: string;
  /** لون الحلقة الخفيفة عند التحديد أو التركيز. */
  ring: string;
  /** لون نقطة الحالة أو الشريط الجانبي الدقيق. */
  dot: string;
}

const DEFAULT_VISUAL: PurposeVisual = {
  icon: CircleEllipsis,
  gradient: "from-slate-500 to-slate-600",
  tint: "border-slate-500/25 bg-slate-500/10 text-slate-700 dark:text-slate-300",
  ring: "ring-slate-500/30",
  dot: "bg-slate-500",
};

export const OWNER_DRAWING_PURPOSE_VISUAL: Record<OwnerDrawingPurpose, PurposeVisual> = {
  HOUSEHOLD: {
    icon: ShoppingBasket,
    gradient: "from-amber-400 to-orange-500",
    tint: "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300",
    ring: "ring-amber-500/35",
    dot: "bg-amber-500",
  },
  HOUSING: {
    icon: Home,
    gradient: "from-violet-500 to-purple-700",
    tint: "border-violet-500/25 bg-violet-500/10 text-violet-700 dark:text-violet-300",
    ring: "ring-violet-500/35",
    dot: "bg-violet-500",
  },
  EDUCATION: {
    icon: GraduationCap,
    gradient: "from-sky-500 to-indigo-600",
    tint: "border-sky-500/25 bg-sky-500/10 text-sky-700 dark:text-sky-300",
    ring: "ring-sky-500/35",
    dot: "bg-sky-500",
  },
  MEDICAL: {
    icon: HeartPulse,
    gradient: "from-rose-500 to-red-600",
    tint: "border-rose-500/25 bg-rose-500/10 text-rose-700 dark:text-rose-300",
    ring: "ring-rose-500/35",
    dot: "bg-rose-500",
  },
  TRAVEL: {
    icon: Plane,
    gradient: "from-cyan-500 to-blue-600",
    tint: "border-cyan-500/25 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300",
    ring: "ring-cyan-500/35",
    dot: "bg-cyan-500",
  },
  PERSONAL_PURCHASE: {
    icon: ShoppingBag,
    gradient: "from-fuchsia-500 to-pink-600",
    tint: "border-fuchsia-500/25 bg-fuchsia-500/10 text-fuchsia-700 dark:text-fuchsia-300",
    ring: "ring-fuchsia-500/35",
    dot: "bg-fuchsia-500",
  },
  PERSONAL_DEBT: {
    icon: Receipt,
    gradient: "from-slate-500 to-slate-700",
    tint: "border-slate-500/25 bg-slate-500/10 text-slate-700 dark:text-slate-300",
    ring: "ring-slate-500/35",
    dot: "bg-slate-500",
  },
  CHARITY: {
    icon: HandHeart,
    gradient: "from-emerald-500 to-teal-600",
    tint: "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
    ring: "ring-emerald-500/35",
    dot: "bg-emerald-500",
  },
  FAMILY_SUPPORT: {
    icon: Users,
    gradient: "from-teal-500 to-cyan-600",
    tint: "border-teal-500/25 bg-teal-500/10 text-teal-700 dark:text-teal-300",
    ring: "ring-teal-500/35",
    dot: "bg-teal-500",
  },
  OTHER: DEFAULT_VISUAL,
};

export function purposeVisual(purpose: string | null | undefined): PurposeVisual {
  return OWNER_DRAWING_PURPOSE_VISUAL[(purpose ?? "") as OwnerDrawingPurpose] ?? DEFAULT_VISUAL;
}

export function OwnerDrawingPurposeIcon({
  purpose,
  className,
}: {
  purpose: string;
  className?: string;
}) {
  const Icon = purposeVisual(purpose).icon;
  return <Icon className={className} aria-hidden />;
}

/**
 * أفاتار دائري ملوّن لغرض السحب — مطابق لهوية `CategoryAvatar` في المصروفات.
 */
export function OwnerDrawingPurposeAvatar({
  purpose,
  className,
  iconClassName,
  muted,
}: {
  purpose: string;
  className?: string;
  iconClassName?: string;
  muted?: boolean;
}) {
  const visual = purposeVisual(purpose);
  const Icon = visual.icon;
  return (
    <span
      className={cn(
        "grid shrink-0 place-items-center overflow-hidden rounded-full shadow-sm ring-1 ring-black/5",
        muted
          ? "bg-muted text-muted-foreground"
          : cn("bg-gradient-to-br text-white", visual.gradient),
        className ?? "size-8",
      )}
      aria-hidden="true"
    >
      <Icon className={cn("size-[48%]", iconClassName)} strokeWidth={2.2} />
    </span>
  );
}
