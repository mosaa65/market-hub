import { cn } from "@/lib/utils";
import { itemRoleLabel } from "@/components/item-role-badge";
import { itemRoleVisual } from "@/components/products/item-role-visual";

const SIZES = {
  xs: { box: "size-7", icon: "size-3.5" },
  sm: { box: "size-9", icon: "size-4" },
  md: { box: "size-11", icon: "size-5" },
} as const;

/**
 * أيقونة الصنف الدائرية — بنفس أسلوب صور العملاء والموردين: دائرة شفافة
 * بتدرّج لون الدور وحلقة رفيعة، وتمتلئ باللون عند تحديد الصف.
 */
export function ItemRoleAvatar({
  itemClass,
  itemNature,
  inventoryPolicy,
  active = false,
  size = "sm",
  isRtl = true,
  className,
}: {
  itemClass?: string | null;
  itemNature?: string | null;
  inventoryPolicy?: string | null;
  active?: boolean;
  size?: keyof typeof SIZES;
  isRtl?: boolean;
  className?: string;
}) {
  const visual = itemRoleVisual(itemClass, itemNature, inventoryPolicy);
  const Icon = visual.icon;
  const dims = SIZES[size];
  return (
    <span
      aria-hidden
      title={itemRoleLabel(itemClass, itemNature, inventoryPolicy, isRtl)}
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
