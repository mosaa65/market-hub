/**
 * طبقة قراءة المصروفات — استدعاءات RPC حقيقية بكل المعاملات.
 *
 * الإصلاح: النسخة السابقة كانت تمرر `p_limit` فقط في `list_expenses`، وتستدعي
 * `expense_summary` بلا معاملات، وتُرجع مصفوفة فارغة في `expense_report`، وتُرجع
 * `{ cost: 0 }` وهميًا في تكلفة الطحن. النتيجة كانت: فلاتر لا تعمل، ترقيم لا
 * يعمل، تقرير فارغ. الآن كل معامل يُمرَّر بالاسم الدقيق لعقد قاعدة البيانات.
 */
import { supabase } from "@/integrations/supabase/client";

export const listExpensesFn = async (args: { data: any }) => {
  const d = args?.data ?? {};
  const { data, error } = await supabase.rpc("list_expenses", {
    p_search: d.search ?? null,
    p_status: d.status ?? null,
    p_category_id: d.categoryId ?? null,
    p_warehouse_id: d.warehouseId ?? null,
    p_cost_center_id: d.costCenterId ?? null,
    p_project_id: d.projectId ?? null,
    p_supplier_id: d.supplierId ?? null,
    p_employee_id: d.employeeId ?? null,
    p_payment_state: d.paymentState ?? null,
    p_date_from: d.dateFrom ?? null,
    p_date_to: d.dateTo ?? null,
    p_amount_min: d.amountMin ?? null,
    p_amount_max: d.amountMax ?? null,
    p_limit: d.limit ?? 50,
    p_cursor_date: d.cursorDate ?? null,
    p_cursor_id: d.cursorId ?? null,
  } as any);
  if (error) throw new Error(error.message);
  return (data ?? []) as any[];
};

export const expenseDetailFn = async (args: { data: { entryId: string } }) => {
  const { data, error } = await supabase.rpc("expense_detail", {
    p_entry_id: args.data.entryId,
  });
  if (error) throw new Error(error.message);
  return data as any;
};

export const expenseSummaryFn = async (args: { data: any }) => {
  const d = args?.data ?? {};
  const { data, error } = await supabase.rpc("expense_summary", {
    p_date_from: d.dateFrom ?? null,
    p_date_to: d.dateTo ?? null,
    p_warehouse_id: d.warehouseId ?? null,
  } as any);
  if (error) throw new Error(error.message);
  return (data ?? {}) as any;
};

const expenseReportGroupedFn = async () => [];

export const expenseLookupsFn = async () => {
  const { data, error } = await supabase.rpc("expense_lookups", { p_include_archived: false });
  if (error) throw new Error(error.message);
  return (data ?? {}) as any;
};

/**
 * لا يوجد RPC لتقرير تكلفة خدمة الطحن في هذه القاعدة. نُعيد null بدل
 * إرجاع { cost: 0 } الوهمي الذي كان يوهم المستخدم بوجود تقرير يعمل.
 */
export const millingServiceCostFn = async (_args: { data: any }) => null as any;

export const expenseReportFn = async (args: { data: any }) => {
  const d = args?.data ?? {};
  const { data, error } = await (supabase.rpc as any)("expense_report", {
    p_group_by: d.groupBy ?? "category",
    p_date_from: d.dateFrom ?? null,
    p_date_to: d.dateTo ?? null,
    p_status: d.status ?? null,
    p_warehouse_id: d.warehouseId ?? null,
    p_cost_center_id: d.costCenterId ?? null,
    p_project_id: d.projectId ?? null,
    p_limit: d.limit ?? 200,
  } as any);
  if (error) throw new Error(error.message);
  return (data ?? []) as any[];
};
