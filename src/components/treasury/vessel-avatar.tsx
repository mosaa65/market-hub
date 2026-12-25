import { Banknote, Landmark, Wallet } from "lucide-react";
import { cn } from "@/lib/utils";
import { resolveWalletBrand, type TreasuryVesselKind } from "@/lib/treasury/vessel-kinds";

const KIND_TONE: Record<TreasuryVesselKind, string> = {
  CASH: "border-emerald-500/25 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
  BANK: "border-indigo-500/25 bg-indigo-500/10 text-indigo-600 dark:text-indigo-400",
  WALLET: "border-sky-500/25 bg-sky-500/10 text-sky-600 dark:text-sky-400",
};

export const KIND_BAR: Record<TreasuryVesselKind, string> = {
  CASH: "bg-emerald-500",
  BANK: "bg-indigo-500",
  WALLET: "bg-sky-500",
};

export function VesselKindIcon({
  kind,
  className,
}: {
  kind: TreasuryVesselKind;
  className?: string;
}) {
  const Icon = kind === "CASH" ? Banknote : kind === "BANK" ? Landmark : Wallet;
  return <Icon className={className} />;
}

/**
 * صورة الوعاء: شعار المحفظة إن عُرفت هويتها (جيب، فلوسك، ون كاش)،
 * وإلا أيقونة النوع بلونه.
 */
export function VesselAvatar({
  kind,
  brandKey,
  names = [],
  size = "md",
  className,
}: {
  kind: TreasuryVesselKind;
  brandKey?: string | null;
  names?: (string | null | undefined)[];
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  const brand = kind === "WALLET" ? resolveWalletBrand(brandKey, ...names) : undefined;
  const box =
    size === "sm"
      ? "size-9 rounded-xl"
      : size === "lg"
        ? "size-14 rounded-2xl"
        : "size-11 rounded-2xl";
  const icon = size === "sm" ? "size-4" : size === "lg" ? "size-6" : "size-5";

  if (brand?.logo) {
    return (
      <span
        className={cn(
          "grid shrink-0 place-items-center overflow-hidden border bg-white p-1 shadow-2xs",
          box,
          className,
        )}
        style={{ borderColor: `${brand.accent}40` }}
      >
        <img
          src={brand.logo}
          alt={brand.nameEn}
          className="size-full object-contain"
          loading="lazy"
        />
      </span>
    );
  }
  return (
    <span
      className={cn(
        "grid shrink-0 place-items-center border transition-transform",
        box,
        KIND_TONE[kind],
        className,
      )}
      style={
        brand
          ? {
              color: brand.accent,
              borderColor: `${brand.accent}40`,
              background: `${brand.accent}14`,
            }
          : undefined
      }
    >
      <VesselKindIcon kind={kind} className={icon} />
    </span>
  );
}
