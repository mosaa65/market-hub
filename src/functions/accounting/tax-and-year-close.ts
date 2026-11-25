/** Transport — الضرائب والإقفال السنوي: generate_tax_declaration، settle_tax_period،
 *  pay_tax_settlement، open_fiscal_year، close_fiscal_year.
 *  هذه دوال RPC أصلية في قاعدة البيانات (SECURITY DEFINER) وتُستدعى مباشرة عبر Supabase. */
import { supabase } from "@/integrations/supabase/client";

export const taxDeclarationFn = async (args: { data: { startDate: string; endDate: string } }) => {
  const { data, error } = await supabase.rpc("generate_tax_declaration", {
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
  const { data, error } = await supabase.rpc("settle_tax_period", {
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
  const { data, error } = await supabase.rpc("pay_tax_settlement", {
    p_settlement_id: args.data.settlementId,
    p_payment_date: args.data.paymentDate,
    p_payment_account: args.data.paymentAccount ?? "1101",
  });
  if (error) throw new Error(error.message);
  return { journalEntryId: data };
};

export const openFiscalYearFn = async (args: { data: { year: number } }) => {
  const { data, error } = await supabase.rpc("open_fiscal_year", {
    p_year: args.data.year,
  });
  if (error) throw new Error(error.message);
  return { ok: true as const, year: data };
};

export const closeFiscalYearFn = async (args: { data: { year: number } }) => {
  const { data, error } = await supabase.rpc("close_fiscal_year", {
    p_year: args.data.year,
  });
  if (error) throw new Error(error.message);
  return { ok: true as const, message: data };
};
