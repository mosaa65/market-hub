/**
 * Use Cases: تكاليف المشتريات الإضافية (Landed Costs Use Cases).
 *
 * تشمل:
 *  1. حساب وتوقع التوزيع (previewLandedCostAllocation).
 *  2. إنشاء مستند التكلفة وحفظه كمسودة (createLandedCostVoucher).
 *  3. الترحيل المحاسبي الذري ورسملة المخزون وتحميل COGS وإثبات ذمم الموردين (postLandedCostVoucher).
 */

import type { PoolClient } from "pg";
import { AuthorizationError, BusinessRuleError } from "@/server/shared/errors/domain-error";
import type { ServerSession } from "@/server/shared/auth/session";
import { withTransaction } from "@/server/shared/db/transaction";
import { roundN } from "@/server/domains/stock/infrastructure/stock.repository";
import { applyLandedCostRevaluation } from "@/server/domains/stock";
import {
  createJournalEntry,
  insertSupplierLedgerEntry,
  recalculateSupplierBalance,
  isStaff,
  resolveDocumentSettlementAccount,
} from "@/server/domains/purchasing/infrastructure/purchasing.repository";
import type { JournalLine } from "@/server/domains/sales/infrastructure/sales.repository";
import {
  findCandidatePurchaseInvoices,
  getLandedCostTypes,
  getTargetInvoicesItems,
  insertLandedCostAllocations,
  insertLandedCostItems,
  insertLandedCostTargetInvoices,
  insertLandedCostVoucher,
  lockLandedCostVoucher,
  nextLandedCostVoucherNumber,
  updateLandedCostVoucherPosted,
  updateTargetInvoicesLandedStatus,
  type LandedCostItemInput,
} from "./landed-costs.repository";
import { computeLandedCostAllocations, type SplitEngineResult } from "./landed-costs.engine";

export interface CreateLandedCostInput {
  voucherDate?: string;
  warehouseId: string;
  splitMethod: "BY_VALUE" | "BY_QUANTITY" | "BY_WEIGHT" | "MANUAL";
  targetInvoiceIds: string[];
  costItems: LandedCostItemInput[];
  note?: string | null;
  postImmediately?: boolean;
}

/** 1. معاينة التوزيع قبل الحفظ والترحيل */
export async function previewLandedCostAllocation(
  session: ServerSession,
  input: {
    targetInvoiceIds: string[];
    splitMethod: "BY_VALUE" | "BY_QUANTITY" | "BY_WEIGHT" | "MANUAL";
    costItems: Array<{ amount: number }>;
  },
): Promise<SplitEngineResult> {
  return withTransaction(async (tx) => {
    if (!(await isStaff(tx, session.userId))) throw new AuthorizationError("Forbidden");
    if (!Array.isArray(input.targetInvoiceIds) || input.targetInvoiceIds.length === 0) {
      throw new BusinessRuleError("يجب اختيار فاتورة شراء واحدة على الأقل");
    }

    const items = await getTargetInvoicesItems(tx, input.targetInvoiceIds);
    if (items.length === 0) {
      throw new BusinessRuleError("الفواتير المختارة لا تحتوي على أصناف مخزنية قابلة للتحميل");
    }

    const totalNetCost = input.costItems.reduce((sum, item) => sum + Number(item.amount || 0), 0);
    return computeLandedCostAllocations(items, roundN(totalNetCost, 2), input.splitMethod);
  });
}

/** 2. إنشاء مستند تكاليف المشتريات وترحيله */
export async function createLandedCostVoucherInner(
  tx: PoolClient,
  session: ServerSession,
  input: CreateLandedCostInput,
): Promise<{ voucherId: string; voucherNumber: string }> {
  const userId = session.userId;
  if (!(await isStaff(tx, userId))) throw new AuthorizationError("Forbidden");

  if (!input.warehouseId) throw new BusinessRuleError("المستودع مطلوب");
  if (!Array.isArray(input.targetInvoiceIds) || input.targetInvoiceIds.length === 0) {
    throw new BusinessRuleError("يجب تحديد فواتير الشراء المستهدفة");
  }
  if (!Array.isArray(input.costItems) || input.costItems.length === 0) {
    throw new BusinessRuleError("يجب إدخال بند تكلفة إضافية واحد على الأقل");
  }

  // حساب المجاميع الصافية والضرائب لبنود التكلفة
  let totalCostAmount = 0;
  let totalTaxAmount = 0;

  for (const item of input.costItems) {
    if (!item.supplierId) throw new BusinessRuleError("مورد الخدمة مطلوب لكل بند تكلفة");
    if (!item.amount || item.amount <= 0)
      throw new BusinessRuleError("مبلغ التكلفة يجب أن يكون موجباً");
    const taxRate = item.taxRate ?? 0;
    const tax = roundN((item.amount * taxRate) / 100, 2);
    totalCostAmount = roundN(totalCostAmount + item.amount, 2);
    totalTaxAmount = roundN(totalTaxAmount + tax, 2);
  }

  const grandTotal = roundN(totalCostAmount + totalTaxAmount, 2);
  const voucherNumber = await nextLandedCostVoucherNumber(tx);
  const voucherDate = input.voucherDate || new Date().toISOString().slice(0, 10);

  const voucherId = await insertLandedCostVoucher(tx, {
    voucherNumber,
    voucherDate,
    warehouseId: input.warehouseId,
    splitMethod: input.splitMethod,
    totalCostAmount,
    totalTaxAmount,
    grandTotal,
    note: input.note,
    createdBy: userId,
  });

  await insertLandedCostTargetInvoices(tx, voucherId, input.targetInvoiceIds);
  await insertLandedCostItems(tx, voucherId, input.costItems);

  if (input.postImmediately) {
    await postLandedCostVoucherInner(tx, session, voucherId);
  }

  return { voucherId, voucherNumber };
}

/** 3. الترحيل المحاسبي الذري ورسملة التكاليف (Post Landed Cost) */
export async function postLandedCostVoucherInner(
  tx: PoolClient,
  session: ServerSession,
  voucherId: string,
): Promise<string> {
  const userId = session.userId;
  if (!(await isStaff(tx, userId))) throw new AuthorizationError("Forbidden");

  const voucher = await lockLandedCostVoucher(tx, voucherId);
  if (!voucher) throw new BusinessRuleError("مستند تكاليف الشراء غير موجود");
  if (voucher.status === "POSTED") {
    throw new BusinessRuleError("مستند تكاليف الشراء مرحّل بالفعل مسبقاً");
  }

  // 1. جلب الفواتير المستهدفة
  const { rows: targetInvoices } = await tx.query<{ purchase_invoice_id: string }>(
    `SELECT purchase_invoice_id FROM public.landed_cost_target_invoices WHERE voucher_id = $1::uuid`,
    [voucherId],
  );
  const invoiceIds = targetInvoices.map((r) => r.purchase_invoice_id);

  // 2. جلب سطور الأصناف واحتساب التوزيع
  const items = await getTargetInvoicesItems(tx, invoiceIds);
  if (items.length === 0) {
    throw new BusinessRuleError("لا توجد أصناف مخزنية قابلة للتحميل في الفواتير المستهدفة");
  }

  const splitResult = computeLandedCostAllocations(
    items,
    voucher.total_cost_amount,
    voucher.split_method,
  );

  // 3. حفظ تفاصيل التوزيع وتحديث فواتير الشراء
  await insertLandedCostAllocations(tx, voucherId, splitResult.lines);
  await updateTargetInvoicesLandedStatus(tx, invoiceIds);

  // 4. رسملة التكلفة على المخزون المتبقي في طبقات التكلفة (Revaluation)
  for (const line of splitResult.lines) {
    if (line.inventoryAbsorbed > 0) {
      await applyLandedCostRevaluation(tx, {
        productId: line.productId,
        warehouseId: line.warehouseId,
        addedValue: line.inventoryAbsorbed,
        sourceType: "landed_cost",
        sourceId: voucherId,
        note: `رسملة تكاليف مشتريات إضافية - مستند ${voucher.voucher_number}`,
        actorId: userId,
      });
    }
  }

  // 5. جلب بنود التكلفة الإضافية لإثبات ذمم الموردين والضرائب
  const { rows: costItems } = await tx.query<{
    id: string;
    supplier_id: string;
    amount: string;
    tax_amount: string;
    total_amount: string;
    description: string;
    payment_method: string;
    cashbox_id: string | null;
    bank_account_id: string | null;
  }>(
    `SELECT id, supplier_id, amount, tax_amount, total_amount, description,
            payment_method, cashbox_id, bank_account_id
       FROM public.landed_cost_items
      WHERE voucher_id = $1::uuid`,
    [voucherId],
  );

  const now = new Date();
  const journalLines: JournalLine[] = [];

  // 5.أ. جانب الدائن: التزامات موردي الخدمات أو خروج النقدية
  const affectedCreditSuppliers = new Set<string>();
  for (const ci of costItems) {
    const totalAmount = Number(ci.total_amount);
    const amountNet = Number(ci.amount);
    const taxAmount = Number(ci.tax_amount);

    if (ci.payment_method === "credit") {
      // إثبات في ذمة المورد
      journalLines.push({
        account_code: "2111",
        credit: totalAmount,
        memo: `استحقاق تكلفة مشتريات: ${ci.description}`,
        partner_type: "supplier",
        partner_id: ci.supplier_id,
      });

      // إثبات في دفتر الموردين الفرعي (supplier_ledger)
      await insertSupplierLedgerEntry(tx, {
        supplierId: ci.supplier_id,
        entryType: "INVOICE",
        debit: 0,
        credit: totalAmount,
        referenceType: "landed_cost",
        referenceId: voucherId,
        dueDate: null,
        occurredAt: now,
        createdBy: userId,
        sourceKey: `landed_cost:${voucherId}:${ci.id}`,
        note: `تكاليف مشتريات إضافية ${voucher.voucher_number} - ${ci.description}`,
      });
      affectedCreditSuppliers.add(ci.supplier_id);
    } else {
      // سداد فوري نقدي أو بنكي
      const payAcct = await resolveDocumentSettlementAccount(
        tx,
        ci.payment_method,
        ci.cashbox_id,
        ci.bank_account_id,
        ci.payment_method,
      );
      journalLines.push({
        account_code: payAcct ?? "1101",
        credit: totalAmount,
        memo: `سداد فوري لتكلفة مشتريات: ${ci.description}`,
      });
    }

    // ضريبة المدخلات على مصاريف الشحن والخدمات (مدين 1316)
    if (taxAmount > 0) {
      journalLines.push({
        account_code: "1316",
        debit: taxAmount,
        memo: `ضريبة مدخلات على تكاليف مشتريات: ${ci.description}`,
      });
    }
  }

  for (const supplierId of affectedCreditSuppliers) {
    await recalculateSupplierBalance(tx, supplierId, `مستند تكاليف ${voucher.voucher_number}`);
  }

  // 5.ب. جانب المدين: رسملة المخزون حسب الفئة وتحميل المباع على COGS
  // تجميع المبالغ المحملة على المخزون حسب فئة الصنف
  const inventoryByClass: Record<string, number> = {};
  for (const line of splitResult.lines) {
    if (line.inventoryAbsorbed > 0) {
      const cls = line.itemClass || "FINISHED_GOOD";
      inventoryByClass[cls] = roundN((inventoryByClass[cls] ?? 0) + line.inventoryAbsorbed, 2);
    }
  }

  for (const [cls, amount] of Object.entries(inventoryByClass)) {
    if (amount > 0) {
      const acctCode =
        cls === "RAW_MATERIAL"
          ? "1311"
          : cls === "BY_PRODUCT"
            ? "1314"
            : cls === "PACKAGING"
              ? "1315"
              : "1313";
      journalLines.push({
        account_code: acctCode,
        debit: amount,
        memo: `رسملة تكاليف مشتريات على مخزون ${cls}`,
      });
    }
  }

  // إذا تم بيع جزء من البضاعة قبل إضافة التكلفة: يذهب الفارق إلى تكلفة المبيعات (5111 COGS)
  if (splitResult.cogsAbsorbedTotal > 0) {
    journalLines.push({
      account_code: "5111",
      debit: splitResult.cogsAbsorbedTotal,
      memo: `تسوية تكلفة المبيعات لبضاعة مباعة قبل إضافة تكاليف الشراء (${voucher.voucher_number})`,
    });
  }

  // The allocation engine must conserve the net landed cost before posting.
  const allocatedCost = roundN(
    splitResult.lines.reduce((sum, line) => sum + line.allocatedCost, 0),
    2,
  );
  const absorbedCost = roundN(
    splitResult.inventoryAbsorbedTotal + splitResult.cogsAbsorbedTotal,
    2,
  );
  if (allocatedCost !== roundN(voucher.total_cost_amount, 2) || absorbedCost !== allocatedCost) {
    throw new BusinessRuleError(
      `عدم تطابق توزيع تكاليف المشتريات: الموزع (${allocatedCost}) والممتص (${absorbedCost}) وصافي التكلفة (${roundN(voucher.total_cost_amount, 2)})`,
    );
  }

  // موازنة القيد على مستوى الهللات، مع تسوية فرق التقريب فقط على حساب تكلفة صالح.
  const totalDebit = roundN(
    journalLines.reduce((s, l) => s + (l.debit ?? 0), 0),
    2,
  );
  const totalCredit = roundN(
    journalLines.reduce((s, l) => s + (l.credit ?? 0), 0),
    2,
  );

  if (totalDebit !== totalCredit) {
    const diff = roundN(totalDebit - totalCredit, 2);
    const adjustmentLine = [...journalLines]
      .reverse()
      .find(
        (line) =>
          (line.debit ?? 0) > 0 &&
          (line.account_code.startsWith("131") || line.account_code === "5111"),
      );
    if (Math.abs(diff) <= 0.01 && adjustmentLine) {
      const adjustedDebit = roundN((adjustmentLine.debit ?? 0) - diff, 2);
      if (adjustedDebit >= 0) adjustmentLine.debit = adjustedDebit;
      else {
        throw new BusinessRuleError("تعذر تسوية فرق التقريب دون جعل قيد التكلفة سالباً");
      }
    } else {
      throw new BusinessRuleError(
        `عدم توازن في قيد تكاليف المشتريات: المدين (${totalDebit}) لا يساوي الدائن (${totalCredit})`,
      );
    }
  }

  const finalDebit = roundN(
    journalLines.reduce((sum, line) => sum + (line.debit ?? 0), 0),
    2,
  );
  const finalCredit = roundN(
    journalLines.reduce((sum, line) => sum + (line.credit ?? 0), 0),
    2,
  );
  if (finalDebit !== finalCredit) {
    throw new BusinessRuleError(
      `فشل التحقق النهائي من توازن قيد تكاليف المشتريات: المدين (${finalDebit}) والدائن (${finalCredit})`,
    );
  }

  // إنشاء القيد المحاسبي الرسمي المتوازن
  const journalEntryId = await createJournalEntry(tx, {
    memo: `قيد تكاليف مشتريات إضافية ${voucher.voucher_number}`,
    entryDate: voucher.voucher_date,
    sourceType: "landed_cost",
    sourceId: voucherId,
    actorId: userId,
    lines: journalLines as unknown as Array<Record<string, unknown>>,
  });

  // تحديث حالة المستند إلى مرحّل
  await updateLandedCostVoucherPosted(
    tx,
    voucherId,
    splitResult.inventoryAbsorbedTotal,
    splitResult.cogsAbsorbedTotal,
    journalEntryId!,
    userId,
  );

  return journalEntryId!;
}

export function createLandedCostVoucher(
  session: ServerSession,
  input: CreateLandedCostInput,
): Promise<{ voucherId: string; voucherNumber: string }> {
  return withTransaction((tx) => createLandedCostVoucherInner(tx, session, input));
}

export function postLandedCostVoucher(
  session: ServerSession,
  voucherId: string,
): Promise<{ journalEntryId: string }> {
  return withTransaction(async (tx) => {
    const journalEntryId = await postLandedCostVoucherInner(tx, session, voucherId);
    return { journalEntryId };
  });
}

export function getLandedCostVoucherCandidates(
  session: ServerSession,
  warehouseId?: string | null,
  supplierId?: string | null,
  includeInvoiceId?: string | null,
) {
  return withTransaction(async (tx) => {
    if (!(await isStaff(tx, session.userId))) throw new AuthorizationError("Forbidden");
    const [invoices, costTypes] = await Promise.all([
      findCandidatePurchaseInvoices(tx, warehouseId, supplierId, includeInvoiceId),
      getLandedCostTypes(tx),
    ]);
    return { invoices, costTypes };
  });
}
