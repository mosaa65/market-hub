/** Transport — المرحلة 13.2 (جزء 2-ب / 9b): الأصول الثابتة والعقود المقدمة.
 *  استبدال: activate_fixed_asset، dispose_fixed_asset، run_depreciation،
 *  run_batch_depreciation، activate_prepaid_contract، run_contract_amortization،
 *  run_batch_amortization. */
import { z } from "zod";
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { sessionFromContext } from "@/server/shared/auth/session";
import {
  activateFixedAsset,
  activatePrepaidContract,
  disposeFixedAsset,
  runBatchAmortization,
  runBatchDepreciation,
  runContractAmortization,
  runDepreciation,
} from "@/server/domains/accounting/application/assets.usecases";

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const activateFixedAssetFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ assetId: z.string().uuid() }).parse)
  .handler(async ({ data, context }) =>
    activateFixedAsset(sessionFromContext(context), data.assetId),
  );

export const disposeFixedAssetFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      assetId: z.string().uuid(),
      disposalDate: dateSchema,
      proceeds: z.number().nonnegative().nullable().optional(),
      proceedsAccount: z.string().nullable().optional(),
    }).parse,
  )
  .handler(async ({ data, context }) =>
    disposeFixedAsset(sessionFromContext(context), {
      assetId: data.assetId,
      disposalDate: data.disposalDate,
      proceeds: data.proceeds ?? 0,
      proceedsAccount: data.proceedsAccount ?? "1101",
    }),
  );

export const runDepreciationFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ assetId: z.string().uuid(), date: dateSchema }).parse)
  .handler(async ({ data, context }) =>
    runDepreciation(sessionFromContext(context), data.assetId, data.date),
  );

export const runBatchDepreciationFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ date: dateSchema }).parse)
  .handler(async ({ data, context }) =>
    runBatchDepreciation(sessionFromContext(context), data.date),
  );

export const activatePrepaidContractFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ contractId: z.string().uuid() }).parse)
  .handler(async ({ data, context }) =>
    activatePrepaidContract(sessionFromContext(context), data.contractId),
  );

export const runContractAmortizationFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ contractId: z.string().uuid(), date: dateSchema }).parse)
  .handler(async ({ data, context }) =>
    runContractAmortization(sessionFromContext(context), data.contractId, data.date),
  );

export const runBatchAmortizationFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ date: dateSchema }).parse)
  .handler(async ({ data, context }) =>
    runBatchAmortization(sessionFromContext(context), data.date),
  );
