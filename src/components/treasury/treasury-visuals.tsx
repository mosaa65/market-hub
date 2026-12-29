/**
 * عناصر بصرية مشتركة لشاشة الخزينة: شارة العملة، أيقونة مصدر الحركة،
 * وأيقونة الوعاء الدائرية. كلها دائرية بلون ثابت لكل نوع.
 */
import {
  ArrowLeftRight,
  BadgeDollarSign,
  Briefcase,
  CircleDot,
  Factory,
  HandCoins,
  PiggyBank,
  Receipt,
  ShoppingBag,
  ShoppingCart,
  Sparkles,
  UserRound,
  Wheat,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { VesselAvatar } from "@/components/treasury/vessel-avatar";
import type { TreasuryVesselKind } from "@/lib/treasury/vessel-kinds";
import type { TreasurySourceGroup, TreasuryVesselType } from "@/lib/treasury/register-api";

const CURRENCY_TONES: Record<string, string> = {
  YER: "bg-emerald-500/12 text-emerald-700 border-emerald-500/25 dark:text-emerald-300",
  SAR: "bg-teal-500/12 text-teal-700 border-teal-500/25 dark:text-teal-300",
  USD: "bg-sky-500/12 text-sky-700 border-sky-500/25 dark:text-sky-300",
  EUR: "bg-indigo-500/12 text-indigo-700 border-indigo-500/25 dark:text-indigo-300",
  AED: "bg-amber-500/12 text-amber-700 border-amber-500/25 dark:text-amber-300",
  OMR: "bg-rose-500/12 text-rose-700 border-rose-500/25 dark:text-rose-300",
};
const FALLBACK_TONES = [
  "bg-violet-500/12 text-violet-700 border-violet-500/25 dark:text-violet-300",
  "bg-fuchsia-500/12 text-fuchsia-700 border-fuchsia-500/25 dark:text-fuchsia-300",
  "bg-orange-500/12 text-orange-700 border-orange-500/25 dark:text-orange-300",
  "bg-cyan-500/12 text-cyan-700 border-cyan-500/25 dark:text-cyan-300",
];

export function currencyTone(code: string): string {
  const c = code.trim().toUpperCase();
  if (CURRENCY_TONES[c]) return CURRENCY_TONES[c];
  let h = 0;
  for (const ch of c) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return FALLBACK_TONES[h % FALLBACK_TONES.length];
}

/** دائرة بكود العملة (YER / USD …) بلون ثابت لكل عملة. */
export function CurrencyBadge({
  code,
  size = "md",
  className,
}: {
  code: string;
  size?: "sm" | "md";
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "grid shrink-0 place-items-center rounded-full border font-mono font-black tracking-tight",
        size === "sm" ? "size-6 text-[8px]" : "size-9 text-[10px]",
        currencyTone(code),
        className,
      )}
    >
      {code.trim().toUpperCase().slice(0, 3)}
    </span>
  );
}

const GROUP_META: Record<TreasurySourceGroup, { icon: LucideIcon; tone: string }> = {
  customer: { icon: UserRound, tone: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400" },
  supplier: { icon: HandCoins, tone: "bg-sky-500/12 text-sky-600 dark:text-sky-400" },
  sales: { icon: ShoppingBag, tone: "bg-teal-500/12 text-teal-600 dark:text-teal-400" },
  purchases: { icon: ShoppingCart, tone: "bg-blue-500/12 text-blue-600 dark:text-blue-400" },
  expense: { icon: Receipt, tone: "bg-amber-500/12 text-amber-600 dark:text-amber-400" },
  transfer: { icon: ArrowLeftRight, tone: "bg-violet-500/12 text-violet-600 dark:text-violet-400" },
  payroll: { icon: Briefcase, tone: "bg-orange-500/12 text-orange-600 dark:text-orange-400" },
  drawing: { icon: PiggyBank, tone: "bg-rose-500/12 text-rose-600 dark:text-rose-400" },
  milling: { icon: Wheat, tone: "bg-yellow-500/12 text-yellow-700 dark:text-yellow-400" },
  production: { icon: Factory, tone: "bg-indigo-500/12 text-indigo-600 dark:text-indigo-400" },
  opening: { icon: Sparkles, tone: "bg-slate-500/12 text-slate-600 dark:text-slate-300" },
  fx: { icon: BadgeDollarSign, tone: "bg-cyan-500/12 text-cyan-600 dark:text-cyan-400" },
  other: { icon: CircleDot, tone: "bg-muted text-muted-foreground" },
};

/** دائرة بأيقونة مصدر الحركة (عميل، مورد، مصروف، تحويل…). */
export function SourceGroupIcon({
  group,
  size = "md",
  className,
}: {
  group: TreasurySourceGroup | string;
  size?: "sm" | "md";
  className?: string;
}) {
  const meta = GROUP_META[group as TreasurySourceGroup] ?? GROUP_META.other;
  const Icon = meta.icon;
  return (
    <span
      aria-hidden
      className={cn(
        "grid shrink-0 place-items-center rounded-full",
        size === "sm" ? "size-6" : "size-9",
        meta.tone,
        className,
      )}
    >
      <Icon className={size === "sm" ? "size-3.5" : "size-4"} />
    </span>
  );
}

export function vesselKindOf(type: TreasuryVesselType | "unassigned" | null | undefined) {
  return (type === "bank" ? "BANK" : type === "wallet" ? "WALLET" : "CASH") as TreasuryVesselKind;
}

/** أيقونة الوعاء الدائرية (شعار المحفظة إن عُرف). */
export function VesselDot({
  type,
  name,
  brandKey,
  size = "sm",
  className,
}: {
  type: TreasuryVesselType;
  name?: string | null;
  brandKey?: string | null;
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  return (
    <VesselAvatar
      kind={vesselKindOf(type)}
      brandKey={brandKey}
      names={[name]}
      size={size}
      className={cn("!rounded-full", size === "sm" && "size-8", className)}
    />
  );
}
