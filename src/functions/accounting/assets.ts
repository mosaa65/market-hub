/** Transport — الأصول الثابتة والعقود المقدمة: activate_fixed_asset، dispose_fixed_asset،
 *  run_depreciation، run_batch_depreciation، activate_prepaid_contract،
 *  run_contract_amortization، run_batch_amortization.
 *  كلها دوال RPC أصلية في القاعدة تُستدعى مباشرة، ما عدا التفعيل الجديد للعقود
 *  المقدمة (activate_prepaid_contract) ينفّذ عبر نقطة نهاية NestJS. */
import { supabase } from "@/integrations/supabase/client";
import { nestApi } from "@/lib/api/nest-client";

export const activateFixedAssetFn = async (args: { data: { assetId: string } }) => {
  const { data, error } = await (supabase.rpc as any)("activate_fixed_asset", {
    p_asset_id: args.data.assetId,
  });
  if (error) throw new Error(error.message);
  return { ok: true as const, changed: data };
};

export const disposeFixedAssetFn = async (args: {
  data: {
    assetId: string;
    disposalDate: string;
    proceeds?: number | null;
    proceedsAccount?: string | null;
  };
}) => {
  const { data, error } = await (supabase.rpc as any)("dispose_fixed_asset", {
    p_asset_id: args.data.assetId,
    p_disposal_date: args.data.disposalDate,
    p_proceeds: args.data.proceeds ?? 0,
    p_proceeds_account: args.data.proceedsAccount ?? "1101",
  });
  if (error) throw new Error(error.message);
  return { journalEntryId: data };
};

export const runDepreciationFn = async (args: { data: { assetId: string; date: string } }) => {
  const { data, error } = await (supabase.rpc as any)("run_depreciation", {
    p_asset_id: args.data.assetId,
    p_date: args.data.date,
  });
  if (error) throw new Error(error.message);
  return { journalEntryId: data };
};

export const runBatchDepreciationFn = async (args: { data: { date: string } }) => {
  const { data, error } = await (supabase.rpc as any)("run_batch_depreciation", {
    p_date: args.data.date,
  });
  if (error) throw new Error(error.message);
  return { ok: true as const, result: data };
};

export const activatePrepaidContractFn = async (args: { data: { contractId: string } }) => {
  const { ok } = await nestApi.accounting.activatePrepaidContract({
    contractId: args.data.contractId,
  });
  return { ok };
};

export const runContractAmortizationFn = async (args: {
  data: { contractId: string; date: string };
}) => {
  const { data, error } = await (supabase.rpc as any)("run_contract_amortization", {
    p_contract_id: args.data.contractId,
    p_date: args.data.date,
  });
  if (error) throw new Error(error.message);
  return { journalEntryId: data };
};

export const runBatchAmortizationFn = async (args: { data: { date: string } }) => {
  const { data, error } = await (supabase.rpc as any)("run_batch_amortization", {
    p_date: args.data.date,
  });
  if (error) throw new Error(error.message);
  return { ok: true as const, result: data };
};
