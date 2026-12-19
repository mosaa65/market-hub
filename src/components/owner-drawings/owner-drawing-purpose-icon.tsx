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

const ICONS: Record<string, LucideIcon> = {
  HOUSEHOLD: ShoppingBasket,
  HOUSING: Home,
  EDUCATION: GraduationCap,
  MEDICAL: HeartPulse,
  TRAVEL: Plane,
  PERSONAL_PURCHASE: ShoppingBag,
  PERSONAL_DEBT: Receipt,
  CHARITY: HandHeart,
  FAMILY_SUPPORT: Users,
  OTHER: CircleEllipsis,
};

export function OwnerDrawingPurposeIcon({
  purpose,
  className,
}: {
  purpose: string;
  className?: string;
}) {
  const Icon = ICONS[purpose] ?? CircleEllipsis;
  return <Icon className={className} aria-hidden />;
}
