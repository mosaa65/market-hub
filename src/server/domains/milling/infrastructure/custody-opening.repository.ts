/** مخزن أرصدة أول المدة التشغيلية لأمانات المطحنة. */
import type { PoolClient } from "pg";

export type CustodyOpeningStage = "RAW_PENDING" | "IN_PROCESS" | "OUTPUT_READY" | "COMPOSITE";

export interface CustodyOpeningLineInput {
  customerId: string;
  warehouseId: string;
  itemId?: string | null;
  stage?: CustodyOpeningStage;
  bags?: number;
  kg?: number;
  legacyReference?: string | null;
  notes?: string | null;

  // الحقول المركبة لدورة حياة الصنف والجانب المالي
  grainItemId?: string | null;
  outputItemId?: string | null;
  bagCapacityKg?: number;
  receivedBags?: number;
  receivedKg?: number;
  milledBags?: number;
  milledKg?: number;
  deliveredBags?: number;
  deliveredKg?: number;
  remainingRawBags?: number;
  remainingRawKg?: number;
  remainingOutputBags?: number;
  remainingOutputKg?: number;
  millingFeePerBag?: number;
  totalMillingFee?: number;
  paidAmount?: number;
  remainingAmount?: number;
}

export async function nextCustodyOpeningNumber(
  tx: PoolClient,
  effectiveDate: string,
): Promise<string> {
  const { rows } = await tx.query<{ n: string }>(
    `SELECT 'MCOB-' || to_char($1::date, 'YYYYMMDD') || '-' ||
            lpad(nextval('public.milling_service_seq')::text, 4, '0') AS n`,
    [effectiveDate],
  );
  return rows[0].n;
}

export async function insertCustodyOpeningDocument(
  tx: PoolClient,
  args: { number: string; effectiveDate: string; notes?: string | null; createdBy: string },
): Promise<string> {
  const { rows } = await tx.query<{ id: string }>(
    `INSERT INTO public.milling_custody_opening_documents
       (document_number, effective_date, notes, created_by)
     VALUES ($1, $2::date, NULLIF(BTRIM($3), ''), $4::uuid)
     RETURNING id::text AS id`,
    [args.number, args.effectiveDate, args.notes ?? null, args.createdBy],
  );
  return rows[0].id;
}

export async function insertCustodyOpeningLine(
  tx: PoolClient,
  documentId: string,
  line: CustodyOpeningLineInput,
): Promise<void> {
  const grainId = line.grainItemId || line.itemId;
  const stage = line.stage || "COMPOSITE";
  const bags = line.bags ?? (line.remainingRawBags ?? 0) + (line.remainingOutputBags ?? 0);
  const kg = line.kg ?? (line.remainingRawKg ?? 0) + (line.remainingOutputKg ?? 0);

  await tx.query(
    `INSERT INTO public.milling_custody_opening_lines
       (document_id, customer_id, warehouse_id, item_id, stage, bags, kg, legacy_reference, notes,
        grain_item_id, output_item_id, bag_capacity_kg,
        received_bags, received_kg, milled_bags, milled_kg, delivered_bags, delivered_kg,
        remaining_raw_bags, remaining_raw_kg, remaining_output_bags, remaining_output_kg,
        milling_fee_per_bag, total_milling_fee, paid_amount, remaining_amount)
     VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5, $6::numeric, $7::numeric,
             NULLIF(BTRIM($8), ''), NULLIF(BTRIM($9), ''),
             $10::uuid, $11::uuid, $12::numeric,
             $13::numeric, $14::numeric, $15::numeric, $16::numeric, $17::numeric, $18::numeric,
             $19::numeric, $20::numeric, $21::numeric, $22::numeric,
             $23::numeric, $24::numeric, $25::numeric, $26::numeric)`,
    [
      documentId,
      line.customerId,
      line.warehouseId,
      grainId,
      stage,
      bags,
      kg,
      line.legacyReference ?? null,
      line.notes ?? null,
      grainId,
      line.outputItemId ?? null,
      line.bagCapacityKg ?? 50,
      line.receivedBags ?? 0,
      line.receivedKg ?? 0,
      line.milledBags ?? 0,
      line.milledKg ?? 0,
      line.deliveredBags ?? 0,
      line.deliveredKg ?? 0,
      line.remainingRawBags ?? 0,
      line.remainingRawKg ?? 0,
      line.remainingOutputBags ?? 0,
      line.remainingOutputKg ?? 0,
      line.millingFeePerBag ?? 0,
      line.totalMillingFee ?? 0,
      line.paidAmount ?? 0,
      line.remainingAmount ?? 0,
    ],
  );
}

export async function lockCustodyOpeningDocument(tx: PoolClient, documentId: string) {
  const { rows } = await tx.query<{
    id: string;
    document_number: string;
    effective_date: string;
    status: string;
  }>(
    `SELECT id::text AS id, document_number, effective_date::text AS effective_date, status
       FROM public.milling_custody_opening_documents
      WHERE id = $1::uuid FOR UPDATE`,
    [documentId],
  );
  return rows[0] ?? null;
}

export interface CustodyOpeningLineRecord {
  id: string;
  customer_id: string;
  warehouse_id: string;
  item_id: string;
  stage: CustodyOpeningStage;
  bags: string;
  kg: string;
  legacy_reference: string | null;
  notes: string | null;
  grain_item_id?: string | null;
  output_item_id?: string | null;
  bag_capacity_kg?: string | null;
  received_bags?: string | null;
  received_kg?: string | null;
  milled_bags?: string | null;
  milled_kg?: string | null;
  delivered_bags?: string | null;
  delivered_kg?: string | null;
  remaining_raw_bags?: string | null;
  remaining_raw_kg?: string | null;
  remaining_output_bags?: string | null;
  remaining_output_kg?: string | null;
  milling_fee_per_bag?: string | null;
  total_milling_fee?: string | null;
  paid_amount?: string | null;
  remaining_amount?: string | null;
}

export async function custodyOpeningLines(
  tx: PoolClient,
  documentId: string,
): Promise<CustodyOpeningLineRecord[]> {
  const { rows } = await tx.query<CustodyOpeningLineRecord>(
    `SELECT id::text AS id, customer_id::text AS customer_id, warehouse_id::text AS warehouse_id,
            item_id::text AS item_id, stage, bags::text AS bags, kg::text AS kg,
            legacy_reference, notes,
            grain_item_id::text AS grain_item_id, output_item_id::text AS output_item_id,
            bag_capacity_kg::text AS bag_capacity_kg,
            received_bags::text AS received_bags, received_kg::text AS received_kg,
            milled_bags::text AS milled_bags, milled_kg::text AS milled_kg,
            delivered_bags::text AS delivered_bags, delivered_kg::text AS delivered_kg,
            remaining_raw_bags::text AS remaining_raw_bags, remaining_raw_kg::text AS remaining_raw_kg,
            remaining_output_bags::text AS remaining_output_bags, remaining_output_kg::text AS remaining_output_kg,
            milling_fee_per_bag::text AS milling_fee_per_bag, total_milling_fee::text AS total_milling_fee,
            paid_amount::text AS paid_amount, remaining_amount::text AS remaining_amount
       FROM public.milling_custody_opening_lines
      WHERE document_id = $1::uuid ORDER BY id`,
    [documentId],
  );
  return rows;
}

export async function setCustodyOpeningDocumentStatus(
  tx: PoolClient,
  args: { documentId: string; status: "POSTED" | "REVERSED"; actorId: string },
): Promise<void> {
  await tx.query(
    `UPDATE public.milling_custody_opening_documents
        SET status = $2, posted_by = $3::uuid, posted_at = now()
      WHERE id = $1::uuid`,
    [args.documentId, args.status, args.actorId],
  );
}

export async function insertCustodyOpeningReversal(
  tx: PoolClient,
  args: {
    originalId: string;
    number: string;
    effectiveDate: string;
    notes: string;
    actorId: string;
  },
): Promise<string> {
  const { rows } = await tx.query<{ id: string }>(
    `INSERT INTO public.milling_custody_opening_documents
       (document_number, effective_date, status, notes, reverses_document_id, created_by, posted_by, posted_at)
     VALUES ($1, $2::date, 'POSTED', $3, $4::uuid, $5::uuid, $5::uuid, now())
     RETURNING id::text AS id`,
    [args.number, args.effectiveDate, args.notes, args.originalId, args.actorId],
  );
  return rows[0].id;
}
