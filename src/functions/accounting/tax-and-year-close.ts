/** Transport — الضرائب والإقفال السنوي: generate_tax_declaration، settle_tax_period،
 *  pay_tax_settlement (RPC)، وفتح السنة المالية عبر NestJS.
 *  هذه دوال RPC أصلية في قاعدة البيانات (SECURITY DEFINER) وتُستدعى مباشرة عبر Supabase. */
import { supabase } from "@/integrations/supabase/client";
import { nestApi } from "@/lib/api/nest-client";

export const taxDeclarationFn = async (args: { data: { startDate: string; endDate: string } }) => {
  const { data, error } = await (supabase.rpc as any)("generate_tax_declaration", {
    p_start_date: args.data.startDate,
    p_end_date: args.data.endDate,
  });
  if (error) throw new Error(error.message);
  return data;
};

export const settleTaxPeriodFn = async (args: {
  data: {
    startDate: string;
    endDate: string;
    periodNumber: string;
    settlementDate: string;
  };
}) => {
  const { data, error } = await (supabase.rpc as any)("settle_tax_period", {
    p_start_date: args.data.startDate,
    p_end_date: args.data.endDate,
    p_period_number: args.data.periodNumber,
    p_settlement_date: args.data.settlementDate,
  });
  if (error) throw new Error(error.message);
  return { settlementId: data };
};

export const payTaxSettlementFn = async (args: {
  data: { settlementId: string; paymentDate: string; paymentAccount?: string | null };
}) => {
  const { data, error } = await (supabase.rpc as any)("pay_tax_settlement", {
    p_settlement_id: args.data.settlementId,
    p_payment_date: args.data.paymentDate,
    p_payment_account: args.data.paymentAccount ?? "1101",
  });
  if (error) throw new Error(error.message);
  return { journalEntryId: data };
};

// السنوات المالية تُدار من خادم NestJS (فحص جاهزية + قيد إقفال + قفل فترات + سجل تدقيق).
export const openFiscalYearFn = async (args: { data: { year: number } }) => {
  const res = await nestApi.accounting.openFiscalYear({ year: args.data.year });
  return { ok: true as const, year: res.year, periodsCreated: res.periodsCreated };
};
