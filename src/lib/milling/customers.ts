/**
 * عملاء المطحنة — مصدر واحد لقائمة العملاء في كل شاشات المطحنة.
 *
 * المطحنة تعمل بالأمانات (حبوب مودعة باسم عميل محدد ورصيد يُتابَع لاحقاً)،
 * فلا معنى فيها للعميل النقدي العابر: يُستبعد من كل قوائم اختيار العملاء.
 */
import { supabase } from "@/integrations/supabase/client";

/** اسم الجهة النقدية الافتراضية (عميل نقدي / زبون نقدي / cash / walk-in). */
const CASH_CUSTOMER_NAME =
  /^\s*(?:عميل|زبون)\s+نقدي\s*$|^\s*(?:cash|walk-?in)(?:\s+customer)?\s*$/i;

export interface MillingCustomerOption {
  id: string;
  name: string;
  phone?: string | null;
  balance?: number | null;
  credit_limit?: number | null;
  is_system?: boolean | null;
}

/** هل هذا هو العميل النقدي (حساب النظام أو الاسم الافتراضي للجهة النقدية)؟ */
export function isCashCustomer(
  customer: { is_system?: boolean | null; name?: string | null } | null | undefined,
): boolean {
  if (!customer) return false;
  return Boolean(customer.is_system) || CASH_CUSTOMER_NAME.test(customer.name ?? "");
}

/** يستبعد العميل النقدي من قائمة عملاء. */
export function withoutCashCustomers<
  T extends { is_system?: boolean | null; name?: string | null },
>(list: readonly T[] | null | undefined): T[] {
  return (list ?? []).filter((c) => !isCashCustomer(c));
}

/** مفتاح كاش موحّد لعملاء المطحنة (الاستلام، الطحن، التسليم). */
export const MILLING_CUSTOMERS_QUERY_KEY = ["milling", "customers"] as const;

/** عملاء المطحنة النشطون — بدون العميل النقدي — بحقول موحّدة لكل الشاشات. */
export async function fetchMillingCustomers(): Promise<MillingCustomerOption[]> {
  const { data, error } = await supabase
    .from("customers")
    .select("id, name, phone, balance, credit_limit, is_system")
    .eq("is_active", true)
    .order("name");
  if (error) throw error;
  return withoutCashCustomers((data ?? []) as MillingCustomerOption[]);
}
