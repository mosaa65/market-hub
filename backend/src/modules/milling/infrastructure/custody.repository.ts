import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { resolveBusinessTimestamp } from "../../../core/database/business-time";

/** Serialize custody reads/writes, including an empty ledger. A separate statement
 * ensures READ COMMITTED obtains a fresh snapshot after a competing writer commits. */
async function lockCustodyOwner(tx: PoolClient, customerId: string, warehouseId: string) {
  await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))", [
    `custody:${customerId.toLowerCase()}:${warehouseId.toLowerCase()}`,
  ]);
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class CustodyRepository {
  async nextCustodyReceiptNumber(tx: PoolClient): Promise<string> {
    const { rows } = await tx.query<{ n: string }>(
      "SELECT public.fn_next_document_number('custody_receipt') AS n",
    );
    return rows[0].n;
  }

  async insertCustodyMovement(
    tx: PoolClient,
    m: {
      id?: string;
      customerId: string;
      warehouseId: string;
      itemId: string;
      movementType: string;
      bags: number;
      kg: number;
      referenceNumber: string;
      notes: string | null;
      createdBy: string;
      millingDocumentId?: string | null;
      createdAt?: string | null;
      revisionCount?: number;
      editedBy?: string | null;
      editReason?: string | null;
    },
  ): Promise<string> {
    await lockCustodyOwner(tx, m.customerId, m.warehouseId);
    const isIn = m.movementType === "INTAKE" || m.movementType === "OUTPUT";
    // عقد القاعدة: custody_entry_type = INTAKE | MILLING | DELIVERY | ADJUSTMENT | OPENING.
    // MILLING = صرف حبوب للطحن · ADJUSTMENT = دخول ناتج الطحن إلى أمانة العميل
    // (بدل أن يكونا كليهما MILLING فيختلط كشف الأمانة).
    const entryType =
      m.movementType === "MILLING_INPUT"
        ? "MILLING"
        : m.movementType === "OUTPUT"
          ? "ADJUSTMENT"
          : m.movementType;
    const revCount = m.revisionCount ?? 1;
    const editedAtSql = m.editReason ? "now()" : "NULL";
    const resolvedTs = resolveBusinessTimestamp(m.createdAt);

    if (m.id) {
      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO public.custody_ledger
           (id, customer_id, warehouse_id, entry_type, item_id, doc_number,
            bags_in, bags_out, kg_in, kg_out, notes, created_by, milling_document_id,
            created_at, revision_count, last_edited_at, last_edited_by, last_edit_reason, updated_at)
         VALUES ($1::uuid, $2::uuid, $3::uuid, $4::public.custody_entry_type, $5::uuid, $6,
                 $7::numeric, $8::numeric, $9::numeric, $10::numeric, $11, $12::uuid, $13::uuid,
                 coalesce($14::timestamptz, now()), $15::int, ${editedAtSql}, $16::uuid, $17, now())
         RETURNING id::text AS id`,
        [
          m.id,
          m.customerId,
          m.warehouseId,
          entryType,
          m.itemId,
          m.referenceNumber,
          isIn ? String(m.bags) : "0",
          isIn ? "0" : String(m.bags),
          isIn ? String(m.kg) : "0",
          isIn ? "0" : String(m.kg),
          m.notes,
          m.createdBy,
          m.millingDocumentId ?? null,
          resolvedTs,
          revCount,
          m.editedBy ?? null,
          m.editReason ?? null,
        ],
      );
      return rows[0].id;
    }

    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.custody_ledger
         (customer_id, warehouse_id, entry_type, item_id, doc_number,
          bags_in, bags_out, kg_in, kg_out, notes, created_by, milling_document_id,
          created_at, revision_count, last_edited_at, last_edited_by, last_edit_reason, updated_at)
       VALUES ($1::uuid, $2::uuid, $3::public.custody_entry_type, $4::uuid, $5,
               $6::numeric, $7::numeric, $8::numeric, $9::numeric, $10, $11::uuid, $12::uuid,
               coalesce($13::timestamptz, now()), $14::int, ${editedAtSql}, $15::uuid, $16, now())
       RETURNING id::text AS id`,
      [
        m.customerId,
        m.warehouseId,
        entryType,
        m.itemId,
        m.referenceNumber,
        isIn ? String(m.bags) : "0",
        isIn ? "0" : String(m.bags),
        isIn ? String(m.kg) : "0",
        isIn ? "0" : String(m.kg),
        m.notes,
        m.createdBy,
        m.millingDocumentId ?? null,
        resolvedTs,
        revCount,
        m.editedBy ?? null,
        m.editReason ?? null,
      ],
    );
    return rows[0].id;
  }

  async lockCustodyBalance(
    tx: PoolClient,
    customerId: string,
    warehouseId: string,
    itemId: string,
  ): Promise<{ kg: number; bags: number }> {
    await lockCustodyOwner(tx, customerId, warehouseId);
    // قفل الرصيد بالعميل والمستودع والصنف معًا، لتجنب استخدام رصيد من مستودع آخر.
    const { rows } = await tx.query<{ balance_kg: string | null; balance_bags: string | null }>(
      `WITH locked_rows AS (
          SELECT kg_in, kg_out, bags_in, bags_out
            FROM public.custody_ledger
           WHERE customer_id = $1::uuid
             AND warehouse_id = $2::uuid
             AND item_id = $3::uuid
             FOR UPDATE
       )
       SELECT
            coalesce(sum(kg_in - kg_out), 0)::text AS balance_kg,
            coalesce(sum(bags_in - bags_out), 0)::text AS balance_bags
         FROM locked_rows`,
      [customerId, warehouseId, itemId],
    );
    return {
      kg: rows[0]?.balance_kg ? Number(rows[0].balance_kg) : 0,
      bags: rows[0]?.balance_bags ? Number(rows[0].balance_bags) : 0,
    };
  }

  async companyAllowsNegativeCustodyDelivery(tx: PoolClient): Promise<boolean> {
    const { rows } = await tx.query<{ allow_negative_custody_delivery: boolean | null }>(
      "SELECT allow_negative_custody_delivery FROM public.company_settings WHERE id = 1 FOR SHARE",
    );
    return rows[0]?.allow_negative_custody_delivery ?? false;
  }

  async getAllowNegativeCustodyDelivery(tx: PoolClient): Promise<boolean> {
    return this.companyAllowsNegativeCustodyDelivery(tx);
  }

  /**
   * خصائص أصناف سند التسليم من الكتالوج داخل المعاملة نفسها — مصدر قواعد التسليم
   * (التصنيف والنشاط وأهلية الأمانة) بدل الاعتماد على اسم الصنف أو على ما ترسله الواجهة.
   */
  async getCustodyDeliveryItems(
    tx: PoolClient,
    itemIds: string[],
  ): Promise<
    Map<
      string,
      {
        id: string;
        name: string;
        itemClass: string | null;
        isActive: boolean;
        isCustodyItem: boolean;
      }
    >
  > {
    const result = new Map<
      string,
      {
        id: string;
        name: string;
        itemClass: string | null;
        isActive: boolean;
        isCustodyItem: boolean;
      }
    >();
    const ids = [...new Set(itemIds.filter((id) => UUID_REGEX.test(id)))];
    if (ids.length === 0) return result;
    const { rows } = await tx.query<{
      id: string;
      name: string | null;
      item_class: string | null;
      is_active: boolean | null;
      is_custody_item: boolean | null;
    }>(
      `SELECT p.id::text AS id,
              coalesce(p.name_ar, p.name) AS name,
              p.item_class::text AS item_class,
              p.is_active,
              p.is_custody_item
         FROM public.products p
        WHERE p.id = ANY($1::uuid[])`,
      [ids],
    );
    for (const row of rows) {
      result.set(row.id.toLowerCase(), {
        id: row.id,
        name: row.name || "صنف أمانة",
        itemClass: row.item_class,
        isActive: row.is_active === true,
        isCustodyItem: row.is_custody_item === true,
      });
    }
    return result;
  }
}

@Injectable()
export class CustodyDocumentRepository {
  /** B1: قفل مستند خدمة مطحنة للقراءة والتحديث (درع التزامن). */
  async getDocumentForUpdate(
    tx: PoolClient,
    documentId: string,
  ): Promise<{
    id: string;
    document_number: string;
    customer_id: string;
    warehouse_id: string;
    sales_invoice_id: string | null;
    status: string;
  } | null> {
    const { rows } = await tx.query<{
      id: string;
      document_number: string;
      customer_id: string;
      warehouse_id: string;
      sales_invoice_id: string | null;
      status: string;
    }>(
      `SELECT id::text, document_number, customer_id::text, warehouse_id::text,
              sales_invoice_id::text, status
         FROM public.milling_service_documents
        WHERE id = $1::uuid
          FOR UPDATE`,
      [documentId],
    );
    return rows[0] ?? null;
  }

  /** قفل مستند استلام المطحنة بكامل بياناته للتعديل. */
  async lockMillingIntakeForEdit(tx: PoolClient, documentId: string) {
    const { rows } = await tx.query<{
      id: string;
      document_number: string;
      customer_id: string;
      warehouse_id: string;
      sales_invoice_id: string | null;
      status: string;
      received_at: string;
      created_at: string;
      billing_basis: string | null;
      fee_per_unit: string | null;
      fee_quantity: string | null;
      revision_count: number;
      last_edited_at: string | null;
      last_edited_by: string | null;
      last_edit_reason: string | null;
      customer_name: string | null;
      customer_phone: string | null;
      warehouse_name: string | null;
    }>(
      `SELECT d.id::text, d.document_number, d.customer_id::text, d.warehouse_id::text,
              d.sales_invoice_id::text, d.status, d.received_at::text, d.created_at::text,
              d.billing_basis, d.fee_per_unit::text, d.fee_quantity::text,
              coalesce(d.revision_count, 1) AS revision_count,
              d.last_edited_at::text, d.last_edited_by::text, d.last_edit_reason,
              c.name AS customer_name,
              c.phone AS customer_phone,
              coalesce(w.name_ar, w.name) AS warehouse_name
         FROM public.milling_service_documents d
         LEFT JOIN public.customers c ON c.id = d.customer_id
         LEFT JOIN public.warehouses w ON w.id = d.warehouse_id
        WHERE d.id = $1::uuid
          FOR UPDATE OF d`,
      [documentId],
    );
    return rows[0] ?? null;
  }

  async getMillingIntakeCustodyLines(tx: PoolClient, documentId: string) {
    const { rows } = await tx.query<{
      id: string;
      item_id: string;
      doc_number: string | null;
      bags_in: string;
      kg_in: string;
      notes: string | null;
      created_at: string;
      item_name: string | null;
      sku: string | null;
      package_weight_kg: string | null;
    }>(
      `SELECT cl.id::text, cl.item_id::text, cl.doc_number,
              cl.bags_in::text, cl.kg_in::text, cl.notes, cl.created_at::text,
              coalesce(p.name_ar, p.name) AS item_name,
              p.sku,
              p.package_weight_kg::text AS package_weight_kg
         FROM public.custody_ledger cl
         LEFT JOIN public.products p ON p.id = cl.item_id
        WHERE cl.milling_document_id = $1::uuid
          AND cl.entry_type = 'INTAKE'
        ORDER BY cl.created_at ASC, cl.id ASC
        FOR UPDATE OF cl`,
      [documentId],
    );
    return rows;
  }

  async evaluateMillingIntakeEditability(
    tx: PoolClient,
    documentId: string,
    doc: { status: string; received_at: string; sales_invoice_id: string | null },
    invoice: { status: string; sale_date: string } | null,
  ): Promise<{
    editMode: "full" | "fee_only" | "blocked";
    blockers: string[];
    custodyLockedReasons: string[];
  }> {
    const financialBlockers: string[] = [];
    const custodyLockedReasons: string[] = [];

    if (doc.status !== "RECEIVED") {
      custodyLockedReasons.push(
        doc.status === "PROCESSED"
          ? "تم طحن حبوب هذا المستند بالفعل — الحبوب والعميل والمستودع مقفلة، ويسمح بتعديل الأجور والدفع فقط"
          : "تم تسليم هذا المستند وإغلاقه — الحبوب والعميل والمستودع مقفلة، ويسمح بتعديل الأجور والدفع فقط",
      );
    }

    if (invoice && ["draft", "cancelled", "returned"].includes(invoice.status)) {
      financialBlockers.push("فاتورة الأجور المرتبطة ملغاة أو مسودة أو مرتجعة");
    }

    const docDate = (invoice?.sale_date || doc.received_at || "").slice(0, 10);
    if (docDate) {
      const { rows: periodRows } = await tx.query<{ status: string | null }>(
        `SELECT status::text FROM public.fiscal_periods
          WHERE $1::date BETWEEN start_date AND end_date LIMIT 1`,
        [docDate],
      );
      if (periodRows[0]?.status === "CLOSED") {
        financialBlockers.push(`الفترة المالية لتاريخ السند (${docDate}) مقفلة`);
      }
    }

    const [
      downstreamCustodyRes,
      returnsRes,
      allocRes,
      directPayRes,
      openingCreditRes,
      chequesRes,
      loyaltyRes,
    ] = await Promise.all([
      tx.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt FROM public.custody_ledger
          WHERE milling_document_id = $1::uuid
            AND entry_type IN ('MILLING', 'DELIVERY')`,
        [documentId],
      ),
      tx.query<{ cnt: string }>(
        "SELECT count(*)::text AS cnt FROM public.sales_returns WHERE invoice_id = $1::uuid",
        [doc.sales_invoice_id],
      ),
      tx.query<{ cnt: string }>(
        "SELECT count(*)::text AS cnt FROM public.customer_payment_allocations WHERE invoice_id = $1::uuid",
        [doc.sales_invoice_id],
      ),
      tx.query<{ cnt: string }>(
        "SELECT count(*)::text AS cnt FROM public.customer_payments WHERE invoice_id = $1::uuid",
        [doc.sales_invoice_id],
      ),
      tx.query<{ cnt: string }>(
        "SELECT count(*)::text AS cnt FROM public.customer_opening_credit_allocations WHERE invoice_id = $1::uuid",
        [doc.sales_invoice_id],
      ),
      tx.query<{ cnt: string }>(
        "SELECT count(*)::text AS cnt FROM public.cheques_register WHERE invoice_id = $1::uuid AND status <> 'CANCELLED'",
        [doc.sales_invoice_id],
      ),
      tx.query<{ cnt: string }>(
        "SELECT count(*)::text AS cnt FROM public.loyalty_transactions WHERE reference_type = 'sales_invoice' AND reference_id = $1::uuid",
        [doc.sales_invoice_id],
      ),
    ]);

    if (Number(downstreamCustodyRes.rows[0]?.cnt ?? 0) > 0 && doc.status === "RECEIVED") {
      custodyLockedReasons.push(
        "توجد حركات طحن أو تسليم لاحقة مرتبطة بمستند الاستلام — بيانات الحبوب مقفلة",
      );
    }
    if (Number(returnsRes.rows[0]?.cnt ?? 0) > 0) {
      financialBlockers.push("توجد مرتجعات مبيعات مسجلة على فاتورة أجور الطحن");
    }
    if (
      Number(allocRes.rows[0]?.cnt ?? 0) > 0 ||
      Number(directPayRes.rows[0]?.cnt ?? 0) > 0 ||
      Number(openingCreditRes.rows[0]?.cnt ?? 0) > 0
    ) {
      financialBlockers.push("توجد سندات قبض أو تخصيصات سداد مرتبطة بفاتورة أجور الطحن");
    }
    if (Number(chequesRes.rows[0]?.cnt ?? 0) > 0) {
      financialBlockers.push("يوجد شيك مسجل ومرتبط بفاتورة أجور الطحن");
    }
    if (Number(loyaltyRes.rows[0]?.cnt ?? 0) > 0) {
      financialBlockers.push("توجد حركات نقاط ولاء مرتبطة بفاتورة أجور الطحن");
    }

    const editMode =
      financialBlockers.length > 0
        ? "blocked"
        : custodyLockedReasons.length > 0
          ? "fee_only"
          : "full";

    return {
      editMode,
      blockers: financialBlockers,
      custodyLockedReasons,
    };
  }

  async checkMillingIntakeBlockers(
    tx: PoolClient,
    documentId: string,
    doc: { status: string; received_at: string; sales_invoice_id: string | null },
    invoice: { status: string; sale_date: string } | null,
  ): Promise<string[]> {
    const res = await this.evaluateMillingIntakeEditability(tx, documentId, doc, invoice);
    return [...res.blockers, ...res.custodyLockedReasons];
  }

  async getInvoiceNetCustomerLedgerDebit(
    tx: PoolClient,
    invoiceId: string,
    customerId: string | null,
  ): Promise<number> {
    if (!invoiceId || !customerId) return 0;
    const { rows } = await tx.query<{ net_debit: string }>(
      `SELECT coalesce(sum(debit - credit), 0)::text AS net_debit
         FROM public.customer_ledger
        WHERE reference_type = 'sales_invoice'
          AND reference_id = $1::uuid
          AND customer_id = $2::uuid`,
      [invoiceId, customerId],
    );
    return Math.round(Number(rows[0]?.net_debit ?? 0) * 100) / 100;
  }

  async deleteMillingIntakeCustodyLines(tx: PoolClient, documentId: string): Promise<void> {
    await tx.query(
      `DELETE FROM public.custody_ledger
        WHERE milling_document_id = $1::uuid
          AND entry_type = 'INTAKE'`,
      [documentId],
    );
  }

  async updateMillingServiceDocumentHeader(
    tx: PoolClient,
    args: {
      documentId: string;
      customerId: string;
      warehouseId: string;
      billingBasis: string;
      feePerUnit: number;
      feeQuantity: number;
      receivedAt?: string | null;
      revisionCount: number;
      editedBy: string;
      editReason: string;
    },
  ): Promise<void> {
    await tx.query(
      `UPDATE public.milling_service_documents
          SET customer_id = $2::uuid,
              warehouse_id = $3::uuid,
              billing_basis = $4,
              fee_per_unit = $5::numeric,
              fee_quantity = $6::numeric,
              received_at = coalesce($7::timestamptz, received_at),
              revision_count = $8::int,
              last_edited_at = now(),
              last_edited_by = $9::uuid,
              last_edit_reason = $10,
              updated_at = now()
        WHERE id = $1::uuid`,
      [
        args.documentId,
        args.customerId,
        args.warehouseId,
        args.billingBasis,
        String(args.feePerUnit),
        String(args.feeQuantity),
        resolveBusinessTimestamp(args.receivedAt),
        args.revisionCount,
        args.editedBy,
        args.editReason,
      ],
    );
  }

  /** قفل كل سطور سند التسليم (DELIVERY) التي تشترك في نفس رقم السند. */
  async resolveDeliveryVoucherForEdit(tx: PoolClient, idOrDocNumber: string) {
    let targetDocNumber: string | null = null;
    if (UUID_REGEX.test(idOrDocNumber)) {
      const { rows: found } = await tx.query<{ doc_number: string | null }>(
        `SELECT doc_number FROM public.custody_ledger
          WHERE id = $1::uuid AND entry_type = 'DELIVERY'
          LIMIT 1`,
        [idOrDocNumber],
      );
      targetDocNumber = found[0]?.doc_number ?? null;
      if (!targetDocNumber) {
        // صف نادر بدون doc_number
        const { rows: singleRows } = await tx.query<{
          id: string;
          customer_id: string;
          warehouse_id: string;
          item_id: string;
          doc_number: string | null;
          bags_out: string;
          kg_out: string;
          notes: string | null;
          milling_document_id: string | null;
          created_at: string;
          revision_count: number;
          last_edited_at: string | null;
          last_edited_by: string | null;
          last_edit_reason: string | null;
          customer_name: string | null;
          warehouse_name: string | null;
          item_name: string | null;
          item_sku: string | null;
          item_class: string | null;
        }>(
          `SELECT cl.id::text, cl.customer_id::text, cl.warehouse_id::text, cl.item_id::text,
                  cl.doc_number, cl.bags_out::text, cl.kg_out::text, cl.notes,
                  cl.milling_document_id::text, cl.created_at::text,
                  coalesce(cl.revision_count, 1) AS revision_count,
                  cl.last_edited_at::text, cl.last_edited_by::text, cl.last_edit_reason,
                  c.name AS customer_name,
                  coalesce(w.name_ar, w.name) AS warehouse_name,
                  coalesce(p.name_ar, p.name) AS item_name,
                  p.sku AS item_sku,
                  p.item_class::text AS item_class
             FROM public.custody_ledger cl
             LEFT JOIN public.customers c ON c.id = cl.customer_id
             LEFT JOIN public.warehouses w ON w.id = cl.warehouse_id
             LEFT JOIN public.products p ON p.id = cl.item_id
            WHERE cl.id = $1::uuid AND cl.entry_type = 'DELIVERY'
            FOR UPDATE OF cl`,
          [idOrDocNumber],
        );
        if (!singleRows.length) return null;
        return {
          stableId: singleRows[0].id,
          docNumber: singleRows[0].doc_number ?? `DEL-${singleRows[0].id.slice(0, 8)}`,
          customerId: singleRows[0].customer_id,
          customerName: singleRows[0].customer_name,
          warehouseId: singleRows[0].warehouse_id,
          warehouseName: singleRows[0].warehouse_name,
          millingDocumentId: singleRows[0].milling_document_id,
          createdAt: singleRows[0].created_at,
          notes: singleRows[0].notes,
          revisionCount: Math.max(...singleRows.map((r) => Number(r.revision_count ?? 1))),
          lastEditedAt: singleRows[0].last_edited_at,
          lastEditReason: singleRows[0].last_edit_reason,
          rows: singleRows,
        };
      }
    } else {
      targetDocNumber = idOrDocNumber;
    }

    const { rows } = await tx.query<{
      id: string;
      customer_id: string;
      warehouse_id: string;
      item_id: string;
      doc_number: string | null;
      bags_out: string;
      kg_out: string;
      notes: string | null;
      milling_document_id: string | null;
      created_at: string;
      revision_count: number;
      last_edited_at: string | null;
      last_edited_by: string | null;
      last_edit_reason: string | null;
      customer_name: string | null;
      warehouse_name: string | null;
      item_name: string | null;
      item_sku: string | null;
      item_class: string | null;
    }>(
      `SELECT cl.id::text, cl.customer_id::text, cl.warehouse_id::text, cl.item_id::text,
              cl.doc_number, cl.bags_out::text, cl.kg_out::text, cl.notes,
              cl.milling_document_id::text, cl.created_at::text,
              coalesce(cl.revision_count, 1) AS revision_count,
              cl.last_edited_at::text, cl.last_edited_by::text, cl.last_edit_reason,
              c.name AS customer_name,
              coalesce(w.name_ar, w.name) AS warehouse_name,
              coalesce(p.name_ar, p.name) AS item_name,
              p.sku AS item_sku,
              p.item_class::text AS item_class
         FROM public.custody_ledger cl
         LEFT JOIN public.customers c ON c.id = cl.customer_id
         LEFT JOIN public.warehouses w ON w.id = cl.warehouse_id
         LEFT JOIN public.products p ON p.id = cl.item_id
        WHERE cl.entry_type = 'DELIVERY'
          AND cl.doc_number = $1
        ORDER BY cl.created_at ASC, cl.id ASC
        FOR UPDATE OF cl`,
      [targetDocNumber],
    );
    if (!rows.length) return null;

    return {
      stableId: rows[0].id,
      docNumber: rows[0].doc_number ?? targetDocNumber,
      customerId: rows[0].customer_id,
      customerName: rows[0].customer_name,
      warehouseId: rows[0].warehouse_id,
      warehouseName: rows[0].warehouse_name,
      millingDocumentId: rows.find((r) => r.milling_document_id)?.milling_document_id ?? null,
      createdAt: rows[0].created_at,
      notes: rows[0].notes,
      revisionCount: Math.max(1, ...rows.map((r) => Number(r.revision_count ?? 1))),
      lastEditedAt: rows.find((r) => r.last_edited_at)?.last_edited_at ?? null,
      lastEditReason: rows.find((r) => r.last_edit_reason)?.last_edit_reason ?? null,
      rows,
    };
  }

  async checkMillingDeliveryBlockers(
    tx: PoolClient,
    voucher: { createdAt: string },
  ): Promise<string[]> {
    const blockers: string[] = [];
    const docDate = (voucher.createdAt || "").slice(0, 10);
    if (docDate) {
      const { rows: periodRows } = await tx.query<{ status: string | null }>(
        `SELECT status::text FROM public.fiscal_periods
          WHERE $1::date BETWEEN start_date AND end_date LIMIT 1`,
        [docDate],
      );
      if (periodRows[0]?.status === "CLOSED") {
        blockers.push(`الفترة المالية لتاريخ سند التسليم (${docDate}) مقفلة`);
      }
    }
    return blockers;
  }

  async deleteMillingDeliveryLinesByVoucher(
    tx: PoolClient,
    args: { docNumber: string | null; stableId: string },
  ): Promise<void> {
    if (args.docNumber) {
      await tx.query(
        `DELETE FROM public.custody_ledger
          WHERE entry_type = 'DELIVERY'
            AND doc_number = $1`,
        [args.docNumber],
      );
    } else {
      await tx.query(
        `DELETE FROM public.custody_ledger
          WHERE entry_type = 'DELIVERY'
            AND id = $1::uuid`,
        [args.stableId],
      );
    }
  }

  async insertMillingRevision(
    tx: PoolClient,
    args: {
      documentType: "milling_intake" | "milling_delivery" | "milling_operation";
      documentId: string;
      documentNumber: string;
      revisionNumber: number;
      editReason: string;
      editedBy: string;
      beforeSnapshot: Record<string, unknown>;
      afterSnapshot: Record<string, unknown>;
      reversedJournalEntryId: string | null;
      newJournalEntryId: string | null;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.invoice_revisions
         (document_type, document_id, document_number, revision_number, edit_reason, edited_by,
          before_snapshot, after_snapshot, reversed_journal_entry_id, new_journal_entry_id)
       VALUES ($1, $2::uuid, $3, $4::int, $5, $6::uuid, $7::jsonb, $8::jsonb, $9::uuid, $10::uuid)
       RETURNING id::text AS id`,
      [
        args.documentType,
        args.documentId,
        args.documentNumber,
        args.revisionNumber,
        args.editReason,
        args.editedBy,
        JSON.stringify(args.beforeSnapshot),
        JSON.stringify(args.afterSnapshot),
        args.reversedJournalEntryId,
        args.newJournalEntryId,
      ],
    );
    return rows[0].id;
  }

  async getMillingRevisions(
    tx: PoolClient,
    documentType: "milling_intake" | "milling_delivery",
    idOrDocNumber: string,
  ) {
    let targetId = idOrDocNumber;
    if (documentType === "milling_delivery") {
      const voucher = await this.resolveDeliveryVoucherForEdit(tx, idOrDocNumber);
      if (voucher) {
        targetId = voucher.stableId;
      } else if (!UUID_REGEX.test(idOrDocNumber)) {
        // Fallback by document_number in invoice_revisions directly
        const { rows } = await tx.query<{
          id: string;
          document_type: string;
          document_id: string;
          document_number: string;
          revision_number: number;
          edit_reason: string;
          edited_by: string | null;
          edited_by_name: string | null;
          edited_at: string;
          before_snapshot: Record<string, unknown>;
          after_snapshot: Record<string, unknown>;
          reversed_journal_entry_id: string | null;
          new_journal_entry_id: string | null;
        }>(
          `SELECT r.id::text, r.document_type, r.document_id::text, r.document_number,
                  r.revision_number, r.edit_reason, r.edited_by::text,
                  coalesce(nullif(trim(p.full_name), ''), r.edited_by::text) AS edited_by_name,
                  r.edited_at::text, r.before_snapshot, r.after_snapshot,
                  r.reversed_journal_entry_id::text, r.new_journal_entry_id::text
             FROM public.invoice_revisions r
             LEFT JOIN public.profiles p ON p.id = r.edited_by
            WHERE r.document_type = $1 AND r.document_number = $2
            ORDER BY r.revision_number DESC`,
          [documentType, idOrDocNumber],
        );
        return rows;
      }
    }

    const { rows } = await tx.query<{
      id: string;
      document_type: string;
      document_id: string;
      document_number: string;
      revision_number: number;
      edit_reason: string;
      edited_by: string | null;
      edited_by_name: string | null;
      edited_at: string;
      before_snapshot: Record<string, unknown>;
      after_snapshot: Record<string, unknown>;
      reversed_journal_entry_id: string | null;
      new_journal_entry_id: string | null;
    }>(
      `SELECT r.id::text, r.document_type, r.document_id::text, r.document_number,
              r.revision_number, r.edit_reason, r.edited_by::text,
              coalesce(nullif(trim(p.full_name), ''), r.edited_by::text) AS edited_by_name,
              r.edited_at::text, r.before_snapshot, r.after_snapshot,
              r.reversed_journal_entry_id::text, r.new_journal_entry_id::text
         FROM public.invoice_revisions r
         LEFT JOIN public.profiles p ON p.id = r.edited_by
        WHERE r.document_type = $1 AND r.document_id = $2::uuid
        ORDER BY r.revision_number DESC`,
      [documentType, targetId],
    );
    return rows;
  }

  /** تحديث حالة المستند مع طابع زمني مناسب لكل انتقال. */
  async updateDocumentStatus(tx: PoolClient, documentId: string, status: string): Promise<void> {
    const stampCol =
      status === "PROCESSED" ? "processed_at" : status === "DELIVERED" ? "delivered_at" : null;
    if (stampCol) {
      await tx.query(
        `UPDATE public.milling_service_documents
            SET status = $2, ${stampCol} = now(), updated_at = now()
          WHERE id = $1::uuid`,
        [documentId, status],
      );
    } else {
      await tx.query(
        `UPDATE public.milling_service_documents
            SET status = $2, updated_at = now()
          WHERE id = $1::uuid`,
        [documentId, status],
      );
    }
  }

  /** ربط مستند أمانة بفاتورة مبيعات — عقد القاعدة: صفوف الدفتر المربوطة
   *  بفاتورة تحمل unit_price=0 وamount=0 (custody_ledger_invoice_only_money_check). */
  async linkInvoice(
    tx: PoolClient,
    args: { documentId: string; invoiceId: string },
  ): Promise<void> {
    await tx.query(
      `UPDATE public.milling_service_documents
          SET sales_invoice_id = $2::uuid, updated_at = now()
        WHERE id = $1::uuid`,
      [args.documentId, args.invoiceId],
    );
  }

  /** إنشاء مستند خدمة مطحنة — الفاتورة تُنشأ أولاً لأن sales_invoice_id NOT NULL. */
  async insertServiceDocument(
    tx: PoolClient,
    d: {
      customerId: string;
      warehouseId: string;
      billingBasis: string;
      feePerUnit: number;
      feeQuantity: number;
      /** null = سند استلام عيني (الأجور تُفوتر عند الطحن). */
      invoiceId: string | null;
      status: string;
      createdBy: string;
      receivedAt?: string | null;
    },
  ): Promise<{ documentId: string; documentNumber: string }> {
    const documentNumber = await tx
      .query<{ n: string }>("SELECT public.fn_next_document_number('milling_service') AS n")
      .then((r) => r.rows[0].n);
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.milling_service_documents
         (document_number, customer_id, warehouse_id, billing_basis, fee_per_unit, fee_quantity,
          sales_invoice_id, status, created_by, received_at)
       VALUES ($1, $2::uuid, $3::uuid, $4, $5::numeric, $6::numeric,
               $7::uuid, $8, $9::uuid, coalesce($10::timestamptz, now()))
       RETURNING id::text AS id`,
      [
        documentNumber,
        d.customerId,
        d.warehouseId,
        d.billingBasis,
        String(d.feePerUnit),
        String(d.feeQuantity),
        d.invoiceId,
        d.status,
        d.createdBy,
        resolveBusinessTimestamp(d.receivedAt),
      ],
    );
    return { documentId: rows[0].id, documentNumber };
  }

  /** ربط حركات دفتر الأمانات (الأنشطة الآن بموجب سند) بالمستند. */
  async linkMovementsToDocument(
    tx: PoolClient,
    args: { documentId: string; docNumber: string },
  ): Promise<void> {
    await tx.query(
      `UPDATE public.custody_ledger
          SET milling_document_id = $1::uuid
        WHERE doc_number = $2`,
      [args.documentId, args.docNumber],
    );
  }

  /** تحديث المستند بمعرف فاتورة المبيعات. */
  async updateDocumentInvoice(
    tx: PoolClient,
    documentId: string,
    invoiceId: string,
  ): Promise<void> {
    await tx.query(
      `UPDATE public.milling_service_documents
          SET sales_invoice_id = $2::uuid, updated_at = now()
        WHERE id = $1::uuid`,
      [documentId, invoiceId],
    );
  }

  /** تسجيل حركة تعديل أمانة بإشارة صريحة (دخول موجب / خروج سالب). */
  async insertAdjustment(
    tx: PoolClient,
    a: {
      customerId: string;
      warehouseId: string;
      itemId: string;
      bagsDelta: number;
      kgDelta: number;
      reason: string;
      referenceNumber: string;
      createdBy: string;
    },
  ): Promise<string> {
    await lockCustodyOwner(tx, a.customerId, a.warehouseId);
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.custody_ledger
         (customer_id, warehouse_id, entry_type, item_id, doc_number,
          bags_in, bags_out, kg_in, kg_out, notes, created_by)
       VALUES ($1::uuid, $2::uuid, 'ADJUSTMENT', $3::uuid, $4,
               $5::numeric, $6::numeric, $7::numeric, $8::numeric, $9, $10::uuid)
       RETURNING id::text AS id`,
      [
        a.customerId,
        a.warehouseId,
        a.itemId,
        a.referenceNumber,
        String(Math.max(0, a.bagsDelta)),
        String(Math.max(0, -a.bagsDelta)),
        String(Math.max(0, a.kgDelta)),
        String(Math.max(0, -a.kgDelta)),
        `تسوية أمانة — ${a.reason}`,
        a.createdBy,
      ],
    );
    return rows[0].id;
  }
}
