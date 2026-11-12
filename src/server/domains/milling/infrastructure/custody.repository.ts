/**
 * مستودع الطحن والعهدة — المرحلة 13.2 (جزء 2-ج، نطاق 012).
 * يعيد إنتاج الوصول للبيانات كما في دوال 012 الأصلية حرفيًا:
 * custody_balance، custody_intake(_multi)، custody_milling(_multi)،
 * custody_delivery، custody_adjustment، custody_link_invoice،
 * custody_grain_items، custody_output_items، milling_document_process،
 * milling_document_delivery.
 *
 * ADR-004: SQL هنا فقط. الرسائل منسوخة حرفيًا من الأصل (إنجليزية كما كانت،
 * والواجهة تترجمها عبر translateCustodyError).
 */
import type { PoolClient } from "pg";

export interface CustodyLine {
  item_id: string;
  bags: number;
  kg: number;
}

/** custody_balance — مجموع (وارد − صادر) لمفتاح العميل/المخزن/الصنف. */
export async function custodyBalance(
  tx: PoolClient,
  customerId: string,
  warehouseId: string,
  itemId: string,
): Promise<{ bags: number; kg: number }> {
  const { rows } = await tx.query<{ bags: string; kg: string }>(
    `SELECT coalesce(sum(bags_in - bags_out), 0)::text AS bags,
            coalesce(sum(kg_in - kg_out), 0)::text AS kg
       FROM public.custody_ledger
      WHERE customer_id = $1::uuid AND warehouse_id = $2::uuid AND item_id = $3::uuid`,
    [customerId, warehouseId, itemId],
  );
  return { bags: Number(rows[0]?.bags ?? 0), kg: Number(rows[0]?.kg ?? 0) };
}

/** رقم سند بنمط الأصل: بادئة + YYYYMM + seq رباعي من المتسلسلة. */
export async function nextCustodyDocNumber(
  tx: PoolClient,
  prefix: "CI" | "CM" | "CD" | "CA",
): Promise<string> {
  const seq = prefix === "CD" ? "public.milling_delivery_seq" : "public.milling_service_seq";
  const { rows } = await tx.query<{ doc: string }>(
    `SELECT '${prefix}-' || to_char(now(), 'YYYYMM') || '-' ||
            lpad(nextval('${seq}')::text, 4, '0') AS doc`,
  );
  return rows[0].doc;
}

/** قفل استشاري لتسلسل حركات رصيد العميل/الصنف (كما في custody_delivery). */
export async function lockCustodyKey(
  tx: PoolClient,
  customerId: string,
  warehouseId: string,
  itemId: string,
): Promise<void> {
  await tx.query(
    `SELECT pg_advisory_xact_lock(hashtextextended(
       $1::text || ':' || $2::text || ':' || $3::text, 0))`,
    [customerId, warehouseId, itemId],
  );
}

/** allow_negative_custody_delivery من إعدادات المنشأة (FOR SHARE كما الأصل). */
export async function allowNegativeCustodyDelivery(tx: PoolClient): Promise<boolean> {
  const { rows } = await tx.query<{ v: boolean | null }>(
    "SELECT coalesce(allow_negative_custody_delivery, false) AS v FROM public.company_settings WHERE id = 1 FOR SHARE",
  );
  return rows[0]?.v === true;
}

export interface ProductTypeRow {
  item_class: string;
  is_active: boolean;
  is_custody_item: boolean;
  is_sellable: boolean;
}

export async function productTypeFacts(
  tx: PoolClient,
  productId: string,
): Promise<ProductTypeRow | null> {
  const { rows } = await tx.query<ProductTypeRow>(
    `SELECT item_class::text AS item_class, is_active, coalesce(is_custody_item, false) AS is_custody_item,
            coalesce(is_sellable, false) AS is_sellable
       FROM public.products WHERE id = $1::uuid`,
    [productId],
  );
  return rows[0] ?? null;
}

export async function insertCustodyLedger(
  tx: PoolClient,
  args: {
    customerId: string;
    warehouseId: string;
    entryType: "INTAKE" | "MILLING" | "DELIVERY" | "ADJUSTMENT" | "OPENING";
    itemId: string;
    docNumber: string;
    bagsIn?: number;
    bagsOut?: number;
    kgIn?: number;
    kgOut?: number;
    notes?: string | null;
    actorId: string;
    millingDocumentId?: string | null;
    sourceType?: string | null;
    sourceId?: string | null;
  },
): Promise<string> {
  const { rows } = await tx.query<{ id: string }>(
    `INSERT INTO public.custody_ledger
       (customer_id, warehouse_id, entry_type, item_id, doc_number,
        bags_in, bags_out, kg_in, kg_out, notes, created_by, milling_document_id, source_type, source_id)
     VALUES ($1::uuid, $2::uuid, $3, $4::uuid, $5,
             $6::numeric, $7::numeric, $8::numeric, $9::numeric, $10, $11::uuid, $12::uuid, $13, $14::uuid)
     RETURNING id::text AS id`,
    [
      args.customerId,
      args.warehouseId,
      args.entryType,
      args.itemId,
      args.docNumber,
      args.bagsIn ?? 0,
      args.bagsOut ?? 0,
      args.kgIn ?? 0,
      args.kgOut ?? 0,
      args.notes ?? null,
      args.actorId,
      args.millingDocumentId ?? null,
      args.sourceType ?? null,
      args.sourceId ?? null,
    ],
  );
  return rows[0].id;
}

/** رصيد حبوب العميل المطلوب قبل الطحن — نفس custody_balance حرفيًا. */
export async function millingEntriesForUpdate(
  tx: PoolClient,
  customerId: string,
  warehouseId: string,
  grainItemId: string,
): Promise<{ bags: number; kg: number }> {
  const { rows } = await tx.query<{ bags: string; kg: string }>(
    `SELECT coalesce(sum(bags_in - bags_out), 0)::text AS bags,
            coalesce(sum(kg_in - kg_out), 0)::text AS kg
       FROM public.custody_ledger
      WHERE customer_id = $1::uuid AND warehouse_id = $2::uuid AND item_id = $3::uuid`,
    [customerId, warehouseId, grainItemId],
  );
  return { bags: Number(rows[0]?.bags ?? 0), kg: Number(rows[0]?.kg ?? 0) };
}

export async function activeGrainType(
  tx: PoolClient,
  grainTypeId: string,
): Promise<{ nameAr: string; lossPct: number | null } | null> {
  const { rows } = await tx.query<{ name_ar: string; loss: string | null }>(
    `SELECT gt.name_ar, gt.default_loss_rate_pct::text AS loss
       FROM public.grain_types gt WHERE gt.id = $1::uuid AND gt.is_active`,
    [grainTypeId],
  );
  const r = rows[0];
  return r ? { nameAr: r.name_ar, lossPct: r.loss === null ? null : Number(r.loss) } : null;
}

export async function auditLog(
  tx: PoolClient,
  args: {
    actorId: string;
    action: string;
    entityType: string;
    entityId: string | null;
    payload: Record<string, unknown>;
  },
): Promise<void> {
  await tx.query(
    `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
     VALUES ($1::uuid, $2, $3, $4::uuid, $5::jsonb)`,
    [args.actorId, args.action, args.entityType, args.entityId, JSON.stringify(args.payload)],
  );
}

/* ─────────────────────── milling service documents ─────────────────── */

export interface MillingDocumentRow {
  id: string;
  customer_id: string;
  warehouse_id: string;
  status: string;
}

export async function lockMillingDocument(
  tx: PoolClient,
  documentId: string,
): Promise<MillingDocumentRow | null> {
  const { rows } = await tx.query<MillingDocumentRow>(
    `SELECT id::text AS id, customer_id::text AS customer_id,
            warehouse_id::text AS warehouse_id, status
       FROM public.milling_service_documents WHERE id = $1::uuid FOR UPDATE`,
    [documentId],
  );
  return rows[0] ?? null;
}

export async function insertMillingDocument(
  tx: PoolClient,
  args: {
    documentNumber: string;
    customerId: string;
    warehouseId: string;
    salesInvoiceId: string;
    createdBy: string;
    billingBasis?: string | null;
    feePerUnit?: number | null;
    feeQuantity?: number | null;
  },
): Promise<string> {
  const { rows } = await tx.query<{ id: string }>(
    `INSERT INTO public.milling_service_documents
       (document_number, customer_id, warehouse_id, sales_invoice_id, created_by,
        billing_basis, fee_per_unit, fee_quantity)
     VALUES ($1, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6, $7::numeric, $8::numeric)
     RETURNING id::text AS id`,
    [
      args.documentNumber,
      args.customerId,
      args.warehouseId,
      args.salesInvoiceId,
      args.createdBy,
      args.billingBasis ?? null,
      args.feePerUnit ?? null,
      args.feeQuantity ?? null,
    ],
  );
  return rows[0].id;
}

export async function nextMillingDocumentNumber(tx: PoolClient): Promise<string> {
  const { rows } = await tx.query<{ n: string }>(
    `SELECT 'MT-' || to_char(now(), 'YYYYMM') || '-' ||
            lpad(nextval('public.milling_document_seq')::text, 4, '0') AS n`,
  );
  return rows[0].n;
}

export async function updateMillingDocumentStatus(
  tx: PoolClient,
  args: { documentId: string; status: string; processed?: boolean; delivered?: boolean },
): Promise<void> {
  await tx.query(
    `UPDATE public.milling_service_documents
        SET status = $2,
            processed_at = CASE WHEN $3 THEN coalesce(processed_at, now()) ELSE processed_at END,
            delivered_at = CASE WHEN $4 THEN now() ELSE delivered_at END
      WHERE id = $1::uuid`,
    [args.documentId, args.status, args.processed === true, args.delivered === true],
  );
}

/** ربط سطور مستند الطحن بالـ ledger (بحسب رقم السند والنوع — كما الأصل). */
export async function tagLedgerWithDocument(
  tx: PoolClient,
  args: { docNumber: string; entryType: string; documentId: string },
): Promise<void> {
  await tx.query(
    `UPDATE public.custody_ledger SET milling_document_id = $3::uuid
      WHERE doc_number = $1 AND entry_type = $2`,
    [args.docNumber, args.entryType, args.documentId],
  );
}

/** هل أصناف التسليم نواتج لهذا المستند؟ */
export async function documentHasOutput(
  tx: PoolClient,
  documentId: string,
  itemId: string,
): Promise<boolean> {
  const { rows } = await tx.query<{ ok: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM public.custody_ledger
        WHERE milling_document_id = $1::uuid AND item_id = $2::uuid
          AND entry_type = 'MILLING' AND (bags_in > 0 OR kg_in > 0)
     ) AS ok`,
    [documentId, itemId],
  );
  return rows[0]?.ok === true;
}

export async function documentItemBalance(
  tx: PoolClient,
  documentId: string,
  itemId: string,
): Promise<{ bags: number; kg: number }> {
  const { rows } = await tx.query<{ bags: string; kg: string }>(
    `SELECT coalesce(sum(bags_in - bags_out), 0)::text AS bags,
            coalesce(sum(kg_in - kg_out), 0)::text AS kg
       FROM public.custody_ledger
      WHERE milling_document_id = $1::uuid AND item_id = $2::uuid`,
    [documentId, itemId],
  );
  return { bags: Number(rows[0]?.bags ?? 0), kg: Number(rows[0]?.kg ?? 0) };
}

export async function documentHasRemaining(tx: PoolClient, documentId: string): Promise<boolean> {
  const { rows } = await tx.query<{ ok: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM public.custody_ledger
        WHERE milling_document_id = $1::uuid
        GROUP BY item_id
       HAVING sum(bags_in - bags_out) > 0 OR sum(kg_in - kg_out) > 0
     ) AS ok`,
    [documentId],
  );
  return rows[0]?.ok === true;
}

/** رصيد حبوب المستند يكفي للطحن المطلوب (شرط milling_document_process). */
export async function documentGrainAvailable(
  tx: PoolClient,
  documentId: string,
  grainItemId: string,
  bags: number,
  kg: number,
): Promise<boolean> {
  const { rows } = await tx.query<{ ok: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM public.custody_ledger
        WHERE milling_document_id = $1::uuid AND item_id = $2::uuid
        GROUP BY item_id
       HAVING sum(bags_in - bags_out) >= $3::numeric
          AND sum(kg_in - kg_out) >= $4::numeric
     ) AS ok`,
    [documentId, grainItemId, bags, kg],
  );
  return rows[0]?.ok === true;
}
