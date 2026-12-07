import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";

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
      customerId: string;
      warehouseId: string;
      itemId: string;
      movementType: string;
      bags: number;
      kg: number;
      referenceNumber: string;
      notes: string | null;
      createdBy: string;
    },
  ): Promise<string> {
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
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.custody_ledger
         (customer_id, warehouse_id, entry_type, item_id, doc_number,
          bags_in, bags_out, kg_in, kg_out, notes, created_by)
       VALUES ($1::uuid, $2::uuid, $3::public.custody_entry_type, $4::uuid, $5,
               $6::numeric, $7::numeric, $8::numeric, $9::numeric, $10, $11::uuid)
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
      invoiceId: string;
      status: string;
      createdBy: string;
    },
  ): Promise<{ documentId: string; documentNumber: string }> {
    const documentNumber = await tx
      .query<{ n: string }>("SELECT public.fn_next_document_number('milling_service') AS n")
      .then((r) => r.rows[0].n);
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.milling_service_documents
         (document_number, customer_id, warehouse_id, billing_basis, fee_per_unit, fee_quantity,
          sales_invoice_id, status, created_by)
       VALUES ($1, $2::uuid, $3::uuid, $4, $5::numeric, $6::numeric,
               $7::uuid, $8, $9::uuid)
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
    const isIn = a.bagsDelta > 0 || a.kgDelta > 0;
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
        isIn ? String(Math.abs(a.bagsDelta)) : "0",
        isIn ? "0" : String(Math.abs(a.bagsDelta)),
        isIn ? String(Math.abs(a.kgDelta)) : "0",
        isIn ? "0" : String(Math.abs(a.kgDelta)),
        `تسوية أمانة — ${a.reason}`,
        a.createdBy,
      ],
    );
    return rows[0].id;
  }
}
