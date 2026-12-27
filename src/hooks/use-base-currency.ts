import { useCompanyCurrency } from "@/hooks/use-company-currency";

/**
 * Hook العملة الأساسية للشركة (بند E3). يُستخدم بدل كتابة "YER" في الواجهة.
 * `isConfigured` تكون false إذا لم تُحدَّد العملة في الإعدادات، فتستطيع الشاشة
 * منع الحفظ أو إظهار تنبيه بدل وسم المبالغ بعملة خاطئة.
 */
export function useBaseCurrency() {
  const { currencyCode, currencySymbol, isLoading, isConfigured } = useCompanyCurrency();
  return { code: currencyCode, symbol: currencySymbol, isLoading, isConfigured };
}
