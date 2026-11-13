/** أرصدة أول المدة لأمانات العملاء — فصل تشغيلي كامل عن مخزون الشركة والذمم. */
import type { PoolClient } from "pg";
import { AuthorizationError, BusinessRuleError } from "@/server/shared/errors/domain-error";
import type { ServerSession } from "@/server/shared/auth/session";
import { withTransaction } from "@/server/shared/db/transaction";
import { hasRole } from "@/server/domains/sales/infrastructure/sales.repository";
import {
  auditLog,
  custodyBalance,
  insertCustodyLedger,
  lockCustodyKey,
  productTypeFacts,
} from "../infrastructure/custody.repository";
import {
  custodyOpeningLines,
  insertCustodyOpeningDocument,
  insertCustodyOpeningLine,
  insertCustodyOpeningReversal,
  lockCustodyOpeningDocument,
  nextCustodyOpeningNumber,
  setCustodyOpeningDocumentStatus,
  type CustodyOpeningLineInput,
} from "../infrastructure/custody-opening.repository";

export type { CustodyOpeningLineInput } from "../infrastructure/custody-opening.repository";

async function assertOpeningCustodyRole(tx: PoolClient, userId: string): Promise<void> {
  for (const role of ["owner", "manager", "accountant", "warehouse"]) {
    if (await hasRole(tx, userId, role)) return;
  }
  throw new AuthorizationError(
    "Only an owner, manager, accountant or warehouse user may open milling custody balances",
  );
}

async function validateLine(tx: PoolClient, line: CustodyOpeningLineInput): Promise<void> {
  if (!line.customerId || !line.warehouseId) {
    throw new BusinessRuleError(
      "Customer and warehouse are required for a custody opening line",
    );
  }
  const grainId = line.grainItemId || line.itemId;
  if (!grainId) {
    throw new BusinessRuleError(
      "Grain item is required for a custody opening line",
    );
  }
  const isComposite = line.stage === "COMPOSITE" || line.grainItemId != null;
  if (isComposite) {
    const receivedBags = line.receivedBags ?? 0;
    const receivedKg = line.receivedKg ?? 0;
    const milledBags = line.milledBags ?? 0;
    const deliveredBags = line.deliveredBags ?? 0;

    if (receivedBags < 0 || receivedKg < 0 || (receivedBags === 0 && receivedKg === 0)) {
      throw new BusinessRuleError(
        "Received custody quantities must be positive and include bags or kilograms",
      );
    }
    if (milledBags > receivedBags) {
      throw new BusinessRuleError(
        `Milled bags (${milledBags}) cannot exceed total received bags (${receivedBags})`,
      );
    }
    if (deliveredBags > milledBags) {
      throw new BusinessRuleError(
        `Delivered bags (${deliveredBags}) cannot exceed milled bags (${milledBags})`,
      );
    }
    if (milledBags > 0 && line.outputItemId) {
      const outFacts = await productTypeFacts(tx, line.outputItemId);
      if (
        !outFacts ||
        !outFacts.is_active ||
        !outFacts.is_custody_item ||
        !["FINISHED_GOOD", "BY_PRODUCT"].includes(outFacts.item_class)
      ) {
        throw new BusinessRuleError(
          "Output opening custody lines require an active customer-custody FINISHED_GOOD or BY_PRODUCT item",
        );
      }
    }
    const grainFacts = await productTypeFacts(tx, grainId);
    if (
      !grainFacts ||
      !grainFacts.is_active ||
      !grainFacts.is_custody_item ||
      grainFacts.item_class !== "RAW_MATERIAL"
    ) {
      throw new BusinessRuleError(
        "Raw opening custody lines require an active customer-custody RAW_MATERIAL item",
      );
    }
  } else {
    if (
      (line.bags ?? 0) < 0 ||
      (line.kg ?? 0) < 0 ||
      ((line.bags ?? 0) === 0 && (line.kg ?? 0) === 0)
    ) {
      throw new BusinessRuleError(
        "Custody opening quantities must be non-negative and include bags or kilograms",
      );
    }
    const facts = await productTypeFacts(tx, grainId);
    const needsRaw = line.stage === "RAW_PENDING" || line.stage === "IN_PROCESS";
    const validClass = needsRaw
      ? facts?.item_class === "RAW_MATERIAL"
      : facts?.item_class === "FINISHED_GOOD" || facts?.item_class === "BY_PRODUCT";
    if (!facts || !facts.is_active || !facts.is_custody_item || !validClass) {
      throw new BusinessRuleError(
        needsRaw
          ? "Raw opening custody lines require an active customer-custody RAW_MATERIAL item"
          : "Output opening custody lines require an active customer-custody FINISHED_GOOD or BY_PRODUCT item",
      );
    }
  }
}

export async function createCustodyOpeningBalance(
  session: ServerSession,
  input: { effectiveDate: string; notes?: string | null; lines: CustodyOpeningLineInput[] },
): Promise<{ documentId: string; documentNumber: string }> {
  return withTransaction(async (tx) => {
    await assertOpeningCustodyRole(tx, session.userId);
    if (!input.effectiveDate) throw new BusinessRuleError("Effective date is required");
    if (!Array.isArray(input.lines) || input.lines.length === 0) {
      throw new BusinessRuleError("At least one custody opening line is required");
    }
    for (const line of input.lines) await validateLine(tx, line);
    const documentNumber = await nextCustodyOpeningNumber(tx, input.effectiveDate);
    const documentId = await insertCustodyOpeningDocument(tx, {
      number: documentNumber,
      effectiveDate: input.effectiveDate,
      notes: input.notes,
      createdBy: session.userId,
    });
    for (const line of input.lines) await insertCustodyOpeningLine(tx, documentId, line);
    await auditLog(tx, {
      actorId: session.userId,
      action: "milling.custody_opening.created",
      entityType: "milling_custody_opening_documents",
      entityId: documentId,
      payload: {
        document_number: documentNumber,
        effective_date: input.effectiveDate,
        line_count: input.lines.length,
      },
    });
    return { documentId, documentNumber };
  });
}

export async function postCustodyOpeningBalance(
  session: ServerSession,
  documentId: string,
): Promise<{ documentId: string }> {
  return withTransaction(async (tx) => {
    await assertOpeningCustodyRole(tx, session.userId);
    const doc = await lockCustodyOpeningDocument(tx, documentId);
    if (!doc) throw new BusinessRuleError("Custody opening document not found");
    if (doc.status !== "DRAFT")
      throw new BusinessRuleError(`Document ${doc.document_number} is already ${doc.status}`);
    const lines = await custodyOpeningLines(tx, documentId);
    if (lines.length === 0) throw new BusinessRuleError("Custody opening document has no lines");
    for (const line of lines) {
      const isComposite = line.stage === "COMPOSITE" || line.grain_item_id != null;
      if (isComposite) {
        const grainId = line.grain_item_id || line.item_id;
        const outputId = line.output_item_id || line.item_id;
        const remRawBags = Number(line.remaining_raw_bags ?? 0);
        const remRawKg = Number(line.remaining_raw_kg ?? 0);
        const remOutBags = Number(line.remaining_output_bags ?? 0);
        const remOutKg = Number(line.remaining_output_kg ?? 0);

        // 1. الحبوب الخام غير المطحونة المتبقية بالمطحنة
        if (remRawBags > 0 || remRawKg > 0) {
          await lockCustodyKey(tx, line.customer_id, line.warehouse_id, grainId);
          await insertCustodyLedger(tx, {
            customerId: line.customer_id,
            warehouseId: line.warehouse_id,
            entryType: "OPENING",
            itemId: grainId,
            docNumber: doc.document_number,
            bagsIn: remRawBags,
            kgIn: remRawKg,
            notes: [
              "رصيد افتتاحي أمانات حبوب غير مطحونة",
              line.legacy_reference,
              line.notes,
            ]
              .filter(Boolean)
              .join(" — "),
            actorId: session.userId,
            sourceType: "milling_custody_opening",
            sourceId: documentId,
          });
        }

        // 2. النواتج المطحونة الجاهزة للتسليم بالمطحنة (تظهر فوراً في واجهة التسليم)
        if (remOutBags > 0 || remOutKg > 0) {
          await lockCustodyKey(tx, line.customer_id, line.warehouse_id, outputId);
          await insertCustodyLedger(tx, {
            customerId: line.customer_id,
            warehouseId: line.warehouse_id,
            entryType: "OPENING",
            itemId: outputId,
            docNumber: doc.document_number,
            bagsIn: remOutBags,
            kgIn: remOutKg,
            notes: [
              "رصيد افتتاحي أمانات نواتج مطحونة جاهزة للتسليم",
              line.legacy_reference,
              line.notes,
            ]
              .filter(Boolean)
              .join(" — "),
            actorId: session.userId,
            sourceType: "milling_custody_opening",
            sourceId: documentId,
          });
        }

        // 3. الجانب المالي لخدمة الطحن (دفتر أستاذ العميل)
        const remAmount = Number(line.remaining_amount ?? 0);
        if (remAmount !== 0) {
          const isDebit = remAmount > 0;
          const debitVal = isDebit ? remAmount : 0;
          const creditVal = isDebit ? 0 : Math.abs(remAmount);
          await tx.query(
            `INSERT INTO public.customer_ledger
               (customer_id, entry_type, debit, credit, reference_id, reference_type, occurred_at, created_by, note)
             VALUES ($1::uuid, 'adjustment', $2::numeric, $3::numeric, $4::uuid, 'milling_custody_opening',
               $5::date::timestamptz, $6::uuid, $7)`,
            [
              line.customer_id,
              debitVal,
              creditVal,
              documentId,
              doc.effective_date,
              session.userId,
              `رصيد افتتاحي خدمة طحن أمانات ${doc.document_number}${isDebit ? " (متبقي مستحق على العميل)" : " (دفعة مقدمة)"}`,
            ],
          );
        }
      } else {
        // Legacy single line
        await lockCustodyKey(tx, line.customer_id, line.warehouse_id, line.item_id);
        await insertCustodyLedger(tx, {
          customerId: line.customer_id,
          warehouseId: line.warehouse_id,
          entryType: "OPENING",
          itemId: line.item_id,
          docNumber: doc.document_number,
          bagsIn: Number(line.bags),
          kgIn: Number(line.kg),
          notes: ["رصيد افتتاحي أمانات", line.stage, line.legacy_reference, line.notes]
            .filter(Boolean)
            .join(" — "),
          actorId: session.userId,
          sourceType: "milling_custody_opening",
          sourceId: documentId,
        });
      }
    }
    await setCustodyOpeningDocumentStatus(tx, {
      documentId,
      status: "POSTED",
      actorId: session.userId,
    });
    await auditLog(tx, {
      actorId: session.userId,
      action: "milling.custody_opening.posted",
      entityType: "milling_custody_opening_documents",
      entityId: documentId,
      payload: {
        document_number: doc.document_number,
        line_count: lines.length,
        stock_impact: "NONE — customer custody",
      },
    });
    return { documentId };
  });
}

export async function reverseCustodyOpeningBalance(
  session: ServerSession,
  input: { documentId: string; reason: string },
): Promise<{ reversalDocumentId: string }> {
  return withTransaction(async (tx) => {
    await assertOpeningCustodyRole(tx, session.userId);
    const reason = input.reason?.trim();
    if (!reason)
      throw new BusinessRuleError("Reversing a custody opening balance requires a reason");
    const doc = await lockCustodyOpeningDocument(tx, input.documentId);
    if (!doc || doc.status !== "POSTED")
      throw new BusinessRuleError("Only a posted custody opening document can be reversed");
    const reversalNumber = await nextCustodyOpeningNumber(tx, doc.effective_date);
    const reversalDocumentId = await insertCustodyOpeningReversal(tx, {
      originalId: doc.id,
      number: reversalNumber,
      effectiveDate: doc.effective_date,
      notes: `عكس رصيد أمانات افتتاحي ${doc.document_number}: ${reason}`,
      actorId: session.userId,
    });
    const { rows } = await tx.query<{
      customer_id: string;
      warehouse_id: string;
      item_id: string;
      bags_in: string;
      kg_in: string;
    }>(
      `SELECT customer_id::text AS customer_id, warehouse_id::text AS warehouse_id, item_id::text AS item_id,
              bags_in::text AS bags_in, kg_in::text AS kg_in
         FROM public.custody_ledger
        WHERE source_type = 'milling_custody_opening' AND source_id = $1::uuid
        FOR UPDATE`,
      [doc.id],
    );
    for (const row of rows) {
      await lockCustodyKey(tx, row.customer_id, row.warehouse_id, row.item_id);
      // لا نعكس لقطة استُهلكت أمانتها لاحقاً، حتى لا نصنع رصيداً عينياً سالباً.
      const current = await custodyBalance(tx, row.customer_id, row.warehouse_id, row.item_id);
      if (current.bags < Number(row.bags_in) || current.kg < Number(row.kg_in)) {
        throw new BusinessRuleError(
          "Cannot reverse this custody opening balance because part of its quantity has already been milled or delivered",
        );
      }
      await insertCustodyLedger(tx, {
        customerId: row.customer_id,
        warehouseId: row.warehouse_id,
        itemId: row.item_id,
        entryType: "OPENING",
        docNumber: reversalNumber,
        bagsOut: Number(row.bags_in),
        kgOut: Number(row.kg_in),
        notes: `عكس ${doc.document_number}: ${reason}`,
        actorId: session.userId,
        sourceType: "milling_custody_opening_reversal",
        sourceId: reversalDocumentId,
      });
    }
    // عكس القيود المالية المترتبة في دفتر أستاذ العميل إن وجدت
    await tx.query(
      `DELETE FROM public.customer_ledger
        WHERE reference_type = 'milling_custody_opening' AND reference_id = $1::uuid`,
      [doc.id],
    );

    await setCustodyOpeningDocumentStatus(tx, {
      documentId: doc.id,
      status: "REVERSED",
      actorId: session.userId,
    });
    await auditLog(tx, {
      actorId: session.userId,
      action: "milling.custody_opening.reversed",
      entityType: "milling_custody_opening_documents",
      entityId: doc.id,
      payload: {
        reversal_document_id: reversalDocumentId,
        reason,
        stock_impact: "NONE — customer custody",
      },
    });
    return { reversalDocumentId };
  });
}
