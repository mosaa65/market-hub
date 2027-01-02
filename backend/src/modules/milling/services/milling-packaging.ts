/**
 * مواد التعبئة في عمليات طحن الأمانات + مقايضة أكياس العميل.
 *
 * الملكية والتكلفة (لا خلط بين أمانة العميل ومخزون المنشأة):
 * - النواتج في طحن الأمانات ملك العميل؛ لذلك لا تُرسمل مواد التعبئة على «منتج تام» للمنشأة،
 *   بل تُعامل كبضاعة مباعة (BILLED) أو كتكلفة خدمة طحن (INCLUDED) مقابل إيراد الأجور.
 * - BILLED  : صرف من المخزون بمصدر فاتورة الطحن نفسها (sales_invoice) ⇒ تكلفة بضاعة مباعة
 *             5111 / مخزون الصنف، وإيراد بضاعة 4111 داخل قيد الفاتورة.
 * - INCLUDED: صرف بمصدر milling_packaging ⇒ قيد مستقل مدين 5354 تشغيل خدمة طحن / دائن المخزون.
 * - EXCHANGE: أكياس العميل تدخل مخزوننا بالقيمة المتفق عليها، وتُطبّق القيمة كتسوية عينية
 *             على الفاتورة (in_kind_applied) ⇒ مدين مخزون الصنف بدل النقد/الذمة.
 * كل سطر يحفظ تكلفة وحدته الفعلية بتسع منازل ليعود العكس بالتكلفة نفسها حرفياً.
 */
import { BusinessRuleError } from "../../../core/errors/domain-error";
import type { ServerSession } from "../../../core/auth/session-context";
import type { StockEngine } from "../../stock/domain/stock-engine";
import type { AccountingService } from "../../accounting/services/accounting.service";
import type { MillingBagExchangeInput, MillingPackagingLineInput } from "../dto/milling.dto";

export type PackagingBilling = "BILLED" | "INCLUDED" | "EXCHANGE";

export interface PackagingProductInfo {
  id: string;
  name: string;
  inventoryAccountCode: string;
  lineType: string;
}

export interface PackagingPostedLine {
  productId: string;
  productName: string;
  direction: "ISSUED" | "RECEIVED";
  billing: PackagingBilling;
  quantity: number;
  unitCost: number;
  totalCost: number;
  unitPrice: number;
  lineTotal: number;
  inventoryAccountCode: string;
  lineType?: string;
}

const round2 = (v: number) => Math.round((Number(v) || 0) * 100) / 100;
const round9 = (v: number) => Math.round((Number(v) || 0) * 1e9) / 1e9;

/** هل طُبّق ترحيل مواد التعبئة على قاعدة البيانات؟ (القواعد القديمة تبقى تعمل دون الميزة). */
export async function hasPackagingSchema(tx: any): Promise<boolean> {
  const { rows } = await tx.query(
    `SELECT to_regclass('public.milling_operation_packaging') IS NOT NULL AS ok,
            EXISTS (
              SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = 'sales_invoices'
                 AND column_name = 'in_kind_applied'
            ) AS in_kind`,
  );
  return Boolean(rows[0]?.ok && rows[0]?.in_kind);
}

export async function assertPackagingSchema(tx: any): Promise<void> {
  if (!(await hasPackagingSchema(tx))) {
    throw new BusinessRuleError(
      "ميزة مواد التعبئة تتطلب تطبيق ترحيل قاعدة البيانات 20261231000031_milling_packaging_materials أولاً",
    );
  }
}

/** صنف تعبئة صالح: بضاعة مخزنية مملوكة للمنشأة بدور «مواد تعبئة» (ليست أمانة ولا خدمة ولا مادة أولية). */
export async function loadPackagingProduct(
  tx: any,
  productId: string,
): Promise<PackagingProductInfo> {
  const { rows } = await tx.query(
    `SELECT p.id::text AS id, coalesce(nullif(btrim(p.name_ar), ''), p.name) AS name,
            p.item_class::text AS item_class, p.item_nature::text AS item_nature,
            p.is_custody_item,
            public.production_inventory_account_code(p.item_class) AS inventory_account_code,
            public.item_stock_effect(p.id, 'out')::text AS stock_effect,
            public.item_line_type(p.id, false)::text AS line_type
       FROM public.products p
      WHERE p.id = $1::uuid AND p.is_active = true`,
    [productId],
  );
  const p = rows[0];
  if (!p || p.item_nature !== "GOOD" || p.is_custody_item || p.item_class !== "PACKAGING") {
    throw new BusinessRuleError(
      "مادة التعبئة يجب أن تكون صنفاً مخزنياً مملوكاً للمنشأة بدور «مواد تعبئة» — الحبوب والمواد الأولية لا تُصرف كأكياس",
    );
  }
  if (p.stock_effect !== "STOCK_ISSUE") {
    throw new BusinessRuleError(
      `صنف التعبئة «${p.name}» غير مُتتبَّع مخزنياً — فعّل تتبع المخزون له حتى يُخصم من المستودع`,
    );
  }
  return {
    id: p.id,
    name: p.name,
    inventoryAccountCode: p.inventory_account_code || "1315",
    lineType: p.line_type || "STOCKED_GOOD",
  };
}

function assertQty(qty: number, label: string) {
  if (!Number.isFinite(qty) || qty <= 0) throw new BusinessRuleError(`${label}: الكمية غير صالحة`);
  if (qty !== Math.round(qty * 1000) / 1000) {
    throw new BusinessRuleError(`${label}: الكمية تتجاوز دقة المخزون (ثلاث منازل عشرية)`);
  }
}

/** يدمج السطور المكررة للصنف ونوع الفوترة نفسيهما، ويتحقق من الأسعار. */
export function normalizePackagingLines(
  lines: MillingPackagingLineInput[] | null | undefined,
): MillingPackagingLineInput[] {
  const merged = new Map<string, MillingPackagingLineInput>();
  for (const l of lines ?? []) {
    assertQty(l.quantity, "مادة تعبئة");
    const billing = l.billing ?? "BILLED";
    const unitPrice = billing === "INCLUDED" ? 0 : round9(Number(l.unitPrice ?? 0));
    if (billing === "BILLED" && !(unitPrice > 0)) {
      throw new BusinessRuleError(
        "سعر مادة التعبئة المفوترة يجب أن يكون أكبر من صفر — أو اجعلها «ضمن الخدمة»",
      );
    }
    const key = `${l.productId}:${billing}:${unitPrice}`;
    const prev = merged.get(key);
    if (prev) prev.quantity = Math.round((prev.quantity + l.quantity) * 1000) / 1000;
    else merged.set(key, { productId: l.productId, quantity: l.quantity, billing, unitPrice });
  }
  return [...merged.values()];
}

export function packagingBilledTotal(lines: MillingPackagingLineInput[]): number {
  return round2(
    lines
      .filter((l) => l.billing === "BILLED")
      .reduce((a, l) => a + round2(l.quantity * Number(l.unitPrice ?? 0)), 0),
  );
}

export function bagExchangeValue(x: MillingBagExchangeInput | null | undefined): number {
  // نفس تقريب استلام الأكياس (سعر الوحدة بتسع منازل) حتى يطابق مدين المخزون التسوية العينية.
  return x ? round2(x.quantity * round9(x.unitValue)) : 0;
}

interface Deps {
  stockEngine: StockEngine;
  accountingService: AccountingService;
}

/** INCLUDED: صرف ضمن الخدمة + قيد 5354 / المخزون. */
export async function postIncludedPackaging(
  deps: Deps,
  tx: any,
  session: ServerSession,
  args: {
    operationId: string;
    operationNumber: string;
    warehouseId: string;
    lines: MillingPackagingLineInput[];
    entryDate?: string | null;
  },
): Promise<PackagingPostedLine[]> {
  const posted: PackagingPostedLine[] = [];
  const byAccount = new Map<string, number>();
  for (const l of args.lines.filter((x) => x.billing === "INCLUDED")) {
    assertQty(l.quantity, "مادة تعبئة ضمن الخدمة");
    const product = await loadPackagingProduct(tx, l.productId);
    const { totalCost } = await deps.stockEngine.postStockDelta(tx, {
      productId: l.productId,
      warehouseId: args.warehouseId,
      ownerType: "COMPANY",
      ownerId: null,
      signedQty: -l.quantity,
      unitCost: null,
      movementKind: "ISSUE",
      sourceType: "milling_packaging",
      sourceId: args.operationId,
      note: `صرف مواد تعبئة ضمن خدمة الطحن ${args.operationNumber}`,
      actorId: session.userId,
      movementTypeLegacy: "adjustment",
    });
    const cost = round2(totalCost);
    byAccount.set(
      product.inventoryAccountCode,
      round2((byAccount.get(product.inventoryAccountCode) ?? 0) + cost),
    );
    posted.push({
      productId: l.productId,
      productName: product.name,
      direction: "ISSUED",
      billing: "INCLUDED",
      quantity: l.quantity,
      unitCost: round9(totalCost / l.quantity),
      totalCost: cost,
      unitPrice: 0,
      lineTotal: 0,
      inventoryAccountCode: product.inventoryAccountCode,
    });
  }
  const total = round2([...byAccount.values()].reduce((a, b) => a + b, 0));
  if (total > 0) {
    await deps.accountingService.createJournalEntryInner(tx, session, {
      memo: `مواد تعبئة ضمن خدمة الطحن ${args.operationNumber}`,
      entryDate: args.entryDate ?? undefined,
      sourceType: "milling_packaging_cost",
      sourceId: args.operationId,
      isSystem: true,
      lines: [
        {
          account_code: "5354",
          debit: total,
          memo: `مواد تعبئة مستهلكة في الطحن ${args.operationNumber}`,
        },
        ...[...byAccount.entries()]
          .filter(([, v]) => v > 0)
          .map(([code, v]) => ({
            account_code: code,
            credit: v,
            memo: `صرف مخزون مواد التعبئة — ${args.operationNumber}`,
          })),
      ],
    });
  }
  return posted;
}

/** EXCHANGE: استلام أكياس العميل إلى مخزون المنشأة بالقيمة المتفق عليها. */
export async function receiveExchangeBags(
  deps: Deps,
  tx: any,
  session: ServerSession,
  args: {
    operationId: string;
    operationNumber: string;
    warehouseId: string;
    exchange: MillingBagExchangeInput;
  },
): Promise<PackagingPostedLine> {
  const x = args.exchange;
  assertQty(x.quantity, "أكياس العميل");
  const product = await loadPackagingProduct(tx, x.productId);
  const unitValue = round9(x.unitValue);
  const value = round2(x.quantity * unitValue);
  await deps.stockEngine.postStockDelta(tx, {
    productId: x.productId,
    warehouseId: args.warehouseId,
    ownerType: "COMPANY",
    ownerId: null,
    signedQty: x.quantity,
    unitCost: unitValue,
    movementKind: "RECEIPT",
    sourceType: "milling_packaging_exchange",
    sourceId: args.operationId,
    note: `استلام أكياس من العميل مقابل خصم من فاتورة الطحن ${args.operationNumber}`,
    actorId: session.userId,
    movementTypeLegacy: "adjustment",
  });
  return {
    productId: x.productId,
    productName: product.name,
    direction: "RECEIVED",
    billing: "EXCHANGE",
    quantity: x.quantity,
    unitCost: unitValue,
    totalCost: value,
    unitPrice: unitValue,
    lineTotal: value,
    inventoryAccountCode: product.inventoryAccountCode,
  };
}

/** BILLED: صرف المواد المفوترة بمصدر الفاتورة نفسها (تكلفة بضاعة مباعة). */
export async function issueBilledPackaging(
  deps: Deps,
  tx: any,
  session: ServerSession,
  args: {
    invoiceId: string;
    invoiceNumber: string;
    operationNumber: string;
    warehouseId: string;
    lines: MillingPackagingLineInput[];
  },
): Promise<PackagingPostedLine[]> {
  const posted: PackagingPostedLine[] = [];
  for (const l of args.lines.filter((x) => x.billing === "BILLED")) {
    assertQty(l.quantity, "مادة تعبئة مفوترة");
    const product = await loadPackagingProduct(tx, l.productId);
    const { totalCost } = await deps.stockEngine.postStockDelta(tx, {
      productId: l.productId,
      warehouseId: args.warehouseId,
      ownerType: "COMPANY",
      ownerId: null,
      signedQty: -l.quantity,
      unitCost: null,
      movementKind: "ISSUE",
      sourceType: "sales_invoice",
      sourceId: args.invoiceId,
      note: `مواد تعبئة مفوترة في فاتورة الطحن ${args.invoiceNumber} (${args.operationNumber})`,
      actorId: session.userId,
      movementTypeLegacy: "sale",
    });
    const unitPrice = round9(Number(l.unitPrice ?? 0));
    posted.push({
      productId: l.productId,
      productName: product.name,
      direction: "ISSUED",
      billing: "BILLED",
      quantity: l.quantity,
      unitCost: round9(totalCost / l.quantity),
      totalCost: round2(totalCost),
      unitPrice,
      lineTotal: round2(l.quantity * unitPrice),
      inventoryAccountCode: product.inventoryAccountCode,
      lineType: product.lineType,
    });
  }
  return posted;
}

export async function insertPackagingRows(
  tx: any,
  session: ServerSession,
  args: {
    operationId: string;
    operationNumber: string;
    customerId: string | null;
    warehouseId: string;
    salesInvoiceId?: string | null;
    lines: PackagingPostedLine[];
  },
): Promise<void> {
  for (const l of args.lines) {
    await tx.query(
      `INSERT INTO public.milling_operation_packaging
         (operation_id, operation_number, customer_id, warehouse_id, product_id, direction, billing,
          quantity, unit_cost, total_cost, unit_price, line_total, sales_invoice_id, created_by)
       VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5::uuid, $6, $7, $8::numeric, $9::numeric,
               $10::numeric, $11::numeric, $12::numeric, $13::uuid, $14::uuid)`,
      [
        args.operationId,
        args.operationNumber,
        args.customerId,
        args.warehouseId,
        l.productId,
        l.direction,
        l.billing,
        String(l.quantity),
        String(l.unitCost),
        String(l.totalCost),
        String(l.unitPrice),
        String(l.lineTotal),
        l.billing === "INCLUDED" ? null : (args.salesInvoiceId ?? null),
        session.userId,
      ],
    );
  }
}

export async function loadActivePackagingRows(tx: any, operationId: string) {
  if (!(await hasPackagingSchema(tx))) return [];
  const { rows } = await tx.query(
    `SELECT mp.id::text, mp.product_id::text, mp.warehouse_id::text, mp.direction, mp.billing,
            mp.quantity::text, mp.unit_cost::text, mp.total_cost::text, mp.unit_price::text,
            mp.line_total::text, mp.sales_invoice_id::text,
            coalesce(nullif(btrim(p.name_ar), ''), p.name) AS product_name
       FROM public.milling_operation_packaging mp
       JOIN public.products p ON p.id = mp.product_id
      WHERE mp.operation_id = $1::uuid AND mp.reversed_at IS NULL
      ORDER BY mp.created_at, mp.id`,
    [operationId],
  );
  return rows as Array<{
    id: string;
    product_id: string;
    warehouse_id: string;
    direction: "ISSUED" | "RECEIVED";
    billing: PackagingBilling;
    quantity: string;
    unit_cost: string;
    total_cost: string;
    unit_price: string;
    line_total: string;
    sales_invoice_id: string | null;
    product_name: string;
  }>;
}

/**
 * عكس كل آثار التعبئة المخزنية للعملية بالتكلفة الحرفية المحفوظة:
 * INCLUDED/BILLED تعود للمخزون، EXCHANGE تُخرج أكياس العميل، ويُعكس قيد 5354.
 * (قيد الفاتورة نفسه — الإيراد والتكلفة والتسوية العينية — يعكسه إلغاء فاتورة الطحن.)
 */
export async function reversePackaging(
  deps: Deps & { markSalesMovementsSuperseded: (tx: any, invoiceId: string) => Promise<void> },
  tx: any,
  session: ServerSession,
  op: { operation_id: string; operation_number: string },
  reason: string,
  opts: { includedOnly?: boolean } = {},
): Promise<{ reversedEntryIds: string[]; restockedCost: number }> {
  const rows = await loadActivePackagingRows(tx, op.operation_id);
  const targets = opts.includedOnly ? rows.filter((r) => r.billing === "INCLUDED") : rows;
  if (targets.length === 0) return { reversedEntryIds: [], restockedCost: 0 };
  let restockedCost = 0;
  const invoices = new Set<string>();
  for (const r of targets) {
    const qty = Number(r.quantity);
    const unitCost = Number(r.unit_cost);
    if (r.billing === "BILLED" && r.sales_invoice_id) invoices.add(r.sales_invoice_id);
    const { totalCost } = await deps.stockEngine.postStockDelta(tx, {
      productId: r.product_id,
      warehouseId: r.warehouse_id,
      ownerType: "COMPANY",
      ownerId: null,
      signedQty: r.direction === "ISSUED" ? qty : -qty,
      unitCost,
      movementKind: r.direction === "ISSUED" ? "RECEIPT" : "ISSUE",
      sourceType: "milling_packaging_reversal",
      sourceId: op.operation_id,
      note:
        r.direction === "ISSUED"
          ? `إعادة مواد تعبئة عملية الطحن ${op.operation_number}: ${reason}`
          : `إخراج أكياس العميل المستلمة في الطحن ${op.operation_number}: ${reason}`,
      actorId: session.userId,
      movementTypeLegacy: "adjustment",
    });
    if (r.direction === "ISSUED") restockedCost = round2(restockedCost + totalCost);
  }
  for (const invoiceId of invoices) await deps.markSalesMovementsSuperseded(tx, invoiceId);

  const { rows: entries } = await tx.query(
    `SELECT e.id::text AS id, e.entry_date::text AS entry_date
       FROM public.journal_entries e
      WHERE e.source_type = 'milling_packaging_cost'
        AND e.source_id = $1::uuid
        AND e.status = 'POSTED'
        AND NOT EXISTS (
          SELECT 1 FROM public.journal_entries r
           WHERE r.reverses_id = e.id::uuid
             OR (r.source_type = 'journal_entry' AND r.source_id = e.id::uuid)
        )`,
    [op.operation_id],
  );
  const reversedEntryIds: string[] = [];
  for (const e of entries as Array<{ id: string; entry_date?: string | null }>) {
    await deps.accountingService.reverseJournalEntryInner(tx, session, {
      entryId: e.id,
      reason: `مواد تعبئة الطحن ${op.operation_number}: ${reason}`,
      ...(e.entry_date ? { reversalDate: String(e.entry_date).slice(0, 10) } : {}),
    });
    reversedEntryIds.push(e.id);
  }
  await tx.query(
    `UPDATE public.milling_operation_packaging SET reversed_at = now()
      WHERE id = ANY($1::uuid[])`,
    [targets.map((r) => r.id)],
  );
  return { reversedEntryIds, restockedCost };
}
