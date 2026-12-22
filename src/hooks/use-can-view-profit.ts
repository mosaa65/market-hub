import { useAuth } from "@/lib/auth";

/**
 * الربح وهامشه معلومة إدارية: تظهر للمالك والمدير (ومشرفي المنصة) فقط.
 * أضيق من صلاحية رؤية التكلفة (التي تشمل المحاسب) عمدًا.
 */
export function useCanViewProfit(): boolean {
  const { hasRole, isPlatformAdmin, isPlatformSuperadmin } = useAuth();
  return isPlatformAdmin || isPlatformSuperadmin || hasRole("owner") || hasRole("manager");
}
