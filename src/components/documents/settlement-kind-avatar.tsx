import { cn } from "@/lib/utils";
import {
  settlementKindVisual,
  type SettlementKind,
} from "@/components/documents/settlement-kind-visual";

const SIZES = {
  xs: { box: "size-7", icon: "size-3.5" },
  sm: { box: "size-9", icon: "size-4" },
  md: { box: "size-11", icon: "size-5" },
} as const;

/**
 * أيقونة طريقة السداد / القناة المالية الدائرية — بنفس أسلوب `ItemRoleAvatar`:
 * دائرة شفافة بتدرّج اللون وحلقة رفيعة، وتمتلئ باللون عند تحديد الصف.
 */
export function SettlementKindAvatar({
  kind,
  active = false,
  size = "sm",
  isRtl = true,
  title,
  className,
}: {
  kind: SettlementKind;
  active?: boolean;
  size?: keyof typeof SIZES;
  isRtl?: boolean;
  title?: string;
  className?: string;
}) {
  const visual = settlementKindVisual(kind);
  const Icon = visual.icon;
  const dims = SIZES[size];
  return (
    <span
      aria-hidden
      title={title ?? (isRtl ? visual.labelAr : visual.labelEn)}
      className={cn(
        "relative grid shrink-0 place-items-center rounded-full ring-1 backdrop-blur-sm transition-all duration-200",
        dims.box,
        active ? cn(visual.avatarActiveClass, "scale-105 shadow-md") : visual.avatarClass,
        className,
      )}
    >
      <Icon className={dims.icon} strokeWidth={2.1} />
    </span>
  );
}

/** شارة نصية صغيرة لطريقة السداد بنفس لون الأيقونة. */
export function SettlementKindBadge({
  kind,
  isRtl,
  className,
}: {
  kind: SettlementKind;
  isRtl: boolean;
  className?: string;
}) {
  const visual = settlementKindVisual(kind);
  const Icon = visual.icon;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full border px-1.5 py-0.5 text-[9px] font-bold",
        visual.badgeClass,
        className,
      )}
    >
      <Icon className="size-2.5" strokeWidth={2.4} />
      {isRtl ? visual.labelAr : visual.labelEn}
    </span>
  );
}
