/** Transport — المرحلة 14: وحدات الصنف وأسعاره وباركوده (استبدال save_product_uom_settings). */
import { z } from "zod";
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { sessionFromContext } from "@/server/shared/auth/session";
import { saveProductUomSettings } from "@/server/domains/inventory/application/product-uom-settings.usecase";

const unitSchema = z.object({
  unitId: z.string().uuid(),
  factorToBase: z.number().positive(),
  conversionBasis: z.string().min(1).max(40).nullable().optional(),
  conversionNote: z.string().max(500).nullable().optional(),
  quantityIncrement: z.number().positive().nullable().optional(),
  canSell: z.boolean(),
  canPurchase: z.boolean(),
  defaultSale: z.boolean(),
  defaultPurchase: z.boolean(),
  isBase: z.boolean(),
  salePrice: z.number().nonnegative().nullable().optional(),
  purchasePrice: z.number().nonnegative().nullable().optional(),
});

const barcodeSchema = z.object({
  unitId: z.string().uuid(),
  barcode: z.string().min(1).max(100),
  isPrimary: z.boolean().optional(),
});

const inputSchema = z.object({
  productId: z.string().uuid(),
  units: z.array(unitSchema).min(1).max(20),
  barcodes: z.array(barcodeSchema).max(50),
  companyId: z.literal(1),
});

export const saveProductUomSettingsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(inputSchema.parse)
  .handler(async ({ data, context }) => {
    await saveProductUomSettings(sessionFromContext(context), data);
    return { ok: true as const };
  });
