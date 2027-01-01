import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { TransactionRunner } from "../../../core/database/transaction-runner";
import { ServerSession } from "../../../core/auth/session-context";
import {
  AuthorizationError,
  BusinessRuleError,
  NotFoundError,
} from "../../../core/errors/domain-error";
import {
  assertNotCreditTender,
  resolveWritablePaymentMethod,
} from "../../../core/database/payment-method-resolver";
import { CacheService } from "../../../core/cache/cache.service";
import { IdentityRepository } from "../../identity/infrastructure/identity.repository";
import { AccountingService } from "../../accounting/services/accounting.service";
import {
  TreasuryRepository,
  type CustomerPaymentRow,
  type SupplierPaymentRow,
} from "../infrastructure/treasury.repository";
import { TreasuryService } from "./treasury.service";
import type {
  EditCustomerPaymentDto,
  EditPostedTreasuryVoucherDto,
  EditSupplierPaymentDto,
  VoucherDocumentType,
} from "../dto/voucher-editing.dto";

function round2(num: number): number {
  return Math.round(num * 100) / 100;
}

function norm(v: unknown): string {
  if (v === null || v === undefined) return "";
  return String(v).trim();
}

function sameAmount(a: unknown, b: unknown): boolean {
  return Math.abs(Number(a ?? 0) - Number(b ?? 0)) < 0.005;
}

const PENDING_CHEQUE_STATUSES = ["UNDER_COLLECTION", "RECEIVED"];
const CUSTOMER_PAYMENT_SOURCES = ["customer_payment", "customer_advance_payment"];

export interface VoucherEditContext {
  documentType: VoucherDocumentType;
  documentId: string;
  documentNumber: string;
  revision: number;
  /** هل يملك المستخدم صلاحية التعديل أصلاً */
  canEdit: boolean;
  /** التعديل المالي (عكس وإعادة ترحيل) متاح؟ */
  canEditFinancial: boolean;
  /** أسباب منع التعديل المالي — التعديل الوصفي يبقى متاحاً */
  financialBlockers: string[];
  snapshot: Record<string, unknown>;
}

/**
 * تعديل سندات القبض والصرف بعد اعتمادها — بنفس نمط تعديل الفواتير:
 *  1. قفل السند والأطراف والفواتير المرتبطة داخل معاملة واحدة.
 *  2. فحص الصلاحية ورقم المراجعة والموانع والفترة المالية (القديمة والجديدة).
 *  3. عكس القيد الأصلي بقيد عكسي (بتاريخه الأصلي) — لا حذف لأي قيد.
 *  4. عكس التخصيصات على الفواتير وأثر السند على دفتر الطرف بحركة تسوية معاكسة.
 *  5. تحديث نفس السند مع الحفاظ على رقمه، ثم إعادة التخصيص والترحيل بقيد جديد.
 *  6. حفظ لقطة قبل/بعد وسبب التعديل في voucher_revisions وسجل التدقيق.
 */
@Injectable()
export class VoucherEditingService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly treasuryRepo: TreasuryRepository,
    private readonly treasuryService: TreasuryService,
    private readonly identityRepo: IdentityRepository,
    private readonly accountingService: AccountingService,
    private readonly cacheService: CacheService,
  ) {}

  /* ───────────────────────── الصلاحيات والمساعدات ───────────────────────── */

  /** نفس صلاحية تعديل الفواتير: المالك أو المدير أو المحاسب */
  private async hasEditRole(tx: PoolClient, userId: string): Promise<boolean> {
    for (const r of ["owner", "manager", "accountant"]) {
      if (await this.identityRepo.hasRole(tx, userId, r)) return true;
    }
    return false;
  }

  private async assertEditRole(tx: PoolClient, session: ServerSession): Promise<void> {
    if (!(await this.hasEditRole(tx, session.userId))) {
      throw new AuthorizationError("تعديل السندات مسموح فقط للمالك أو المدير أو المحاسب");
    }
  }

  private async assertReadRole(tx: PoolClient, session: ServerSession): Promise<void> {
    for (const r of ["owner", "manager", "accountant", "cashier"]) {
      if (await this.identityRepo.hasRole(tx, session.userId, r)) return;
    }
    throw new AuthorizationError("غير مصرح لك بعرض السندات");
  }

  private assertRevision(current: number, expected: number | null | undefined): void {
    if (expected != null && expected !== current) {
      throw new BusinessRuleError(
        "تم تعديل هذا السند من مستخدم آخر بعد فتحه. أعد تحميل السند ثم حاول مجدداً",
      );
    }
  }

  private async closedPeriodBlocker(tx: PoolClient, date: string): Promise<string | null> {
    const { rows } = await tx.query<{ status: string | null }>(
      `SELECT status::text FROM public.fiscal_periods
        WHERE $1::date BETWEEN start_date AND end_date LIMIT 1`,
      [date],
    );
    return rows[0]?.status === "CLOSED" ? `الفترة المالية لتاريخ السند (${date}) مقفلة` : null;
  }

  private async findActiveCustomerPaymentEntry(
    tx: PoolClient,
    paymentId: string,
  ): Promise<{ id: string; entryNumber: string; entryDate: string; sourceType: string } | null> {
    for (const sourceType of CUSTOMER_PAYMENT_SOURCES) {
      const e = await this.accountingService.findActiveEntryBySource(tx, sourceType, paymentId);
      if (e) return { ...e, sourceType };
    }
    return null;
  }

  private async audit(
    tx: PoolClient,
    actor: string,
    action: string,
    entityType: string,
    entityId: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    await tx.query(
      `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
       VALUES ($1::uuid, $2, $3, $4::uuid, $5::jsonb)`,
      [actor, action, entityType, entityId, JSON.stringify(payload)],
    );
  }

  private customerReceiptNumber(row: CustomerPaymentRow): string {
    if (row.receipt_number) return row.receipt_number;
    if (row.payment_reference) return row.payment_reference;
    const year = (row.payment_date || row.created_at || "").slice(0, 4);
    return `REC-${year}-${row.id.slice(0, 6).toUpperCase()}`;
  }

  /* ───────────────────────── سياق التعديل ───────────────────────── */

  async getEditContext(
    session: ServerSession,
    input: { documentType: VoucherDocumentType; documentId: string },
  ): Promise<VoucherEditContext> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertReadRole(tx, session);
      const canEdit = await this.hasEditRole(tx, session.userId);

      if (input.documentType === "customer_payment") {
        const row = await this.treasuryRepo.lockCustomerPayment(tx, input.documentId);
        if (!row) throw new NotFoundError("سند القبض", input.documentId);
        const blockers = await this.customerPaymentBlockers(tx, row);
        return {
          documentType: input.documentType,
          documentId: row.id,
          documentNumber: this.customerReceiptNumber(row),
          revision: Number(row.revision_count ?? 1),
          canEdit,
          canEditFinancial: canEdit && blockers.length === 0,
          financialBlockers: blockers,
          snapshot: await this.customerSnapshot(tx, row),
        };
      }

      if (input.documentType === "supplier_payment") {
        const row = await this.treasuryRepo.lockSupplierPayment(tx, input.documentId);
        if (!row) throw new NotFoundError("سند الصرف", input.documentId);
        const blockers = await this.supplierPaymentBlockers(tx, row);
        return {
          documentType: input.documentType,
          documentId: row.id,
          documentNumber: row.voucher_number || `PV-${row.id.slice(0, 6)}`,
          revision: Number(row.revision_count ?? 1),
          canEdit,
          canEditFinancial: canEdit && blockers.length === 0,
          financialBlockers: blockers,
          snapshot: await this.supplierSnapshot(tx, row),
        };
      }

      const v = await this.lockTreasuryVoucher(tx, input.documentId);
      const blockers = await this.treasuryVoucherBlockers(tx, v);
      return {
        documentType: input.documentType,
        documentId: v.id,
        documentNumber: v.voucher_number,
        revision: Number(v.revision_count ?? 1),
        canEdit: canEdit && v.status === "POSTED",
        canEditFinancial: canEdit && blockers.length === 0,
        financialBlockers: blockers,
        snapshot: this.treasurySnapshot(v),
      };
    });
  }

  async listRevisions(
    session: ServerSession,
    input: { documentType: VoucherDocumentType; documentId: string },
  ): Promise<unknown[]> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertReadRole(tx, session);
      return this.treasuryRepo.listVoucherRevisions(tx, input.documentType, input.documentId);
    });
  }

  /* ───────────────────────── سندات القبض ───────────────────────── */

  private async customerPaymentBlockers(
    tx: PoolClient,
    row: CustomerPaymentRow,
  ): Promise<string[]> {
    const blockers: string[] = [];
    if (row.transaction_type === "refund") {
      blockers.push("سند استرداد رصيد: لا يُعدَّل مالياً، استخدم سنداً معاكساً");
      return blockers;
    }
    const { rows: refundRows } = await tx.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM public.journal_entries
        WHERE source_type = 'customer_refund' AND source_id = $1::uuid`,
      [row.id],
    );
    if (Number(refundRows[0]?.cnt ?? 0) > 0) {
      blockers.push("سند استرداد رصيد: لا يُعدَّل مالياً، استخدم سنداً معاكساً");
      return blockers;
    }
    if (!row.allocation_tracking) {
      blockers.push("سند قديم بلا تتبع للتخصيصات: يمكن تعديل البيان والمرجع فقط");
    }
    const { rows: splitRows } = await tx.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM public.customer_payment_splits
        WHERE payment_id = $1::uuid`,
      [row.id],
    );
    if (Number(splitRows[0]?.cnt ?? 0) > 0) {
      blockers.push("سند قبض مجزأ على أكثر من وعاء مالي: لا يمكن تعديل الرأس منفرداً تجنباً لعدم تطابق السطور");
    }
    const entry = await this.findActiveCustomerPaymentEntry(tx, row.id);
    if (!entry) {
      blockers.push("لا يوجد قيد مرحّل مستقل لهذا السند (سند مجزأ أو معكوس)");
    }
    const allocations = await this.treasuryRepo.listCustomerPaymentAllocations(tx, row.id);
    const allocated = round2(allocations.reduce((s, a) => s + Number(a.amount), 0));
    if (allocated > round2(Number(row.amount)) + 0.005) {
      blockers.push("تخصيصات السند على الفواتير أكبر من مبلغه (بيانات غير متسقة)");
    }
    if (allocations.length > 0) {
      const { rows: badInv } = await tx.query<{ invoice_number: string; status: string }>(
        `SELECT invoice_number, status::text FROM public.sales_invoices
          WHERE id = ANY($1::uuid[])
            AND status IN ('draft'::public.invoice_status, 'cancelled'::public.invoice_status, 'returned'::public.invoice_status)`,
        [allocations.map((a) => a.invoice_id)],
      );
      for (const b of badInv) {
        blockers.push(
          b.status === "draft"
            ? `الفاتورة ${b.invoice_number} المسددة بهذا السند مسودة غير مؤكدة`
            : `الفاتورة ${b.invoice_number} المسددة بهذا السند ملغاة أو مرتجعة`,
        );
      }
    }
    const cheque = await this.treasuryRepo.findChequeByPayment(tx, row.id);
    if (cheque && !PENDING_CHEQUE_STATUSES.includes(cheque.status)) {
      blockers.push(`الشيك المرتبط (${cheque.cheque_number}) تم تحصيله أو ارتد أو أُرجع`);
    }
    const period = await this.closedPeriodBlocker(tx, row.payment_date);
    if (period) blockers.push(period);
    return blockers;
  }

  private async customerSnapshot(
    tx: PoolClient,
    row: CustomerPaymentRow,
  ): Promise<Record<string, unknown>> {
    const allocations = await this.treasuryRepo.listCustomerPaymentAllocations(tx, row.id);
    const cheque = await this.treasuryRepo.findChequeByPayment(tx, row.id);
    const { rows: c } = await tx.query<{ name: string }>(
      "SELECT name FROM public.customers WHERE id = $1::uuid",
      [row.customer_id],
    );
    return {
      receiptNumber: this.customerReceiptNumber(row),
      customerId: row.customer_id,
      customerName: c[0]?.name ?? null,
      invoiceId: row.invoice_id,
      amount: round2(Number(row.amount)),
      paymentDate: row.payment_date,
      method: row.payment_method,
      paymentMethodId: row.payment_method_id,
      cashboxId: row.cashbox_id,
      bankAccountId: row.bank_account_id,
      paymentReference: row.payment_reference,
      note: row.note,
      transactionType: row.transaction_type,
      allocations: allocations.map((a) => ({
        invoiceId: a.invoice_id,
        invoiceNumber: a.invoice_number,
        amount: round2(Number(a.amount)),
      })),
      cheque: cheque
        ? {
            chequeNumber: cheque.cheque_number,
            bankName: cheque.bank_name,
            dueDate: cheque.due_date,
            drawer: cheque.drawer_name,
            status: cheque.status,
          }
        : null,
    };
  }

  async editCustomerPayment(
    session: ServerSession,
    input: EditCustomerPaymentDto,
  ): Promise<{
    paymentId: string;
    receiptNumber: string;
    revision: number;
    editKind: "descriptive" | "financial";
    newJournalEntryId: string | null;
  }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertEditRole(tx, session);
      const editReason = input.editReason.trim();

      // قفل أولي لمعرفة الطرف ثم قفل أرصدة العملاء بترتيب ثابت ثم إعادة القراءة
      const initial = await this.treasuryRepo.lockCustomerPayment(tx, input.paymentId);
      if (!initial) throw new NotFoundError("سند القبض", input.paymentId);
      const customerIds = Array.from(
        new Set([initial.customer_id, input.customerId ?? initial.customer_id]),
      ).sort();
      for (const id of customerIds) await this.treasuryRepo.customerBalanceLock(tx, id);
      const row = (await this.treasuryRepo.lockCustomerPayment(tx, input.paymentId))!;

      const currentRevision = Number(row.revision_count ?? 1);
      this.assertRevision(currentRevision, input.expectedRevision);
      const nextRevision = currentRevision + 1;
      const receiptNumber = this.customerReceiptNumber(row);
      const oldCheque = await this.treasuryRepo.findChequeByPayment(tx, row.id);

      // القيم الجديدة (الحقل غير المرسل يبقى كما هو)
      const next = {
        customerId: input.customerId ?? row.customer_id,
        invoiceId: input.invoiceId !== undefined ? input.invoiceId : row.invoice_id,
        amount: round2(input.amount ?? Number(row.amount)),
        paymentDate: input.paymentDate ?? row.payment_date,
        method: input.method ?? row.payment_method,
        paymentMethodId:
          input.paymentMethodId !== undefined ? input.paymentMethodId : row.payment_method_id,
        cashboxId: input.cashboxId !== undefined ? input.cashboxId : row.cashbox_id,
        bankAccountId:
          input.bankAccountId !== undefined ? input.bankAccountId : row.bank_account_id,
        paymentReference:
          input.paymentReference !== undefined
            ? norm(input.paymentReference) || null
            : row.payment_reference,
        note: input.note !== undefined ? norm(input.note) || null : row.note,
        chequeNumber:
          input.chequeNumber !== undefined
            ? norm(input.chequeNumber) || null
            : (oldCheque?.cheque_number ?? null),
        chequeBank:
          input.chequeBank !== undefined ? input.chequeBank : (oldCheque?.bank_name ?? null),
        chequeDueDate:
          input.chequeDueDate !== undefined ? input.chequeDueDate : (oldCheque?.due_date ?? null),
        chequeDrawer:
          input.chequeDrawer !== undefined ? input.chequeDrawer : (oldCheque?.drawer_name ?? null),
      };
      const isCheque = next.method === "cheque" || next.paymentMethodId === "cheque";

      const financialChanged =
        next.customerId !== row.customer_id ||
        norm(next.invoiceId) !== norm(row.invoice_id) ||
        !sameAmount(next.amount, row.amount) ||
        next.paymentDate !== row.payment_date ||
        norm(next.method) !== norm(row.payment_method) ||
        norm(next.paymentMethodId) !== norm(row.payment_method_id) ||
        norm(next.cashboxId) !== norm(row.cashbox_id) ||
        norm(next.bankAccountId) !== norm(row.bank_account_id) ||
        (isCheque &&
          (norm(next.chequeNumber) !== norm(oldCheque?.cheque_number) ||
            norm(next.chequeBank) !== norm(oldCheque?.bank_name) ||
            norm(next.chequeDueDate) !== norm(oldCheque?.due_date) ||
            norm(next.chequeDrawer) !== norm(oldCheque?.drawer_name)));
      const descriptiveChanged =
        norm(next.note) !== norm(row.note) ||
        norm(next.paymentReference) !== norm(row.payment_reference);

      if (!financialChanged && !descriptiveChanged) {
        throw new BusinessRuleError("لا توجد أي تغييرات على السند");
      }

      const before = await this.customerSnapshot(tx, row);

      // ── تعديل وصفي فقط: لا يمس القيد ولا الأرصدة ──
      if (!financialChanged) {
        await tx.query(
          `UPDATE public.customer_payments
              SET note = $2, payment_reference = $3,
                  revision_count = $4, last_edited_at = now(),
                  last_edited_by = $5::uuid, last_edit_reason = $6
            WHERE id = $1::uuid`,
          [row.id, next.note, next.paymentReference, nextRevision, session.userId, editReason],
        );
        const after = { ...before, note: next.note, paymentReference: next.paymentReference };
        await this.treasuryRepo.insertVoucherRevision(tx, {
          documentType: "customer_payment",
          documentId: row.id,
          documentNumber: receiptNumber,
          revisionNumber: nextRevision,
          editKind: "descriptive",
          editReason,
          editedBy: session.userId,
          before,
          after,
          reversedJournalEntryId: null,
          newJournalEntryId: null,
        });
        await this.audit(
          tx,
          session.userId,
          "treasury.customer_payment.edited",
          "customer_payment",
          row.id,
          {
            receiptNumber,
            revision: nextRevision,
            editKind: "descriptive",
            editReason,
          },
        );
        return {
          paymentId: row.id,
          receiptNumber,
          revision: nextRevision,
          editKind: "descriptive" as const,
          newJournalEntryId: null,
        };
      }

      // ── تعديل مالي: عكس كامل ثم إعادة ترحيل ──
      const blockers = await this.customerPaymentBlockers(tx, row);
      if (blockers.length > 0) {
        throw new BusinessRuleError(`لا يمكن التعديل المالي لهذا السند: ${blockers.join("، ")}`, {
          blockers,
        });
      }
      await this.accountingService.assertPeriodOpen(tx, row.payment_date);
      await this.accountingService.assertPeriodOpen(tx, next.paymentDate);
      if (isCheque && !next.chequeNumber) {
        throw new BusinessRuleError("رقم الشيك مطلوب عند السداد بشيك");
      }
      if (next.customerId !== row.customer_id) {
        const { rows: cust } = await tx.query<{ id: string }>(
          "SELECT id::text FROM public.customers WHERE id = $1::uuid",
          [next.customerId],
        );
        if (!cust[0]) throw new NotFoundError("العميل", next.customerId);
      }

      const activeEntry = await this.findActiveCustomerPaymentEntry(tx, row.id);
      if (!activeEntry) {
        throw new BusinessRuleError("لا يوجد قيد مرحّل مستقل لهذا السند (سند مجزأ أو معكوس)");
      }
      await this.treasuryRepo.lockAllocatedInvoices(tx, "customer", row.id);

      // 1) عكس القيد الأصلي بتاريخه الأصلي
      const rev = await this.accountingService.reverseJournalEntryInner(tx, session, {
        entryId: activeEntry.id,
        reason: `تعديل سند قبض ${receiptNumber} (مراجعة ${nextRevision}): ${editReason}`,
        reversalDate: activeEntry.entryDate,
      });

      // 2) عكس التخصيصات على الفواتير
      await this.treasuryRepo.reverseCustomerPaymentAllocations(tx, row.id);

      // 3) عكس أثر السند على دفتر العميل الأصلي
      await this.treasuryRepo.reverseCustomerPaymentLedger(tx, {
        customerId: row.customer_id,
        paymentId: row.id,
        revision: nextRevision,
        note: `عكس سند قبض ${receiptNumber} للتعديل (مراجعة ${nextRevision}): ${editReason}`,
        occurredAt: row.payment_date,
      });

      // 4) الشيك المعلّق القديم يُستبدل (لم يُرحَّل له قيد تحصيل بعد)
      if (oldCheque) {
        await tx.query("DELETE FROM public.cheques_register WHERE id = $1::uuid", [oldCheque.id]);
      }

      // 5) تحديث نفس السند مع الحفاظ على رقمه
      const writableMethod = await resolveWritablePaymentMethod(
        tx,
        next.paymentMethodId ?? next.method,
        "customer_collection",
      );
      assertNotCreditTender(writableMethod, "سند القبض");
      await tx.query(
        `UPDATE public.customer_payments
            SET customer_id = $2::uuid,
                invoice_id = $3::uuid,
                amount = $4::numeric,
                payment_date = $5::date,
                payment_method = $6,
                payment_method_id = $7,
                cashbox_id = $8::uuid,
                bank_account_id = $9::uuid,
                payment_reference = $10,
                note = $11,
                transaction_type = CASE
                  WHEN transaction_type = 'refund' THEN transaction_type
                  WHEN $3::uuid IS NULL THEN 'advance' ELSE 'receipt' END,
                allocation_tracking = true,
                receipt_number = coalesce(receipt_number, $12),
                revision_count = $13,
                last_edited_at = now(),
                last_edited_by = $14::uuid,
                last_edit_reason = $15
          WHERE id = $1::uuid`,
        [
          row.id,
          next.customerId,
          next.invoiceId,
          String(next.amount),
          next.paymentDate,
          writableMethod,
          next.paymentMethodId,
          next.cashboxId,
          next.bankAccountId,
          next.paymentReference,
          next.note,
          receiptNumber,
          nextRevision,
          session.userId,
          editReason,
        ],
      );

      if (isCheque) {
        await this.treasuryRepo.insertChequeRegister(tx, {
          customerId: next.customerId,
          paymentId: row.id,
          chequeNumber: next.chequeNumber!,
          bankName: next.chequeBank ?? null,
          dueDate: next.chequeDueDate ?? next.paymentDate,
          drawer: next.chequeDrawer ?? null,
          amount: next.amount,
          createdBy: session.userId,
        });
      }

      // 6) إعادة التخصيص بنفس منطق الإنشاء
      const { allocations, surplus } = await this.treasuryService.allocateCustomerPayment(
        tx,
        session,
        {
          customerId: next.customerId,
          paymentId: row.id,
          amount: next.amount,
          invoiceId: next.invoiceId ?? null,
          strictInvoice: !!next.invoiceId,
        },
      );

      // 7) حركة دفتر العميل الجديدة
      const allocationDesc =
        allocations.length > 0
          ? ` (سداد: ${allocations.map((a) => `#${a.invoiceNumber}`).join(", ")})`
          : "";
      const surplusDesc = surplus > 0 ? ` [فائض دائن: ${surplus}]` : "";
      await this.treasuryRepo.insertCustomerLedgerPayment(tx, {
        customerId: next.customerId,
        amount: next.amount,
        referenceId: row.id,
        notes: [
          next.note,
          `سند قبض رقم: ${receiptNumber} (معدّل - مراجعة ${nextRevision})${allocationDesc}${surplusDesc}`,
        ]
          .filter(Boolean)
          .join(" — "),
        paymentMethodId: next.paymentMethodId,
        createdAt: next.paymentDate,
      });

      for (const id of customerIds) await this.treasuryRepo.recalculateCustomerBalance(tx, id);
      this.cacheService.delete("catalog:customers");

      // 8) إعادة الترحيل بقيد جديد بنفس نوع المصدر
      const debitAccount = await this.treasuryService.resolveVesselAccount(tx, {
        cashboxId: next.cashboxId,
        bankAccountId: next.bankAccountId,
        paymentMethodId: isCheque ? null : next.paymentMethodId,
        method: isCheque ? "cheque" : next.method,
      });
      const { entryId: newEntryId } = await this.accountingService.createJournalEntryInner(
        tx,
        session,
        {
          memo: `سند قبض ${receiptNumber} من عميل (معدّل - مراجعة ${nextRevision})`,
          entryDate: next.paymentDate,
          sourceType: activeEntry.sourceType,
          sourceId: row.id,
          isSystem: true,
          lines: [
            { account_code: debitAccount, debit: next.amount, memo: `قبض سند ${receiptNumber}` },
            {
              account_code: "1211",
              credit: next.amount,
              partner_type: "customer",
              partner_id: next.customerId,
              memo: `سداد عميل سند ${receiptNumber}`,
            },
          ],
        },
      );

      const updated = (await this.treasuryRepo.lockCustomerPayment(tx, row.id))!;
      const after = await this.customerSnapshot(tx, updated);
      await this.treasuryRepo.insertVoucherRevision(tx, {
        documentType: "customer_payment",
        documentId: row.id,
        documentNumber: receiptNumber,
        revisionNumber: nextRevision,
        editKind: "financial",
        editReason,
        editedBy: session.userId,
        before,
        after,
        reversedJournalEntryId: rev.reversalId,
        newJournalEntryId: newEntryId,
      });
      await this.audit(
        tx,
        session.userId,
        "treasury.customer_payment.edited",
        "customer_payment",
        row.id,
        {
          receiptNumber,
          revision: nextRevision,
          editKind: "financial",
          editReason,
          reversedJournalEntryId: rev.reversalId,
          newJournalEntryId: newEntryId,
        },
      );

      return {
        paymentId: row.id,
        receiptNumber,
        revision: nextRevision,
        editKind: "financial" as const,
        newJournalEntryId: newEntryId,
      };
    });
  }

  /* ───────────────────────── سندات الصرف ───────────────────────── */

  private async supplierPaymentBlockers(
    tx: PoolClient,
    row: SupplierPaymentRow,
  ): Promise<string[]> {
    const blockers: string[] = [];
    if (!row.allocation_tracking) {
      blockers.push("سند قديم بلا تتبع للتخصيصات: يمكن تعديل البيان فقط");
    }
    const entry = await this.accountingService.findActiveEntryBySource(
      tx,
      "supplier_payment",
      row.id,
    );
    if (!entry) blockers.push("لا يوجد قيد مرحّل نشط لهذا السند");
    const allocations = await this.treasuryRepo.listSupplierPaymentAllocations(tx, row.id);
    const allocated = round2(allocations.reduce((s, a) => s + Number(a.amount), 0));
    if (allocated > round2(Number(row.amount)) + 0.005) {
      blockers.push("تخصيصات السند على الفواتير أكبر من مبلغه (بيانات غير متسقة)");
    }
    if (allocations.length > 0) {
      const { rows: badInv } = await tx.query<{ invoice_number: string; status: string }>(
        `SELECT invoice_number, status::text FROM public.purchase_invoices
          WHERE id = ANY($1::uuid[])
            AND status IN ('draft'::public.invoice_status, 'cancelled'::public.invoice_status, 'returned'::public.invoice_status)`,
        [allocations.map((a) => a.invoice_id)],
      );
      for (const b of badInv) {
        blockers.push(
          b.status === "draft"
            ? `فاتورة المشتريات ${b.invoice_number} المسددة بهذا السند مسودة غير مؤكدة`
            : `فاتورة المشتريات ${b.invoice_number} المسددة بهذا السند ملغاة أو مرتجعة`,
        );
      }
    }
    const period = await this.closedPeriodBlocker(tx, row.payment_date);
    if (period) blockers.push(period);
    return blockers;
  }

  private async supplierSnapshot(
    tx: PoolClient,
    row: SupplierPaymentRow,
  ): Promise<Record<string, unknown>> {
    const allocations = await this.treasuryRepo.listSupplierPaymentAllocations(tx, row.id);
    const { rows: s } = await tx.query<{ name: string }>(
      "SELECT name FROM public.suppliers WHERE id = $1::uuid",
      [row.supplier_id],
    );
    return {
      voucherNumber: row.voucher_number,
      supplierId: row.supplier_id,
      supplierName: s[0]?.name ?? null,
      amount: round2(Number(row.amount)),
      paymentDate: row.payment_date,
      paymentMethod: row.payment_method,
      cashboxId: row.cashbox_id,
      bankAccountId: row.bank_account_id,
      notes: row.notes,
      allocations: allocations.map((a) => ({
        invoiceId: a.invoice_id,
        invoiceNumber: a.invoice_number,
        amount: round2(Number(a.amount)),
      })),
    };
  }

  async editSupplierPayment(
    session: ServerSession,
    input: EditSupplierPaymentDto,
  ): Promise<{
    paymentId: string;
    voucherNumber: string;
    revision: number;
    editKind: "descriptive" | "financial";
    newJournalEntryId: string | null;
  }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertEditRole(tx, session);
      const editReason = input.editReason.trim();

      const row = await this.treasuryRepo.lockSupplierPayment(tx, input.paymentId);
      if (!row) throw new NotFoundError("سند الصرف", input.paymentId);
      const supplierIds = Array.from(
        new Set([row.supplier_id, input.supplierId ?? row.supplier_id]),
      ).sort();
      for (const id of supplierIds) {
        const sup = await this.treasuryRepo.getSupplierForPayment(tx, id);
        if (!sup) throw new NotFoundError("المورد", id);
        if (
          id !== row.supplier_id &&
          (sup.is_system ||
            sup.system_key === "CASH_SUPPLIER" ||
            sup.name === "مورد نقدي" ||
            sup.name.toLowerCase() === "cash supplier")
        ) {
          throw new BusinessRuleError("لا يمكن تحويل سند الصرف إلى المورد النقدي");
        }
      }

      const currentRevision = Number(row.revision_count ?? 1);
      this.assertRevision(currentRevision, input.expectedRevision);
      const nextRevision = currentRevision + 1;
      const voucherNumber = row.voucher_number || `PV-${row.id.slice(0, 6)}`;

      const next = {
        supplierId: input.supplierId ?? row.supplier_id,
        invoiceId: input.invoiceId ?? null,
        amount: round2(input.amount ?? Number(row.amount)),
        paymentDate: input.paymentDate ?? row.payment_date,
        paymentMethod: input.paymentMethod ?? row.payment_method,
        cashboxId: input.cashboxId !== undefined ? input.cashboxId : row.cashbox_id,
        bankAccountId:
          input.bankAccountId !== undefined ? input.bankAccountId : row.bank_account_id,
        notes: input.notes !== undefined ? norm(input.notes) || null : row.notes,
      };

      const financialChanged =
        next.supplierId !== row.supplier_id ||
        !!input.invoiceId ||
        !sameAmount(next.amount, row.amount) ||
        next.paymentDate !== row.payment_date ||
        norm(next.paymentMethod) !== norm(row.payment_method) ||
        norm(next.cashboxId) !== norm(row.cashbox_id) ||
        norm(next.bankAccountId) !== norm(row.bank_account_id);
      const descriptiveChanged = norm(next.notes) !== norm(row.notes);
      if (!financialChanged && !descriptiveChanged) {
        throw new BusinessRuleError("لا توجد أي تغييرات على السند");
      }

      const before = await this.supplierSnapshot(tx, row);

      if (!financialChanged) {
        await tx.query(
          `UPDATE public.supplier_payments
              SET notes = $2, revision_count = $3, last_edited_at = now(),
                  last_edited_by = $4::uuid, last_edit_reason = $5
            WHERE id = $1::uuid`,
          [row.id, next.notes, nextRevision, session.userId, editReason],
        );
        await this.treasuryRepo.insertVoucherRevision(tx, {
          documentType: "supplier_payment",
          documentId: row.id,
          documentNumber: voucherNumber,
          revisionNumber: nextRevision,
          editKind: "descriptive",
          editReason,
          editedBy: session.userId,
          before,
          after: { ...before, notes: next.notes },
          reversedJournalEntryId: null,
          newJournalEntryId: null,
        });
        await this.audit(
          tx,
          session.userId,
          "treasury.supplier_payment.edited",
          "supplier_payment",
          row.id,
          {
            voucherNumber,
            revision: nextRevision,
            editKind: "descriptive",
            editReason,
          },
        );
        return {
          paymentId: row.id,
          voucherNumber,
          revision: nextRevision,
          editKind: "descriptive" as const,
          newJournalEntryId: null,
        };
      }

      const blockers = await this.supplierPaymentBlockers(tx, row);
      if (blockers.length > 0) {
        throw new BusinessRuleError(`لا يمكن التعديل المالي لهذا السند: ${blockers.join("، ")}`, {
          blockers,
        });
      }
      await this.accountingService.assertPeriodOpen(tx, row.payment_date);
      await this.accountingService.assertPeriodOpen(tx, next.paymentDate);

      const activeEntry = await this.accountingService.findActiveEntryBySource(
        tx,
        "supplier_payment",
        row.id,
      );
      if (!activeEntry) {
        throw new BusinessRuleError("لا يوجد قيد مرحّل نشط لهذا السند");
      }
      await this.treasuryRepo.lockAllocatedInvoices(tx, "supplier", row.id);

      const rev = await this.accountingService.reverseJournalEntryInner(tx, session, {
        entryId: activeEntry.id,
        reason: `تعديل سند صرف ${voucherNumber} (مراجعة ${nextRevision}): ${editReason}`,
        reversalDate: activeEntry.entryDate,
      });
      await this.treasuryRepo.reverseSupplierPaymentAllocations(tx, row.id);
      await this.treasuryRepo.reverseSupplierPaymentLedger(tx, {
        supplierId: row.supplier_id,
        paymentId: row.id,
        revision: nextRevision,
        note: `عكس سند صرف ${voucherNumber} للتعديل (مراجعة ${nextRevision}): ${editReason}`,
        occurredAt: row.payment_date,
        createdBy: session.userId,
      });

      const writableMethod = await resolveWritablePaymentMethod(
        tx,
        next.paymentMethod,
        "purchases",
      );
      assertNotCreditTender(writableMethod, "سند الصرف");
      await tx.query(
        `UPDATE public.supplier_payments
            SET supplier_id = $2::uuid,
                amount = $3::numeric,
                payment_date = $4::date,
                payment_method = $5,
                cashbox_id = $6::uuid,
                bank_account_id = $7::uuid,
                notes = $8,
                allocation_tracking = true,
                revision_count = $9,
                last_edited_at = now(),
                last_edited_by = $10::uuid,
                last_edit_reason = $11
          WHERE id = $1::uuid`,
        [
          row.id,
          next.supplierId,
          String(next.amount),
          next.paymentDate,
          writableMethod,
          next.cashboxId,
          next.bankAccountId,
          next.notes,
          nextRevision,
          session.userId,
          editReason,
        ],
      );

      const { allocations, surplus } = await this.treasuryService.allocateSupplierPayment(
        tx,
        session,
        {
          supplierId: next.supplierId,
          paymentId: row.id,
          amount: next.amount,
          invoiceId: next.invoiceId,
        },
      );
      const allocationDesc =
        allocations.length > 0
          ? ` (سداد: ${allocations.map((a) => `#${a.invoiceNumber}`).join(", ")})`
          : "";
      const surplusDesc = surplus > 0 ? ` [دفعة مقدمة للمورد: ${surplus}]` : "";
      await this.treasuryRepo.insertSupplierLedgerPayment(tx, {
        supplierId: next.supplierId,
        amount: next.amount,
        referenceId: row.id,
        notes: [
          next.notes,
          `سند صرف مورد رقم: ${voucherNumber} (معدّل - مراجعة ${nextRevision})${allocationDesc}${surplusDesc}`,
        ]
          .filter(Boolean)
          .join(" — "),
        createdBy: session.userId,
        createdAt: next.paymentDate,
      });
      for (const id of supplierIds) await this.treasuryRepo.recalculateSupplierBalance(tx, id);
      this.cacheService.delete("catalog:suppliers");

      const creditAccount = await this.treasuryService.resolveVesselAccount(tx, {
        cashboxId: next.cashboxId,
        bankAccountId: next.bankAccountId,
        method: next.paymentMethod,
      });
      const { entryId: newEntryId } = await this.accountingService.createJournalEntryInner(
        tx,
        session,
        {
          memo: `سند صرف مورد ${voucherNumber} (معدّل - مراجعة ${nextRevision})`,
          entryDate: next.paymentDate,
          sourceType: "supplier_payment",
          sourceId: row.id,
          isSystem: true,
          lines: [
            {
              account_code: "2111",
              debit: next.amount,
              partner_type: "supplier",
              partner_id: next.supplierId,
              memo: `سداد مورد سند ${voucherNumber}`,
            },
            {
              account_code: creditAccount,
              credit: next.amount,
              memo: `صرف من الخزينة سند ${voucherNumber}`,
            },
          ],
        },
      );
      await tx.query(
        "UPDATE public.supplier_payments SET journal_entry_id = $2::uuid WHERE id = $1::uuid",
        [row.id, newEntryId],
      );

      const updated = (await this.treasuryRepo.lockSupplierPayment(tx, row.id))!;
      const after = await this.supplierSnapshot(tx, updated);
      await this.treasuryRepo.insertVoucherRevision(tx, {
        documentType: "supplier_payment",
        documentId: row.id,
        documentNumber: voucherNumber,
        revisionNumber: nextRevision,
        editKind: "financial",
        editReason,
        editedBy: session.userId,
        before,
        after,
        reversedJournalEntryId: rev.reversalId,
        newJournalEntryId: newEntryId,
      });
      await this.audit(
        tx,
        session.userId,
        "treasury.supplier_payment.edited",
        "supplier_payment",
        row.id,
        {
          voucherNumber,
          revision: nextRevision,
          editKind: "financial",
          editReason,
          reversedJournalEntryId: rev.reversalId,
          newJournalEntryId: newEntryId,
        },
      );

      return {
        paymentId: row.id,
        voucherNumber,
        revision: nextRevision,
        editKind: "financial" as const,
        newJournalEntryId: newEntryId,
      };
    });
  }

  /* ───────────────────────── السندات العامة المرحّلة ───────────────────────── */

  private async lockTreasuryVoucher(tx: PoolClient, voucherId: string): Promise<any> {
    const { rows } = await tx.query(
      `SELECT id::text, voucher_number, voucher_type, voucher_date::text, status,
              vessel_type, payment_method, payment_reference, cashbox_id::text, bank_account_id::text,
              counter_account_id::text, counter_account_code, party_name, amount::text,
              description, attachment_url, notes, journal_entry_id::text,
              coalesce(revision_count, 1) AS revision_count
         FROM public.treasury_vouchers
        WHERE id = $1::uuid FOR UPDATE`,
      [voucherId],
    );
    if (!rows[0]) throw new NotFoundError("السند", voucherId);
    return rows[0];
  }

  private async treasuryVoucherBlockers(tx: PoolClient, v: any): Promise<string[]> {
    const blockers: string[] = [];
    if (v.status === "DRAFT") blockers.push("السند مسودة: عدّله من شاشة المسودة مباشرة");
    if (v.status === "REVERSED") blockers.push("السند ملغى ومعكوس ولا يقبل التعديل");
    if (v.status === "POSTED") {
      if (!v.journal_entry_id) {
        blockers.push("لا يوجد قيد مرحّل مرتبط بهذا السند");
      } else {
        const { rows } = await tx.query<{ status: string }>(
          "SELECT status::text FROM public.journal_entries WHERE id = $1::uuid",
          [v.journal_entry_id],
        );
        if (rows[0]?.status !== "POSTED") blockers.push("قيد السند غير نشط (معكوس مسبقاً)");
      }
      const period = await this.closedPeriodBlocker(tx, v.voucher_date);
      if (period) blockers.push(period);
    }
    return blockers;
  }

  private treasurySnapshot(v: any): Record<string, unknown> {
    return {
      voucherNumber: v.voucher_number,
      voucherType: v.voucher_type,
      voucherDate: v.voucher_date,
      status: v.status,
      vesselType: v.vessel_type,
      cashboxId: v.cashbox_id,
      bankAccountId: v.bank_account_id,
      paymentMethod: v.payment_method,
      paymentReference: v.payment_reference,
      counterAccountId: v.counter_account_id,
      counterAccountCode: v.counter_account_code,
      partyName: v.party_name,
      amount: round2(Number(v.amount)),
      description: v.description,
      attachmentUrl: v.attachment_url,
      notes: v.notes,
      journalEntryId: v.journal_entry_id,
    };
  }

  async editPostedTreasuryVoucher(
    session: ServerSession,
    input: EditPostedTreasuryVoucherDto,
  ): Promise<{
    voucherId: string;
    voucherNumber: string;
    revision: number;
    editKind: "descriptive" | "financial";
    newJournalEntryId: string | null;
  }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertEditRole(tx, session);
      const editReason = input.editReason.trim();
      const v = await this.lockTreasuryVoucher(tx, input.voucherId);
      if (v.status !== "POSTED") {
        throw new BusinessRuleError(
          v.status === "DRAFT"
            ? "السند مسودة: عدّله من شاشة المسودة مباشرة"
            : "السند ملغى ومعكوس ولا يقبل التعديل",
        );
      }
      const currentRevision = Number(v.revision_count ?? 1);
      this.assertRevision(currentRevision, input.expectedRevision);
      const nextRevision = currentRevision + 1;

      const next = {
        voucherDate: input.voucherDate ?? v.voucher_date,
        cashboxId: input.cashboxId !== undefined ? input.cashboxId : v.cashbox_id,
        bankAccountId: input.bankAccountId !== undefined ? input.bankAccountId : v.bank_account_id,
        paymentMethod: input.paymentMethod !== undefined ? input.paymentMethod : v.payment_method,
        paymentReference:
          input.paymentReference !== undefined
            ? norm(input.paymentReference) || null
            : v.payment_reference,
        counterAccountId: input.counterAccountId ?? v.counter_account_id,
        counterAccountCode:
          input.counterAccountId && input.counterAccountId !== v.counter_account_id
            ? (input.counterAccountCode ?? null)
            : input.counterAccountCode !== undefined
              ? input.counterAccountCode
              : v.counter_account_code,
        partyName: input.partyName?.trim() ?? v.party_name,
        amount: round2(input.amount ?? Number(v.amount)),
        description: input.description?.trim() ?? v.description,
        attachmentUrl: input.attachmentUrl !== undefined ? input.attachmentUrl : v.attachment_url,
        notes: input.notes !== undefined ? norm(input.notes) || null : v.notes,
      };
      if (!next.cashboxId && !next.bankAccountId) {
        throw new BusinessRuleError("يجب تحديد الوعاء المالي (الصندوق أو الحساب البنكي / المحفظة)");
      }

      const financialChanged =
        next.voucherDate !== v.voucher_date ||
        norm(next.cashboxId) !== norm(v.cashbox_id) ||
        norm(next.bankAccountId) !== norm(v.bank_account_id) ||
        norm(next.counterAccountId) !== norm(v.counter_account_id) ||
        norm(next.counterAccountCode) !== norm(v.counter_account_code) ||
        !sameAmount(next.amount, v.amount);
      const descriptiveChanged =
        norm(next.paymentMethod) !== norm(v.payment_method) ||
        norm(next.paymentReference) !== norm(v.payment_reference) ||
        norm(next.partyName) !== norm(v.party_name) ||
        norm(next.description) !== norm(v.description) ||
        norm(next.attachmentUrl) !== norm(v.attachment_url) ||
        norm(next.notes) !== norm(v.notes);
      if (!financialChanged && !descriptiveChanged) {
        throw new BusinessRuleError("لا توجد أي تغييرات على السند");
      }

      const before = this.treasurySnapshot(v);
      let reversedId: string | null = null;
      let newEntryId: string | null = null;
      let vesselType = v.vessel_type;

      if (financialChanged) {
        const blockers = await this.treasuryVoucherBlockers(tx, v);
        if (blockers.length > 0) {
          throw new BusinessRuleError(`لا يمكن التعديل المالي لهذا السند: ${blockers.join("، ")}`, {
            blockers,
          });
        }
        await this.accountingService.assertPeriodOpen(tx, v.voucher_date);
        await this.accountingService.assertPeriodOpen(tx, next.voucherDate);

        if (next.cashboxId && next.cashboxId !== v.cashbox_id) {
          if (!(await this.treasuryService.isCashboxActive(tx, next.cashboxId))) {
            throw new BusinessRuleError("الصندوق المختار غير مفعّل أو غير موجود");
          }
        }
        if (next.bankAccountId && next.bankAccountId !== v.bank_account_id) {
          if (!(await this.treasuryService.isBankAccountActive(tx, next.bankAccountId))) {
            throw new BusinessRuleError(
              "الحساب البنكي أو المحفظة المختارة غير مفعّلة أو غير موجودة",
            );
          }
        }
        if (next.cashboxId) {
          vesselType = "cashbox";
        } else if (next.bankAccountId) {
          const { rows: k } = await tx.query<{ kind: string }>(
            "SELECT kind::text FROM public.company_bank_accounts WHERE id = $1::uuid",
            [next.bankAccountId],
          );
          vesselType = k[0]?.kind === "WALLET" ? "wallet" : "bank";
        }

        const entry = await this.accountingService.findActiveEntryBySource(
          tx,
          "treasury_voucher",
          v.id,
        );
        const entryId = entry?.id ?? v.journal_entry_id;
        const entryDate = entry?.entryDate ?? v.voucher_date;
        const rev = await this.accountingService.reverseJournalEntryInner(tx, session, {
          entryId,
          reason: `تعديل السند ${v.voucher_number} (مراجعة ${nextRevision}): ${editReason}`,
          reversalDate: entryDate,
        });
        reversedId = rev.reversalId;

        const built = await this.treasuryService.buildTreasuryVoucherEntry(
          tx,
          {
            voucher_number: v.voucher_number,
            voucher_type: v.voucher_type,
            vessel_type: vesselType,
            cashbox_id: next.cashboxId,
            bank_account_id: next.bankAccountId,
            counter_account_id: next.counterAccountId,
            counter_account_code: next.counterAccountCode,
            party_name: next.partyName,
            description: next.description,
            amount: next.amount,
          },
          ` (معدّل - مراجعة ${nextRevision})`,
        );
        const created = await this.accountingService.createJournalEntryInner(tx, session, {
          memo: built.memo,
          entryDate: next.voucherDate,
          sourceType: "treasury_voucher",
          sourceId: v.id,
          isSystem: true,
          lines: built.lines,
        });
        newEntryId = created.entryId;
      }

      await tx.query(
        `UPDATE public.treasury_vouchers
            SET voucher_date = $2::date,
                vessel_type = $3,
                cashbox_id = $4::uuid,
                bank_account_id = $5::uuid,
                payment_method = $6,
                payment_reference = $7,
                counter_account_id = $8::uuid,
                counter_account_code = $9,
                party_name = $10,
                amount = $11::numeric,
                description = $12,
                attachment_url = $13,
                notes = $14,
                journal_entry_id = coalesce($15::uuid, journal_entry_id),
                revision_count = $16,
                last_edited_at = now(),
                last_edited_by = $17::uuid,
                last_edit_reason = $18
          WHERE id = $1::uuid`,
        [
          v.id,
          next.voucherDate,
          vesselType,
          next.cashboxId,
          next.bankAccountId,
          next.paymentMethod,
          next.paymentReference,
          next.counterAccountId,
          next.counterAccountCode,
          next.partyName,
          String(next.amount),
          next.description,
          next.attachmentUrl,
          next.notes,
          newEntryId,
          nextRevision,
          session.userId,
          editReason,
        ],
      );

      const updated = await this.lockTreasuryVoucher(tx, v.id);
      const editKind = financialChanged ? "financial" : "descriptive";
      await this.treasuryRepo.insertVoucherRevision(tx, {
        documentType: "treasury_voucher",
        documentId: v.id,
        documentNumber: v.voucher_number,
        revisionNumber: nextRevision,
        editKind,
        editReason,
        editedBy: session.userId,
        before,
        after: this.treasurySnapshot(updated),
        reversedJournalEntryId: reversedId,
        newJournalEntryId: newEntryId,
      });
      await this.audit(tx, session.userId, "treasury.voucher.edited", "treasury_voucher", v.id, {
        voucherNumber: v.voucher_number,
        revision: nextRevision,
        editKind,
        editReason,
        reversedJournalEntryId: reversedId,
        newJournalEntryId: newEntryId,
      });

      return {
        voucherId: v.id,
        voucherNumber: v.voucher_number,
        revision: nextRevision,
        editKind,
        newJournalEntryId: newEntryId,
      };
    });
  }
}
