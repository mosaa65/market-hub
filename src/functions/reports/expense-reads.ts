import { supabase } from '@/integrations/supabase/client'; export const listExpensesFn = async (args: { data: any }) => { const { data } = await supabase.rpc('list_expenses', { p_limit: args?.data?.limit ?? 50 } as any); return (data ?? []) as any[]; }; export const expenseDetailFn = async (args: { data: { entryId: string } }) => { const { data } = await supabase.rpc('expense_detail', { p_entry_id: args.data.entryId }); return data as any; }; export const expenseSummaryFn = async (args: { data: any }) => { const { data } = await supabase.rpc('expense_summary', {} as any); return (data ?? {}) as any; }; export const expenseReportGroupedFn = async () => []; export const expenseLookupsFn = async () => { const { data } = await supabase.rpc('expense_lookups', { p_include_archived: false }); return (data ?? {}) as any; }; export const millingServiceCostFn = async () => ({ cost: 0 });

export const expenseReportFn = async (args: { data: any }) => {
  return [] as any[];
};
