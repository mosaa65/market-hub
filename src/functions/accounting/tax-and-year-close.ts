/** Transport — المرحلة 13.2 (جزء 2-ب / 9b): الضرائب والإقفال السنوي.
 *  استبدال: generate_tax_declaration، settle_tax_period، pay_tax_settlement،
 *  open_fiscal_year، close_fiscal_year. */
import { z } from "zod";
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { sessionFromContext } from "@/server/shared/auth/session";
import {
  closeFiscalYear,
  generateTaxDeclaration,
  openFiscalYear,
  payTaxSettlement,
  settleTaxPeriod,
} from "@/server/domains/accounting/application/tax-and-year-close.usecases";

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const yearSchema = z.number().int().min(1900).max(2999);

export const taxDeclarationFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ startDate: dateSchema, endDate: dateSchema }).parse)
  .handler(async ({ data, context }) =>
    generateTaxDeclaration(sessionFromContext(context), data.startDate, data.endDate),
  );

export const settleTaxPeriodFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      startDate: dateSchema,
      endDate: dateSchema,
      periodNumber: z.string().min(1),
      settlementDate: dateSchema,
    }).parse,
  )
  .handler(async ({ data, context }) => settleTaxPeriod(sessionFromContext(context), data));

export const payTaxSettlementFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      settlementId: z.string().uuid(),
      paymentDate: dateSchema,
      paymentAccount: z.string().nullable().optional(),
    }).parse,
  )
  .handler(async ({ data, context }) =>
    payTaxSettlement(sessionFromContext(context), {
      settlementId: data.settlementId,
      paymentDate: data.paymentDate,
      paymentAccount: data.paymentAccount ?? "1101",
    }),
  );

export const openFiscalYearFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ year: yearSchema }).parse)
  .handler(async ({ data, context }) => openFiscalYear(sessionFromContext(context), data.year));

export const closeFiscalYearFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ year: yearSchema }).parse)
  .handler(async ({ data, context }) => closeFiscalYear(sessionFromContext(context), data.year));
