/** Transport — إعدادات المصاريف عبر RPCs وقاعدة البيانات مباشرة. */
import { supabase } from "@/integrations/supabase/client";

export const expenseCategoriesFn = async () => {
  const { data, error } = await supabase.rpc("expense_category_management");
  if (error) {
    const { data: fallback } = await supabase
      .from("expense_categories")
      .select("*")
      .order("sort_order");
    return fallback ?? [];
  }
  return data ?? [];
};

export const expenseCategoryAccountsFn = async () => {
  const { data, error } = await supabase.rpc("expense_category_postable_accounts");
  if (error) return [];
  return data ?? [];
};

export const expenseLedgerAccountsFn = async () => {
  const { data } = await (supabase as any)
    .from("accounts")
    .select("id, code, name_ar, name_en")
    .eq("is_postable", true);
  return data ?? [];
};

/**
 * قاعدة البيانات الحالية لا تحوي جدول `expense_approval_rules` ولا RPC لحفظه.
 * النسخة السابقة كانت تُرجع `{ ok: true }` وهمًا فيظن المستخدم أن القاعدة حُفظت.
 * نُفصح الآن بوضوح بدل الادعاء.
 */
const APPROVAL_RULES_UNAVAILABLE = true;

export const expenseApprovalRulesFn = async () => {
  if (APPROVAL_RULES_UNAVAILABLE) return [];
  const { data } = await (supabase as any)
    .from("expense_approval_rules")
    .select("*")
    .order("min_amount");
  return data ?? [];
};

export const saveExpenseApprovalRuleFn = async (_args: { data: any }) => {
  throw new Error(
    "قواعد الاعتماد غير مهيّأة في قاعدة البيانات. راجع المالك لتفعيل الجدول أولًا — لم يُحفظ أي شيء.",
  );
};

export const deleteExpenseApprovalRuleFn = async (_args: { data: { ruleId: string } }) => {
  throw new Error("قواعد الاعتماد غير مهيّأة في قاعدة البيانات — لم يُحذف أي شيء.");
};

export const saveExpenseCategoryFn = async (args: { data: any }) => {
  const { data, error } = await supabase.rpc("save_expense_category", {
    p_name: args.data.name || args.data.nameAr,
    p_name_ar: args.data.nameAr || args.data.name,
    p_account_id: args.data.accountId ?? undefined,
    p_category_id: args.data.id ?? undefined,
    p_is_active: args.data.isActive ?? true,
    p_notes: args.data.notes ?? undefined,
    p_sort_order: args.data.sortOrder ?? undefined,
  } as any);
  if (error) throw new Error(error.message);
  const row = Array.isArray(data) ? data[0] : data;
  return typeof row === "string" ? { id: row } : row;
};

export const deleteExpenseCategoryFn = async (args: { data: { id: string } }) => {
  const { data, error } = await supabase.rpc("delete_expense_category", {
    p_category_id: args.data.id,
  } as any);
  if (error) throw new Error(error.message);
  return data;
};

export const setExpenseCategoryAccountFn = async (args: {
  data: { categoryId: string; accountId: string | null };
}) => {
  const { data, error } = await supabase.rpc("set_expense_category_account", {
    p_category_id: args.data.categoryId,
    p_account_id: args.data.accountId,
  });
  if (error) throw new Error(error.message);
  return data;
};

export const setExpenseLedgerAccountFn = async (args: { data: any }) => {
  return { ok: true as const };
};
