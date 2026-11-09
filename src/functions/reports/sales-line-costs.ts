/** Transport — المرحلة 13.2 (جزء 2-ب): تكلفة أسطر فواتير البيع.
 *  استبدال `sales_line_cost(p_item_id, p_invoice_id, p_quantity, p_line_type)`.
 *
 *  الأصل STABLE SECURITY DEFINER يعيد numeric أو NULL (لا تكلفة معروفة)،
 *  وViewان (sales_register / service_revenue) يقرآنه في SELECT المستخدم — لذلك
 *  لم يُسحب منه EXECUTE في 031 (View يُنفَّذ بصلاحية المستدعي).
 *  تقرير الربحية كان يستدعيها سطرًا سطرًا عبر الشبكة؛ هنا تُحسب كل الأسطر في
 *  طلب واحد بنفس القواعد حرفيًا: (أ) تكلفة حركة الصرف الفعلية على الفاتورة،
 *  (ب) كلفة STANDARD المعلنة فقط، (ج) NULL — لا تخمين. */
import { z } from "zod";
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { sessionFromContext } from "@/server/shared/auth/session";
import { withTransaction } from "@/server/shared/db/transaction";

const inputSchema = z.object({
  lines: z
    .array(
      z.object({
        productId: z.string().uuid().nullable(),
        invoiceId: z.string().uuid(),
        quantity: z.number(),
        lineType: z.string().nullable().optional(),
      }),
    )
    .max(5000),
});

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export const salesLineCostsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(inputSchema.parse)
  .handler(async ({ data, context }) => {
    sessionFromContext(context);
    return withTransaction(async (tx) => {
      const products = Array.from(
        new Set(
          data.lines
            .filter((l) => l.productId && !["SERVICE", "AD_HOC_SERVICE"].includes(l.lineType ?? ""))
            .map((l) => l.productId as string),
        ),
      );
      const invoices = Array.from(new Set(data.lines.map((l) => l.invoiceId)));

      const movementCost = new Map<string, number>();
      const standardCost = new Map<string, number>();

      if (products.length > 0 && invoices.length > 0) {
        // (أ) آخر حركة صرف بتكلفة معروفة لكل (صنف، فاتورة).
        const { rows } = await tx.query<{
          product_id: string;
          reference_id: string;
          unit_cost: string;
        }>(
          `SELECT DISTINCT ON (m.product_id, m.reference_id)
                  m.product_id::text AS product_id,
                  m.reference_id::text AS reference_id,
                  m.unit_cost::text AS unit_cost
             FROM public.stock_movements m
            WHERE m.product_id = ANY ($1::uuid[])
              AND m.reference_id = ANY ($2::uuid[])
              AND m.reference_type = 'sales_invoice'
              AND m.movement_kind = 'ISSUE'
              AND m.unit_cost IS NOT NULL
            ORDER BY m.product_id, m.reference_id, m.created_at DESC`,
          [products, invoices],
        );
        for (const r of rows) {
          movementCost.set(`${r.product_id}:${r.reference_id}`, Number(r.unit_cost));
        }
      }

      if (products.length > 0) {
        // (ب) كلفة STANDARD المعلنة فقط.
        const { rows } = await tx.query<{ id: string; reference_cost: string | null }>(
          `SELECT p.id::text AS id,
                  CASE WHEN coalesce(ci.costing_method, p.costing_method) = 'STANDARD'
                       THEN coalesce(ci.default_cost, p.cost_price) END AS reference_cost
             FROM public.products p
             LEFT JOIN public.company_items ci
               ON ci.item_id = p.id AND ci.company_id = 1 AND ci.is_active
            WHERE p.id = ANY ($1::uuid[])`,
          [products],
        );
        for (const r of rows) {
          if (r.reference_cost !== null) standardCost.set(r.id, Number(r.reference_cost));
        }
      }

      const costs = data.lines.map((line): number | null => {
        if (!line.productId || ["SERVICE", "AD_HOC_SERVICE"].includes(line.lineType ?? "")) {
          return 0;
        }
        const quantity = Number(line.quantity ?? 0);
        const moved = movementCost.get(`${line.productId}:${line.invoiceId}`);
        if (moved !== undefined) return round2(quantity * moved);
        const standard = standardCost.get(line.productId);
        if (standard !== undefined) return round2(quantity * standard);
        return null;
      });

      return { costs };
    });
  });
