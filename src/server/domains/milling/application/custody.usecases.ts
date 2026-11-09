/**
 * Use Cases: الطحن والعهدة — المرحلة 13.2 (جزء 2-ج، نطاق 012).
 *
 * نقل حرفي لدوال 012: custody_intake(_multi)، custody_milling(_multi)،
 * custody_delivery، custody_adjustment، custody_link_invoice،
 * milling_document_process، milling_document_delivery.
 * + إنشاء مستند خدمة الطحن (create_milling_service_document[_multi][_multi_priced])
 *   الذي يبني فاتورة أجور عبر محرك المبيعات (createSaleInner) بدل الدالة القديمة.
 *
 * الأمانات **بلا أثر مخزني أو مالي** — كل الكتابة في custody_ledger فقط، وهذا
 * ما تحميه رسائل الأصل: stock_impact = NONE.
 *
 * الاعتماديات الانتقالية: postSalesInvoiceRpc (حتى تُنقل كاملة في الإقفال)،
 * resolve_document_settlement_account، customer_balance_lock — كلها الجسور
 * المعروفة في DECISIONS-LOG.
 */
import type { PoolClient } from "pg";
import { AuthorizationError, BusinessRuleError } from "@/server/shared/errors/domain-error";
import type { ServerSession } from "@/server/shared/auth/session";
import { withTransaction } from "@/server/shared/db/transaction";
import { hasRole } from "@/server/domains/sales/infrastructure/sales.repository";
import { createSaleInner } from "@/server/domains/sales/application/sales.usecases";
import {
  activeGrainType,
  allowNegativeCustodyDelivery,
  auditLog,
  custodyBalance,
  documentGrainAvailable,
  documentHasOutput,
  documentHasRemaining,
  documentItemBalance,
  insertCustodyLedger,
  insertMillingDocument,
  lockCustodyKey,
  lockMillingDocument,
  millingEntriesForUpdate,
  nextCustodyDocNumber,
  nextMillingDocumentNumber,
  productTypeFacts,
  tagLedgerWithDocument,
  updateMillingDocumentStatus,
  type CustodyLine,
} from "../infrastructure/custody.repository";

/* ─────────────────────────────── helpers ─────────────────────────────── */

/** can_operate_milling: owner/manager/warehouse. */
export async function canOperateMilling(tx: PoolClient, userId: string): Promise<boolean> {
  for (const r of ["owner", "manager", "warehouse"]) {
    if (await hasRole(tx, userId, r)) return true;
  }
  return false;
}

async function assertMillingOperator(
  tx: PoolClient,
  session: ServerSession,
  message: string,
): Promise<void> {
  if (!session.userId) throw new AuthorizationError("Not authenticated");
  if (!(await canOperateMilling(tx, session.userId))) throw new AuthorizationError(message);
}

function positiveLine(line: CustodyLine): boolean {
  return line.bags > 0 || line.kg > 0;
}

function negativeLine(line: CustodyLine): boolean {
  return line.bags < 0 || line.kg < 0;
}

function sumByItem(lines: CustodyLine[]): Map<string, { bags: number; kg: number }> {
  const map = new Map<string, { bags: number; kg: number }>();
  for (const l of [...lines].sort((a, b) => a.item_id.localeCompare(b.item_id))) {
    const cur = map.get(l.item_id) ?? { bags: 0, kg: 0 };
    cur.bags += l.bags;
    cur.kg += l.kg;
    map.set(l.item_id, cur);
  }
  return map;
}

/* ─────────────────────────────── intake ──────────────────────────────── */

export interface CustodyIntakeInput {
  customerId: string;
  warehouseId: string;
  itemId: string;
  bags: number;
  kg: number;
  notes?: string | null;
}

export async function custodyIntakeInner(
  tx: PoolClient,
  session: ServerSession,
  input: CustodyIntakeInput,
): Promise<string> {
  await assertMillingOperator(tx, session, "You are not permitted to record custody intakes");
  if (!input.customerId || !input.warehouseId || !input.itemId) {
    throw new BusinessRuleError("Customer, warehouse and item are required");
  }
  const bags = input.bags ?? 0;
  const kg = input.kg ?? 0;
  if (bags <= 0 && kg <= 0) {
    throw new BusinessRuleError("Record at least one bag or a positive weight");
  }
  if (bags < 0 || kg < 0) throw new BusinessRuleError("Quantities cannot be negative");

  // صنف الاستلام حبوب خام فقط — من القاعدة لا من الواجهة.
  const facts = await productTypeFacts(tx, input.itemId);
  if (!facts || facts.item_class !== "RAW_MATERIAL" || !facts.is_active) {
    throw new BusinessRuleError("Intake item must be an active RAW_MATERIAL grain");
  }

  const docNumber = await nextCustodyDocNumber(tx, "CI");
  const id = await insertCustodyLedger(tx, {
    customerId: input.customerId,
    warehouseId: input.warehouseId,
    entryType: "INTAKE",
    itemId: input.itemId,
    docNumber,
    bagsIn: bags,
    kgIn: kg,
    notes: input.notes ?? null,
    actorId: session.userId,
  });

  await auditLog(tx, {
    actorId: session.userId,
    action: "custody.intake",
    entityType: "custody_ledger",
    entityId: id,
    payload: {
      doc_number: docNumber,
      customer_id: input.customerId,
      item_id: input.itemId,
      bags,
      kg,
      stock_impact: "NONE — customer custody",
    },
  });
  return id;
}

export function custodyIntake(
  session: ServerSession,
  input: CustodyIntakeInput,
): Promise<{ entryId: string }> {
  return withTransaction(async (tx) => ({
    entryId: await custodyIntakeInner(tx, session, input),
  }));
}

export interface CustodyIntakeMultiInput {
  customerId: string;
  warehouseId: string;
  lines: CustodyLine[];
  notes?: string | null;
}

export async function custodyIntakeMultiInner(
  tx: PoolClient,
  session: ServerSession,
  input: CustodyIntakeMultiInput,
): Promise<string> {
  await assertMillingOperator(tx, session, "You are not permitted to record custody intakes");
  if (!input.customerId || !input.warehouseId) {
    throw new BusinessRuleError("Customer and warehouse are required");
  }
  if (!Array.isArray(input.lines) || input.lines.length === 0) {
    throw new BusinessRuleError("At least one intake line is required");
  }

  for (const l of input.lines) {
    if (!l.item_id) throw new BusinessRuleError("Every intake line needs an item");
    if (!positiveLine(l)) {
      throw new BusinessRuleError("Every intake line needs bags or a positive weight");
    }
    if (negativeLine(l)) throw new BusinessRuleError("Quantities cannot be negative");
    const facts = await productTypeFacts(tx, l.item_id);
    if (
      !facts ||
      facts.item_class !== "RAW_MATERIAL" ||
      !facts.is_active ||
      !facts.is_custody_item
    ) {
      throw new BusinessRuleError(
        "Intake items must be active custody grain products (is_custody_item)",
      );
    }
  }

  const docNumber = await nextCustodyDocNumber(tx, "CI");
  for (const l of input.lines) {
    await insertCustodyLedger(tx, {
      customerId: input.customerId,
      warehouseId: input.warehouseId,
      entryType: "INTAKE",
      itemId: l.item_id,
      docNumber,
      bagsIn: l.bags,
      kgIn: l.kg,
      notes: input.notes ?? null,
      actorId: session.userId,
    });
  }

  await auditLog(tx, {
    actorId: session.userId,
    action: "custody.intake",
    entityType: "custody_ledger",
    entityId: input.customerId,
    payload: {
      doc_number: docNumber,
      customer_id: input.customerId,
      lines: input.lines,
      stock_impact: "NONE — customer custody",
    },
  });
  return docNumber;
}

export function custodyIntakeMulti(
  session: ServerSession,
  input: CustodyIntakeMultiInput,
): Promise<{ docNumber: string }> {
  return withTransaction(async (tx) => ({
    docNumber: await custodyIntakeMultiInner(tx, session, input),
  }));
}

/* ─────────────────────────────── milling ─────────────────────────────── */

export interface CustodyMillingInput {
  customerId: string;
  warehouseId: string;
  grainItemId: string;
  bagsOut: number;
  kgOut: number;
  outputs: CustodyLine[];
  notes?: string | null;
  grainTypeId?: string | null;
}

/** تنفيذ مشترك — يعادل النسختين القديمتين (بدون/مع نوع الحبة). */
export async function custodyMillingInner(
  tx: PoolClient,
  session: ServerSession,
  input: CustodyMillingInput,
): Promise<string> {
  await assertMillingOperator(tx, session, "You are not permitted to record custody milling");
  if (!input.customerId || !input.warehouseId || !input.grainItemId) {
    throw new BusinessRuleError("Customer, warehouse and grain item are required");
  }
  const bagsOut = input.bagsOut ?? 0;
  const kgOut = input.kgOut ?? 0;
  if (bagsOut <= 0 && kgOut <= 0) {
    throw new BusinessRuleError(
      "Milling must consume at least one bag or a positive weight of grain",
    );
  }
  if (!Array.isArray(input.outputs) || input.outputs.length === 0) {
    throw new BusinessRuleError("At least one output line is required");
  }

  // نوع الحبة المرجعي: يجب أن يكون نشطاً إن مُرِّر.
  let grainTypeName: string | null = null;
  let grainTypeLoss: number | null = null;
  if (input.grainTypeId) {
    const gt = await activeGrainType(tx, input.grainTypeId);
    if (!gt) throw new BusinessRuleError("Grain type is not active or does not exist");
    grainTypeName = gt.nameAr;
    grainTypeLoss = gt.lossPct;
  }

  const grainFacts = await productTypeFacts(tx, input.grainItemId);
  if (!grainFacts || grainFacts.item_class !== "RAW_MATERIAL" || !grainFacts.is_active) {
    throw new BusinessRuleError("Milling input must be an active RAW_MATERIAL grain");
  }

  const balance = await custodyBalance(tx, input.customerId, input.warehouseId, input.grainItemId);
  if (bagsOut > balance.bags) {
    throw new BusinessRuleError(
      `Grain bags balance (${balance.bags}) is less than the requested milling amount (${bagsOut})`,
    );
  }
  if (kgOut > balance.kg) {
    throw new BusinessRuleError(
      `Grain kg balance (${balance.kg}) is less than the requested milling amount (${kgOut})`,
    );
  }

  for (const o of input.outputs) {
    if (!o.item_id) throw new BusinessRuleError("Every output line needs an item");
    if (!positiveLine(o)) {
      throw new BusinessRuleError("Every output line needs bags or a positive weight");
    }
    if (negativeLine(o)) throw new BusinessRuleError("Output quantities cannot be negative");
    const facts = await productTypeFacts(tx, o.item_id);
    if (!facts || !["FINISHED_GOOD", "BY_PRODUCT"].includes(facts.item_class) || !facts.is_active) {
      throw new BusinessRuleError("Milling outputs must be FINISHED_GOOD or BY_PRODUCT items");
    }
  }

  const docNumber = await nextCustodyDocNumber(tx, "CM");

  // صادر الحبوب — يوثّق نوع الحبة المرجعي في الملاحظات إن مُرِّر.
  const grainNotes =
    grainTypeName === null
      ? (input.notes ?? null)
      : `${input.notes ?? ""}${(input.notes ?? "") === "" ? "" : " — "}[نوع الحبة: ${grainTypeName}]`;

  await insertCustodyLedger(tx, {
    customerId: input.customerId,
    warehouseId: input.warehouseId,
    entryType: "MILLING",
    itemId: input.grainItemId,
    docNumber,
    bagsOut,
    kgOut,
    notes: grainNotes,
    actorId: session.userId,
  });

  let totalOutBags = 0;
  let totalOutKg = 0;
  for (const o of input.outputs) {
    await insertCustodyLedger(tx, {
      customerId: input.customerId,
      warehouseId: input.warehouseId,
      entryType: "MILLING",
      itemId: o.item_id,
      docNumber,
      bagsIn: o.bags,
      kgIn: o.kg,
      notes: input.notes ?? null,
      actorId: session.userId,
    });
    totalOutBags += o.bags;
    totalOutKg += o.kg;
  }

  await auditLog(tx, {
    actorId: session.userId,
    action: "custody.milling",
    entityType: "custody_ledger",
    entityId: input.customerId,
    payload: {
      doc_number: docNumber,
      grain_item_id: input.grainItemId,
      grain_type_id: input.grainTypeId ?? null,
      grain_type_name: grainTypeName,
      grain_type_default_loss_pct: grainTypeLoss,
      grain_bags: bagsOut,
      grain_kg: kgOut,
      outputs: input.outputs,
      output_bags: totalOutBags,
      output_kg: totalOutKg,
      stock_impact: "NONE — customer custody",
    },
  });

  return docNumber;
}

export function custodyMilling(
  session: ServerSession,
  input: CustodyMillingInput,
): Promise<{ docNumber: string }> {
  return withTransaction(async (tx) => ({
    docNumber: await custodyMillingInner(tx, session, input),
  }));
}

export interface CustodyMillingMultiInput {
  customerId: string;
  warehouseId: string;
  grains: CustodyLine[];
  outputs: CustodyLine[];
  notes?: string | null;
}

export async function custodyMillingMultiInner(
  tx: PoolClient,
  session: ServerSession,
  input: CustodyMillingMultiInput,
): Promise<string> {
  await assertMillingOperator(tx, session, "You are not permitted to record custody milling");
  if (!input.customerId || !input.warehouseId) {
    throw new BusinessRuleError("Customer and warehouse are required");
  }
  if (!Array.isArray(input.grains) || input.grains.length === 0) {
    throw new BusinessRuleError("At least one grain line is required");
  }
  if (!Array.isArray(input.outputs) || input.outputs.length === 0) {
    throw new BusinessRuleError("At least one output line is required");
  }

  for (const g of input.grains) {
    if (!g.item_id) throw new BusinessRuleError("Every grain line needs an item");
    if (!positiveLine(g)) {
      throw new BusinessRuleError("Every grain line needs bags or a positive weight");
    }
    if (negativeLine(g)) throw new BusinessRuleError("Quantities cannot be negative");
    const facts = await productTypeFacts(tx, g.item_id);
    if (
      !facts ||
      facts.item_class !== "RAW_MATERIAL" ||
      !facts.is_active ||
      !facts.is_custody_item
    ) {
      throw new BusinessRuleError(
        "Milling input must be active custody grain products (is_custody_item)",
      );
    }
    const bal = await millingEntriesForUpdate(tx, input.customerId, input.warehouseId, g.item_id);
    if (g.bags > bal.bags) {
      throw new BusinessRuleError(
        `Grain bags balance (${bal.bags}) is less than the requested milling amount (${g.bags})`,
      );
    }
    if (g.kg > bal.kg) {
      throw new BusinessRuleError(
        `Grain kg balance (${bal.kg}) is less than the requested milling amount (${g.kg})`,
      );
    }
  }

  for (const o of input.outputs) {
    if (!o.item_id) throw new BusinessRuleError("Every output line needs an item");
    if (!positiveLine(o)) {
      throw new BusinessRuleError("Every output line needs bags or a positive weight");
    }
    if (negativeLine(o)) throw new BusinessRuleError("Output quantities cannot be negative");
    const facts = await productTypeFacts(tx, o.item_id);
    if (
      !facts ||
      !["FINISHED_GOOD", "BY_PRODUCT"].includes(facts.item_class) ||
      !facts.is_active ||
      !facts.is_custody_item
    ) {
      throw new BusinessRuleError(
        "Milling outputs must be active custody output products (is_custody_item)",
      );
    }
  }

  const docNumber = await nextCustodyDocNumber(tx, "CM");
  for (const g of input.grains) {
    await insertCustodyLedger(tx, {
      customerId: input.customerId,
      warehouseId: input.warehouseId,
      entryType: "MILLING",
      itemId: g.item_id,
      docNumber,
      bagsOut: g.bags,
      kgOut: g.kg,
      notes: input.notes ?? null,
      actorId: session.userId,
    });
  }

  let totalOutBags = 0;
  let totalOutKg = 0;
  for (const o of input.outputs) {
    await insertCustodyLedger(tx, {
      customerId: input.customerId,
      warehouseId: input.warehouseId,
      entryType: "MILLING",
      itemId: o.item_id,
      docNumber,
      bagsIn: o.bags,
      kgIn: o.kg,
      notes: input.notes ?? null,
      actorId: session.userId,
    });
    totalOutBags += o.bags;
    totalOutKg += o.kg;
  }

  await auditLog(tx, {
    actorId: session.userId,
    action: "custody.milling",
    entityType: "custody_ledger",
    entityId: input.customerId,
    payload: {
      doc_number: docNumber,
      grains: input.grains,
      outputs: input.outputs,
      output_bags: totalOutBags,
      output_kg: totalOutKg,
      stock_impact: "NONE — customer custody",
    },
  });
  return docNumber;
}

export function custodyMillingMulti(
  session: ServerSession,
  input: CustodyMillingMultiInput,
): Promise<{ docNumber: string }> {
  return withTransaction(async (tx) => ({
    docNumber: await custodyMillingMultiInner(tx, session, input),
  }));
}

/* ─────────────────────────────── delivery ────────────────────────────── */

export interface CustodyDeliveryInput {
  customerId: string;
  warehouseId: string;
  lines: CustodyLine[];
  notes?: string | null;
}

export async function custodyDeliveryInner(
  tx: PoolClient,
  session: ServerSession,
  input: CustodyDeliveryInput,
): Promise<string> {
  await assertMillingOperator(tx, session, "You are not permitted to record custody deliveries");
  if (!input.customerId || !input.warehouseId) {
    throw new BusinessRuleError("Customer and warehouse are required");
  }
  if (!Array.isArray(input.lines) || input.lines.length === 0) {
    throw new BusinessRuleError("At least one delivery line is required");
  }

  const allowNegative = await allowNegativeCustodyDelivery(tx);

  if (
    input.lines.some(
      (l) => !l.item_id || (!positiveLine(l) && !(l.bags === 0 && l.kg === 0)) || negativeLine(l),
    )
  ) {
    throw new BusinessRuleError(
      "Every delivery line needs an item and positive non-negative quantities",
    );
  }

  for (const [itemId, qty] of sumByItem(input.lines)) {
    if (!itemId) throw new BusinessRuleError("Every delivery line needs an item");
    if (qty.bags <= 0 && qty.kg <= 0) {
      throw new BusinessRuleError("Every delivery line needs bags or a positive weight");
    }
    if (qty.bags < 0 || qty.kg < 0) {
      throw new BusinessRuleError("Delivery quantities cannot be negative");
    }

    // Serialize movements for this customer's item balance, including concurrent documents.
    await lockCustodyKey(tx, input.customerId, input.warehouseId, itemId);

    if (!allowNegative) {
      const bal = await custodyBalance(tx, input.customerId, input.warehouseId, itemId);
      if (qty.bags > bal.bags || qty.kg > bal.kg) {
        throw Object.assign(
          new Error(`Custody balance for item ${itemId} is less than the requested delivery`),
          { code: "23514" },
        );
      }
    }
  }

  const docNumber = await nextCustodyDocNumber(tx, "CD");
  for (const l of input.lines) {
    await insertCustodyLedger(tx, {
      customerId: input.customerId,
      warehouseId: input.warehouseId,
      entryType: "DELIVERY",
      itemId: l.item_id,
      docNumber,
      bagsOut: l.bags,
      kgOut: l.kg,
      notes: input.notes ?? null,
      actorId: session.userId,
    });
  }

  await auditLog(tx, {
    actorId: session.userId,
    action: "custody.delivery",
    entityType: "custody_ledger",
    entityId: input.customerId,
    payload: {
      doc_number: docNumber,
      lines: input.lines,
      negative_custody_allowed: allowNegative,
      stock_impact: "NONE — customer custody",
    },
  });
  return docNumber;
}

export function custodyDelivery(
  session: ServerSession,
  input: CustodyDeliveryInput,
): Promise<{ docNumber: string }> {
  return withTransaction(async (tx) => ({
    docNumber: await custodyDeliveryInner(tx, session, input),
  }));
}

/* ────────────────────────────── adjustment ───────────────────────────── */

export interface CustodyAdjustmentInput {
  customerId: string;
  warehouseId: string;
  itemId: string;
  bagsDelta: number;
  kgDelta: number;
  reason: string;
}

export async function custodyAdjustmentInner(
  tx: PoolClient,
  session: ServerSession,
  input: CustodyAdjustmentInput,
): Promise<string> {
  await assertMillingOperator(tx, session, "You are not permitted to record custody adjustments");
  if (!input.reason?.trim()) {
    throw new BusinessRuleError("A reason is required for a custody adjustment");
  }
  const bagsDelta = input.bagsDelta ?? 0;
  const kgDelta = input.kgDelta ?? 0;
  if (bagsDelta === 0 && kgDelta === 0) {
    throw new BusinessRuleError("An adjustment needs a non-zero bags or kg change");
  }

  const bal = await custodyBalance(tx, input.customerId, input.warehouseId, input.itemId);
  if (bagsDelta < 0 && Math.abs(bagsDelta) > bal.bags) {
    throw new BusinessRuleError(`Bags balance (${bal.bags}) cannot go below zero`);
  }
  if (kgDelta < 0 && Math.abs(kgDelta) > bal.kg) {
    throw new BusinessRuleError(`Kg balance (${bal.kg}) cannot go below zero`);
  }

  const docNumber = await nextCustodyDocNumber(tx, "CA");
  const id = await insertCustodyLedger(tx, {
    customerId: input.customerId,
    warehouseId: input.warehouseId,
    entryType: "ADJUSTMENT",
    itemId: input.itemId,
    docNumber,
    bagsIn: bagsDelta > 0 ? bagsDelta : 0,
    bagsOut: bagsDelta < 0 ? Math.abs(bagsDelta) : 0,
    kgIn: kgDelta > 0 ? kgDelta : 0,
    kgOut: kgDelta < 0 ? Math.abs(kgDelta) : 0,
    notes: `سبب التعديل: ${input.reason.trim()}`,
    actorId: session.userId,
  });

  await auditLog(tx, {
    actorId: session.userId,
    action: "custody.adjustment",
    entityType: "custody_ledger",
    entityId: id,
    payload: {
      doc_number: docNumber,
      bags_delta: bagsDelta,
      kg_delta: kgDelta,
      reason: input.reason.trim(),
      stock_impact: "NONE — customer custody",
    },
  });
  return id;
}

export function custodyAdjustment(
  session: ServerSession,
  input: CustodyAdjustmentInput,
): Promise<{ entryId: string }> {
  return withTransaction(async (tx) => ({
    entryId: await custodyAdjustmentInner(tx, session, input),
  }));
}

/* ───────────────────────────── link invoice ──────────────────────────── */

export async function custodyLinkInvoiceInner(
  tx: PoolClient,
  session: ServerSession,
  custodyEntryId: string,
  invoiceId: string,
): Promise<void> {
  await assertMillingOperator(tx, session, "You are not permitted to link custody invoices");
  if (!custodyEntryId || !invoiceId) {
    throw new BusinessRuleError("Custody entry and invoice are required");
  }
  const { rows: inv } = await tx.query<{ id: string }>(
    "SELECT id::text AS id FROM public.sales_invoices WHERE id = $1::uuid",
    [invoiceId],
  );
  if (!inv[0]) throw new BusinessRuleError("Invoice does not exist");

  const { rows: clash } = await tx.query<{ id: string }>(
    `SELECT id::text AS id FROM public.custody_ledger
      WHERE service_invoice_id = $1::uuid AND id <> $2::uuid LIMIT 1`,
    [invoiceId, custodyEntryId],
  );
  if (clash[0])
    throw new BusinessRuleError("This invoice is already linked to another custody entry");

  await tx.query(
    "UPDATE public.custody_ledger SET service_invoice_id = $2::uuid WHERE id = $1::uuid",
    [custodyEntryId, invoiceId],
  );

  await auditLog(tx, {
    actorId: session.userId,
    action: "custody.invoice_linked",
    entityType: "custody_ledger",
    entityId: custodyEntryId,
    payload: { invoice_id: invoiceId, stock_impact: "NONE" },
  });
}

export function custodyLinkInvoice(
  session: ServerSession,
  custodyEntryId: string,
  invoiceId: string,
): Promise<{ ok: true }> {
  return withTransaction(async (tx) => {
    await custodyLinkInvoiceInner(tx, session, custodyEntryId, invoiceId);
    return { ok: true as const };
  });
}

/* ─────────────────────── milling document: process ───────────────────── */

export interface MillingProcessInput {
  documentId: string;
  grainItemId: string;
  bagsOut: number;
  kgOut: number;
  outputs: CustodyLine[];
  notes?: string | null;
}

export async function millingDocumentProcessInner(
  tx: PoolClient,
  session: ServerSession,
  input: MillingProcessInput,
): Promise<string> {
  await assertMillingOperator(tx, session, "You are not permitted to process milling documents");

  const doc = await lockMillingDocument(tx, input.documentId);
  if (!doc) throw new BusinessRuleError("Milling service document does not exist");
  if (doc.status === "DELIVERED") {
    throw new BusinessRuleError("Delivered milling service documents cannot be processed");
  }

  const available = await documentGrainAvailable(
    tx,
    input.documentId,
    input.grainItemId,
    input.bagsOut ?? 0,
    input.kgOut ?? 0,
  );
  if (!available) {
    throw new BusinessRuleError(
      "The selected grain quantity is not available on this milling document",
    );
  }

  const docNumber = await custodyMillingInner(tx, session, {
    customerId: doc.customer_id,
    warehouseId: doc.warehouse_id,
    grainItemId: input.grainItemId,
    bagsOut: input.bagsOut,
    kgOut: input.kgOut,
    outputs: input.outputs,
    notes: input.notes ?? null,
  });

  await tagLedgerWithDocument(tx, {
    docNumber,
    entryType: "MILLING",
    documentId: input.documentId,
  });
  await updateMillingDocumentStatus(tx, {
    documentId: input.documentId,
    status: "PROCESSED",
    processed: true,
  });
  return docNumber;
}

export function millingDocumentProcess(
  session: ServerSession,
  input: MillingProcessInput,
): Promise<{ docNumber: string }> {
  return withTransaction(async (tx) => ({
    docNumber: await millingDocumentProcessInner(tx, session, input),
  }));
}

/* ─────────────────────── milling document: delivery ──────────────────── */

export interface MillingDeliveryInput {
  documentId: string;
  lines: CustodyLine[];
  notes?: string | null;
}

export async function millingDocumentDeliveryInner(
  tx: PoolClient,
  session: ServerSession,
  input: MillingDeliveryInput,
): Promise<string> {
  await assertMillingOperator(tx, session, "You are not permitted to deliver milling documents");

  const doc = await lockMillingDocument(tx, input.documentId);
  if (!doc) throw new BusinessRuleError("Milling service document does not exist");
  if (doc.status !== "PROCESSED") {
    throw new BusinessRuleError("Record milling outputs before delivery");
  }
  const allowNegative = await allowNegativeCustodyDelivery(tx);

  if (!Array.isArray(input.lines) || input.lines.length === 0) {
    throw new BusinessRuleError("At least one delivery line is required");
  }
  if (
    input.lines.some(
      (l) => !l.item_id || (!positiveLine(l) && !(l.bags === 0 && l.kg === 0)) || negativeLine(l),
    )
  ) {
    throw new BusinessRuleError(
      "Every delivery line needs an item and positive non-negative quantities",
    );
  }

  for (const [itemId, qty] of sumByItem(input.lines)) {
    if (!itemId || (qty.bags <= 0 && qty.kg <= 0) || qty.bags < 0 || qty.kg < 0) {
      throw new BusinessRuleError(
        "Every delivery line needs an item and positive non-negative quantities",
      );
    }
    if (!(await documentHasOutput(tx, input.documentId, itemId))) {
      throw Object.assign(
        new Error(`Delivery item ${itemId} is not an output of this milling document`),
        { code: "23514" },
      );
    }
    if (!allowNegative) {
      const bal = await documentItemBalance(tx, input.documentId, itemId);
      if (qty.bags > bal.bags || qty.kg > bal.kg) {
        throw Object.assign(
          new Error("Delivery quantity is not available on this milling document"),
          { code: "23514" },
        );
      }
    }
  }

  const docNumber = await custodyDeliveryInner(tx, session, {
    customerId: doc.customer_id,
    warehouseId: doc.warehouse_id,
    lines: input.lines,
    notes: input.notes ?? null,
  });

  await tagLedgerWithDocument(tx, {
    docNumber,
    entryType: "DELIVERY",
    documentId: input.documentId,
  });

  if (!(await documentHasRemaining(tx, input.documentId))) {
    await updateMillingDocumentStatus(tx, {
      documentId: input.documentId,
      status: "DELIVERED",
      delivered: true,
    });
  }
  return docNumber;
}

export function millingDocumentDelivery(
  session: ServerSession,
  input: MillingDeliveryInput,
): Promise<{ docNumber: string }> {
  return withTransaction(async (tx) => ({
    docNumber: await millingDocumentDeliveryInner(tx, session, input),
  }));
}

/* ─────────────── create milling service document (invoice + custody) ─────────────── */

export interface MillingServiceDocumentInput {
  customerId: string;
  warehouseId: string;
  grains: CustodyLine[];
  serviceItemId: string;
  /** الإجمالي قبل الخصم (p_service_gross في الصيغة الحية). */
  serviceTotal: number;
  discount?: number;
  paymentMethod: string;
  paid: number;
  paymentSplits?: Array<{
    method: string;
    amount: number;
    cashbox_id?: string | null;
    bank_account_id?: string | null;
    payment_method_id?: string | null;
    reference?: string | null;
  }> | null;
  notes?: string | null;
  billingBasis: "PER_BAG" | "PER_KG";
  feeQuantity: number;
}

export interface MillingServiceDocumentCreated {
  document_id: string;
  document_number: string;
  invoice_id: string;
  invoice_number: string;
  billing_basis: string;
  fee_per_unit: number;
  fee_quantity: number;
}

const MILLING_PAYMENT_METHODS = [
  "cash",
  "card",
  "bank_transfer",
  "credit",
  "mobile_money",
  "split",
];

/** round(x, 2) بنفس دلالات numeric في PostgreSQL (نصف للأعلى). */
function round2(x: number): number {
  return Math.round((x + Math.sign(x) * Number.EPSILON) * 100) / 100;
}

function round3(x: number): number {
  return Math.round((x + Math.sign(x) * Number.EPSILON) * 1000) / 1000;
}

/** to_char(FM999999990.###) — حذف الأصفار اللاحقة بعد الفاصلة. */
function fmtQty(x: number): string {
  const rounded = round3(x);
  return Number.isInteger(rounded)
    ? String(rounded)
    : String(rounded).replace(/0+$/, "").replace(/\.$/, "");
}

/** to_char(FM999999990.######) — حتى ٦ منازل بلا أصفار لاحقة. */
function fmtRate(x: number): string {
  const rounded = Math.round(x * 1e6) / 1e6;
  const s = rounded.toFixed(6).replace(/0+$/, "").replace(/\.$/, "");
  return s === "" ? "0" : s;
}

/**
 * إنشاء مستند خدمة الطحن — نقل create_milling_service_document_multi_priced
 * (الصيغة الحية) مع إعادة استخدام محرك المبيعات (createSaleInner) للفاتورة،
 * ثم تصحيح مقادير سطر الخدمة وإثراء المستند بنفس الحقول التي كانت تُكتب.
 */
export async function createMillingServiceDocumentInner(
  tx: PoolClient,
  session: ServerSession,
  input: MillingServiceDocumentInput,
): Promise<MillingServiceDocumentCreated> {
  const basis = (input.billingBasis ?? "").toUpperCase();
  const quantity = round3(input.feeQuantity ?? 0);
  const gross = round2(input.serviceTotal ?? 0);
  const discount = round2(input.discount ?? 0);

  if (basis !== "PER_BAG" && basis !== "PER_KG") {
    throw new BusinessRuleError("Billing basis must be PER_BAG or PER_KG");
  }
  if (quantity <= 0) {
    throw new BusinessRuleError("The billed bag or kilogram quantity must be positive");
  }
  if (gross <= 0 || discount < 0 || discount >= gross) {
    throw new BusinessRuleError("The net milling service fee must remain positive after discount");
  }
  if (!Array.isArray(input.grains) || input.grains.length === 0) {
    throw new BusinessRuleError("At least one grain line is required");
  }
  if (!MILLING_PAYMENT_METHODS.includes(input.paymentMethod)) {
    throw new BusinessRuleError("Unsupported payment method");
  }

  // الكمية المفوترة يجب أن تطابق كمية الاستلام حسب أساس التسعير.
  const expected = round3(
    input.grains.reduce(
      (s, g) => s + (basis === "PER_BAG" ? Number(g.bags ?? 0) : Number(g.kg ?? 0)),
      0,
    ),
  );
  if (expected <= 0 || quantity !== expected) {
    throw new BusinessRuleError(
      `Billed quantity (${fmtQty(quantity)}) does not match received quantity (${fmtQty(expected)}) for ${basis}`,
    );
  }

  // صنف الخدمة: SERVICE نشط قابل للبيع + وحدته تحدد أساس التسعير.
  const { rows: svcRows } = await tx.query<{
    id: string;
    cost_price: string | null;
    uom_id: string | null;
    short_name: string | null;
    uom_name: string | null;
    uom_name_ar: string | null;
  }>(
    `SELECT p.id::text AS id, p.cost_price::text AS cost_price,
            coalesce(p.base_uom_id, p.unit_id)::text AS uom_id,
            u.short_name, u.name AS uom_name, u.name_ar AS uom_name_ar
       FROM public.products p
       LEFT JOIN public.units u ON u.id = coalesce(p.base_uom_id, p.unit_id)
      WHERE p.id = $1::uuid AND p.item_class = 'SERVICE' AND p.is_active AND p.is_sellable`,
    [input.serviceItemId],
  );
  const svc = svcRows[0];
  if (!svc) {
    throw new BusinessRuleError("Milling service must be an active sellable service item");
  }

  const unitText =
    `${svc.short_name ?? ""} ${svc.uom_name_ar ?? ""} ${svc.uom_name ?? ""}`.toLowerCase();
  const unitBasis = /(bag|sack|كيس|جوال)/.test(unitText)
    ? "PER_BAG"
    : /(kg|كجم|كغ|كيلو|kilogram)/.test(unitText)
      ? "PER_KG"
      : null;
  if (unitBasis !== null && unitBasis !== basis) {
    throw new BusinessRuleError(
      `Billing basis ${basis} does not match service item base unit ${svc.uom_name_ar ?? svc.uom_name ?? svc.short_name ?? "unknown"}`,
    );
  }

  const net = round2(gross - discount);
  const rate = Math.round((gross / quantity) * 1e6) / 1e6;
  const description = `أجور الطحن — ${fmtQty(quantity)} ${basis === "PER_BAG" ? "كيس" : "كجم"} × ${fmtRate(rate)}`;

  // الفاتورة عبر محرك المبيعات: نفس التحقق (عميل نشط، مخزن، حد الائتمان،
  // تجزئة الدفع، القيد) — بلا تكرار للمنطق.
  const invoice = await createSaleInner(tx, session, {
    customerId: input.customerId,
    warehouseId: input.warehouseId,
    items: [
      {
        productId: input.serviceItemId,
        quantity,
        uomId: svc.uom_id,
        unitPrice: round2(gross / quantity),
      },
    ],
    discount: 0,
    paid: input.paid,
    paymentMethod: input.paymentMethod,
    paymentSplits: (input.paymentSplits ?? [])
      .filter((p) => Number(p.amount) > 0)
      .map((p) => ({
        method: p.method,
        amount: Number(p.amount),
        paymentMethodId: p.payment_method_id ?? null,
        reference: p.reference ?? null,
      })),
    note: input.notes ?? null,
  });
  const invoiceId = invoice;

  const { rows: invRows } = await tx.query<{ invoice_number: string }>(
    "SELECT invoice_number FROM public.sales_invoices WHERE id = $1::uuid",
    [invoiceId],
  );
  const invoiceNumber = invRows[0].invoice_number;

  const documentNumber = await nextMillingDocumentNumber(tx);
  const documentId = await insertMillingDocument(tx, {
    documentNumber,
    customerId: input.customerId,
    warehouseId: input.warehouseId,
    salesInvoiceId: invoiceId,
    createdBy: session.userId,
  });

  // تصحيح رأس الفاتورة وسطر الخدمة لمقادير التسعير الحقيقية.
  await tx.query(
    `UPDATE public.sales_invoices SET subtotal = $2::numeric, discount = $3::numeric, total = $4::numeric
      WHERE id = $1::uuid`,
    [invoiceId, gross, discount, net],
  );
  await tx.query(
    `UPDATE public.sales_invoice_items
        SET description = $3, quantity = $4::numeric, unit_price = $5::numeric,
            discount = $6::numeric, tax = 0, total = $7::numeric,
            line_type = 'SERVICE', stock_effect = 'NONE',
            uom_id = $8::uuid, entered_quantity = $4::numeric, entered_unit_price = $9::numeric,
            base_quantity = $4::numeric, base_unit_price = $9::numeric,
            uom_conversion_factor = 1, uom_quantity_increment = 0.001
      WHERE invoice_id = $1::uuid AND product_id = $2::uuid`,
    [
      invoiceId,
      input.serviceItemId,
      description,
      quantity,
      round2(gross / quantity),
      discount,
      net,
      svc.uom_id,
      rate,
    ],
  );

  const costPrice = Number(svc.cost_price ?? 0);
  await tx.query(
    `UPDATE public.milling_service_documents
        SET billing_basis = $2, fee_per_unit = $3::numeric, fee_quantity = $4::numeric,
            estimated_cost_basis = $5, estimated_cost_rate = $6::numeric,
            estimated_cost_quantity = $7::numeric, estimated_cost_amount = $8::numeric,
            estimated_cost_captured_at = CASE WHEN $6::numeric IS NULL THEN NULL ELSE now() END
      WHERE id = $1::uuid`,
    [
      documentId,
      basis,
      rate,
      quantity,
      costPrice > 0 ? (basis === "PER_BAG" ? "BAG" : "KG") : null,
      costPrice > 0 ? costPrice : null,
      costPrice > 0 ? quantity : null,
      costPrice > 0 ? round2(costPrice * quantity) : null,
    ],
  );

  for (const g of input.grains) {
    await insertCustodyLedger(tx, {
      customerId: input.customerId,
      warehouseId: input.warehouseId,
      entryType: "INTAKE",
      itemId: g.item_id,
      docNumber: documentNumber,
      bagsIn: g.bags,
      kgIn: g.kg,
      notes: input.notes ?? null,
      actorId: session.userId,
      millingDocumentId: documentId,
    });
  }

  await auditLog(tx, {
    actorId: session.userId,
    action: "milling.service_document.created",
    entityType: "milling_service_documents",
    entityId: documentId,
    payload: {
      document_number: documentNumber,
      invoice_id: invoiceId,
      invoice_number: invoiceNumber,
      grains: input.grains,
      service_total: net,
      paid: input.paid,
      outstanding: Math.max(0, round2(net - input.paid)),
      has_splits: (input.paymentSplits ?? []).length > 0,
      split_count: (input.paymentSplits ?? []).length,
      billing_basis: basis,
      fee_per_unit: rate,
      fee_quantity: quantity,
      stock_impact: "NONE — customer custody",
    },
  });

  return {
    document_id: documentId,
    document_number: documentNumber,
    invoice_id: invoiceId,
    invoice_number: invoiceNumber,
    billing_basis: basis,
    fee_per_unit: rate,
    fee_quantity: quantity,
  };
}

export function createMillingServiceDocument(
  session: ServerSession,
  input: MillingServiceDocumentInput,
): Promise<MillingServiceDocumentCreated> {
  return withTransaction((tx) => createMillingServiceDocumentInner(tx, session, input));
}

export { insertMillingDocument, nextMillingDocumentNumber, millingEntriesForUpdate };
export type { CustodyLine };
