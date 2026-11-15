/** Transport — المرحلة 4: مستند أرصدة أول المدة (استبدال create/update_opening_balance). */
import { z } from "zod";
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { sessionFromContext } from "@/server/shared/auth/session";
import {
  createOpeningBalance,
  updateOpeningBalance,
} from "@/server/domains/stock/application/stock.usecases";

const lineSchema = z.record(z.string(), z.unknown());

/**
 * توحيد أسماء حقول السطر قبل وصولها لطبقة التطبيق.
 *
 * الواجهة ترسل snake_case (product_id, warehouse_id, ...) — متوافقة مع أعمدة
 * جدول opening_balance_lines — بينما OpeningLineInput في طبقة التطبيق
 * يتوقع camelCase (productId, warehouseId, ...). بدون هذا التحويل يفشل
 * validateOpeningLine بالخطأ المضلّل «Stock opening line requires an item,
 * warehouse and positive quantity» رغم أن البيانات كاملة وصحيحة.
 */
function normalizeOpeningLine(raw: Record<string, unknown>): Record<string, unknown> {
  const pick = (camel: string, snake: string): unknown =>
    raw[camel] !== undefined && raw[camel] !== null ? raw[camel] : raw[snake];
  return {
    section: raw.section,
    side: pick("side", "side") ?? null,
    refType: pick("refType", "ref_type") ?? null,
    refId: pick("refId", "ref_id") ?? null,
    productId: pick("productId", "product_id") ?? null,
    warehouseId: pick("warehouseId", "warehouse_id") ?? null,
    customerId: pick("customerId", "customer_id") ?? null,
    supplierId: pick("supplierId", "supplier_id") ?? null,
    cashboxId: pick("cashboxId", "cashbox_id") ?? null,
    bankAccountId: pick("bankAccountId", "bank_account_id") ?? null,
    description: pick("description", "description") ?? null,
    quantity: pick("quantity", "quantity") ?? null,
    unitCost: pick("unitCost", "unit_cost") ?? null,
    amount: pick("amount", "amount") ?? null,
    ledgerAccountCode: pick("ledgerAccountCode", "ledger_account_code") ?? null,
  };
}

const inputSchema = z.object({
  op: z.enum(["create", "update"]),
  documentId: z.string().uuid().optional(),
  effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  lines: z.array(lineSchema).min(1),
  notes: z.string().nullable().optional(),
});

export const openingBalanceFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(inputSchema.parse)
  .handler(async ({ data, context }) => {
    const lines = data.lines.map(normalizeOpeningLine);

    if (data.op === "update") {
      if (!data.documentId) throw new Error("documentId مطلوب للتحديث");
      const { documentId } = await updateOpeningBalance(sessionFromContext(context), {
        documentId: data.documentId,
        effectiveDate: data.effectiveDate,
        lines,
        notes: data.notes ?? null,
      });
      return { ok: true as const, documentId };
    }
    const { documentId } = await createOpeningBalance(sessionFromContext(context), {
      effectiveDate: data.effectiveDate,
      lines,
      notes: data.notes ?? null,
    });
    return { ok: true as const, documentId };
  });
