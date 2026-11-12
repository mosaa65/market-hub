/** مخزن أرصدة أول المدة التشغيلية لأمانات المطحنة. */
import type { PoolClient } from "pg";

export type CustodyOpeningStage = "RAW_PENDING" | "IN_PROCESS" | "OUTPUT_READY";

export interface CustodyOpeningLineInput {
  customerId: string;
  warehouseId: string;
  itemId: string;
  stage: CustodyOpeningStage;
  bags: number;
  kg: number;
  legacyReference?: string | null;
  notes?: string | null;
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
  await tx.query(
    `INSERT INTO public.milling_custody_opening_lines
       (document_id, customer_id, warehouse_id, item_id, stage, bags, kg, legacy_reference, notes)
     VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5, $6::numeric, $7::numeric,
             NULLIF(BTRIM($8), ''), NULLIF(BTRIM($9), ''))`,
    [
      documentId,
      line.customerId,
      line.warehouseId,
      line.itemId,
      line.stage,
      line.bags,
      line.kg,
      line.legacyReference ?? null,
      line.notes ?? null,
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

export async function custodyOpeningLines(tx: PoolClient, documentId: string) {
  const { rows } = await tx.query<{
    id: string;
    customer_id: string;
    warehouse_id: string;
    item_id: string;
    stage: CustodyOpeningStage;
    bags: string;
    kg: string;
    legacy_reference: string | null;
    notes: string | null;
  }>(
    `SELECT id::text AS id, customer_id::text AS customer_id, warehouse_id::text AS warehouse_id,
            item_id::text AS item_id, stage, bags::text AS bags, kg::text AS kg,
            legacy_reference, notes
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
