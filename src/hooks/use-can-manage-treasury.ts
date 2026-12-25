import { useAuth } from "@/lib/auth";

/**
 * من يدير الأوعية المالية وطرق الدفع ويُنشئ حسابات الدليل — نفس أدوار
 * سياسات RLS ودوال RPC في قاعدة البيانات (مالك، مدير، محاسب).
 * الواجهة تخفي الأزرار فقط؛ الحماية الفعلية في الخادم.
 */
export function useCanManageTreasury(): boolean {
  const { hasRole, isPlatformAdmin, isPlatformSuperadmin } = useAuth();
  return (
    isPlatformAdmin ||
    isPlatformSuperadmin ||
    hasRole("owner") ||
    hasRole("manager") ||
    hasRole("accountant")
  );
}
