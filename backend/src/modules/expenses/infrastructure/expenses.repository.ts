import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import {
  resolveWritablePaymentMethod,
  assertNotCreditTender,
} from "../../../core/database/payment-method-resolver";
import { BusinessRuleError } from "../../../core/errors/domain-error";

export interface ExpenseRow {
  id: string;
  entry_number: string;
  status: string;
  expense_date: string | null;
  total_amount: string;
  tax_amount: string;
  paid_amount: string;
  payment_method_id: string | null;
  tax_recoverable: boolean;
  payee_type?: string | null;
  due_date?: string | null;
  supplier_id: string | null;
  created_by: string;
  version: number;
  currency_code?: string | null;
  exchange_rate?: string | null;
  base_currency_code?: string | null;
  original_total?: string | null;
  original_tax?: string | null;
}
// ملاحظة: total_amount وtax_amount يُحسبان من السطور وليس من رأس القيد
// (عقد القاعدة: total_amount = sum(expense_lines.gross_amount) عند الترحيل)

@Injectable()
export class ExpensesRepository {
  async nextExpenseNumber(tx: PoolClient): Promise<string> {
    const { rows } = await tx.query<{ n: string }>(
      "SELECT public.fn_next_document_number('expense') AS n",
    );
    return rows[0].n;
  }

  async insertExpenseEntry(
    tx: PoolClient,
    e: {
      entryNumber: string;
      expenseDate: string;
      dueDate: string | null;
      status: string;
      entryType?: string | null;
      payeeType?: string | null;
      payeeName?: string | null;
      taxMode?: string | null;
      taxRecoverable?: boolean | null;
      idempotencyKey?: string | null;
      supplierId: string | null;
      employeeId: string | null;
      warehouseId: string | null;
      costCenterId: string | null;
      projectId: string | null;
      description: string | null;
      note: string | null;
      totalAmount: number;
      taxAmount: number;
      createdBy: string;
      /** معرّف الشركة (المرحلة 10) — NULL = المنشأة الحالية الأحادية (مشترك). */
      companyId?: string | null;
      currencyCode?: string | null;
      exchangeRate?: number | null;
      baseCurrencyCode?: string | null;
      originalTotal?: number | null;
      originalTax?: number | null;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.expense_entries
         (reference, expense_date, due_date, status, entry_type, payee_type, payee_name,
          tax_mode, tax_recoverable, create_idempotency_key, supplier_id, employee_id,
          warehouse_id, cost_center_id, project_id, description, note,
          total_amount, created_by, company_id,
          currency_code, exchange_rate, base_currency_code, original_total, original_tax)
       VALUES ($1, $2::date, $3::date, $4,
               coalesce($15::text, 'DIRECT')::public.expense_entry_type,
               coalesce($16::text, 'NONE')::public.expense_payee_type, $17,
               coalesce($18::text, 'NONE')::public.expense_tax_mode,
               coalesce($19::boolean, false), nullif(btrim($20::text), ''),
               $5::uuid, $6::uuid,
               $7::uuid, $8::uuid, $9::uuid, $10, $11,
               $12::numeric, $13::uuid, $14::uuid,
               $21::char(3), $22::numeric, $23::char(3), $24::numeric, $25::numeric)
       RETURNING id::text AS id`,
      [
        e.entryNumber,
        e.expenseDate,
        e.dueDate,
        e.status,
        e.supplierId,
        e.employeeId,
        e.warehouseId,
        e.costCenterId,
        e.projectId,
        e.description,
        e.note,
        String(e.totalAmount),
        e.createdBy,
        e.companyId ?? null,
        e.entryType ?? null,
        e.payeeType ?? null,
        e.payeeName ?? null,
        e.taxMode ?? null,
        e.taxRecoverable ?? null,
        e.idempotencyKey ?? null,
        e.currencyCode ?? null,
        e.exchangeRate != null ? String(e.exchangeRate) : null,
        e.baseCurrencyCode ?? null,
        e.originalTotal != null ? String(e.originalTotal) : null,
        e.originalTax != null ? String(e.originalTax) : null,
      ],
    );
    return rows[0].id;
  }

  async insertExpenseLine(
    tx: PoolClient,
    line: {
      entryId: string;
      lineNo: number;
      netAmount: number;
      categoryId: string | null;
      description: string | null;
      quantity: number;
      unitPrice: number;
      taxRate: number;
      taxAmount: number;
      totalAmount: number;
      costCenterId: string | null;
      projectId: string | null;
    },
  ): Promise<void> {
    await tx.query(
      `INSERT INTO public.expense_lines
         (entry_id, line_no, category_id, description, quantity, unit_price,
          net_amount, tax_rate, tax_amount, gross_amount, cost_center_id, project_id)
       VALUES ($1::uuid, $2, $3::uuid, $4, $5::numeric, $6::numeric,
               $7::numeric, $8::numeric, $9::numeric, $10::numeric, $11::uuid, $12::uuid)`,
      [
        line.entryId,
        line.lineNo,
        line.categoryId,
        line.description,
        String(line.quantity),
        String(line.unitPrice),
        String(line.netAmount),
        String(line.taxRate),
        String(line.taxAmount),
        String(line.totalAmount),
        line.costCenterId,
        line.projectId,
      ],
    );
  }

  async lockExpenseById(tx: PoolClient, entryId: string): Promise<ExpenseRow | null> {
    const { rows } = await tx.query<ExpenseRow>(
      `SELECT e.id::text, e.reference AS entry_number, e.status,
              e.expense_date::text AS expense_date,
              (SELECT coalesce(sum(l.gross_amount), 0) FROM public.expense_lines l WHERE l.entry_id = e.id)::text AS total_amount,
              coalesce((SELECT sum(l.tax_amount) FROM public.expense_lines l WHERE l.entry_id = e.id), 0)::text AS tax_amount,
              coalesce(e.paid_amount, 0)::text AS paid_amount,
              (SELECT ep.payment_method_id FROM public.expense_payments ep WHERE ep.entry_id = e.id ORDER BY ep.payment_date DESC, ep.id DESC LIMIT 1) AS payment_method_id,
              coalesce(e.tax_recoverable, false) AS tax_recoverable,
              e.payee_type::text AS payee_type,
              e.due_date::text AS due_date,
              e.currency_code::text AS currency_code,
              e.exchange_rate::text AS exchange_rate,
              e.base_currency_code::text AS base_currency_code,
              e.original_total::text AS original_total,
              e.original_tax::text AS original_tax,
              e.supplier_id::text, e.created_by::text, e.version
         FROM public.expense_entries e WHERE e.id = $1::uuid FOR UPDATE`,
      [entryId],
    );
    return rows[0] ?? null;
  }

  async writeSupplierLedger(
    tx: PoolClient,
    args: {
      supplierId: string;
      entryType: string;
      side: "CREDIT" | "DEBIT";
      amount: number;
      referenceType: string;
      referenceId: string;
      sourceKey: string;
      dueDate?: string | null;
      occurredAt?: string | null;
      note?: string | null;
      actorId: string;
    },
  ): Promise<void> {
    await tx.query(
      `SELECT public.expense_write_supplier_ledger(
         $1::uuid, $2::text, $3::text, $4::numeric, $5::text, $6::uuid,
         $7::text, $8::date, $9::timestamptz, $10::text, $11::uuid
       )`,
      [
        args.supplierId,
        args.entryType,
        args.side,
        String(args.amount),
        args.referenceType,
        args.referenceId,
        args.sourceKey,
        args.dueDate ?? null,
        args.occurredAt ?? null,
        args.note ?? null,
        args.actorId,
      ],
    );
  }

  /** القيد المرحّل النفاذ لمصروف (source_type='expense_entry') — يُستخدم للعكس الصحيح. */
  async findPostedExpenseJournal(
    tx: PoolClient,
    entryId: string,
  ): Promise<{ id: string; entry_number: string; entry_date: string } | null> {
    const { rows } = await tx.query<{
      id: string;
      entry_number: string;
      entry_date: string;
    }>(
      `SELECT id::text, entry_number, entry_date::text
         FROM public.journal_entries
        WHERE source_type = 'expense_entry' AND source_id = $1::uuid
          AND status = 'POSTED'
        ORDER BY created_at DESC
        LIMIT 1`,
      [entryId],
    );
    return rows[0] ?? null;
  }

  async updateExpenseStatus(tx: PoolClient, entryId: string, status: string): Promise<void> {
    await tx.query(
      "UPDATE public.expense_entries SET status = $2, version = coalesce(version, 1) + 1, updated_at = now() WHERE id = $1::uuid",
      [entryId, status],
    );
  }

  /**
   * يحدّث الحالة بشرط تطابق الإصدار (Optimistic lock). كان غياب هذا الشرط
   * يجعل تعديلين متزامنين يُطمس أحدهما بصمت — وهذا أحد مصادر «الترحيلات
   * السليمة شكليًا والخاطئة منطقيًا».
   */
  async updateExpenseStatusVersioned(
    tx: PoolClient,
    entryId: string,
    status: string,
    expectedVersion: number | null | undefined,
  ): Promise<number> {
    const { rows } = await tx.query<{ version: number }>(
      `UPDATE public.expense_entries
          SET status = $2, version = coalesce(version, 1) + 1, updated_at = now()
        WHERE id = $1::uuid
          AND ($3::int IS NULL OR coalesce(version, 1) = $3::int)
        RETURNING version`,
      [entryId, status, expectedVersion ?? null],
    );
    if (!rows[0]) {
      throw new Error(
        "تعذّر تحديث المصروف: تغيّر المستند من مستخدم آخر. أعد التحميل وحاول مجددًا.",
      );
    }
    return rows[0].version;
  }

  /** يحدّث ترويسة المسودة (حقول غير مالية) — لا يُقبل على مستند مرحّل. */
  async updateExpenseHeader(
    tx: PoolClient,
    entryId: string,
    h: {
      expenseDate: string | null;
      dueDate: string | null;
      supplierId: string | null;
      employeeId: string | null;
      warehouseId: string | null;
      costCenterId: string | null;
      projectId: string | null;
      description: string | null;
      note: string | null;
      supplierInvoiceNumber: string | null;
      entryType?: string | null;
      payeeType?: string | null;
      payeeName?: string | null;
      taxMode?: string | null;
      taxRecoverable?: boolean | null;
    },
  ): Promise<void> {
    await tx.query(
      `UPDATE public.expense_entries
          SET expense_date = coalesce($2::date, expense_date),
              due_date = $3::date,
              supplier_id = $4::uuid,
              employee_id = $5::uuid,
              warehouse_id = $6::uuid,
              cost_center_id = $7::uuid,
              project_id = $8::uuid,
              description = $9,
              note = $10,
              supplier_invoice_number = $11,
              entry_type = coalesce($12::text, entry_type::text)::public.expense_entry_type,
              payee_type = coalesce($13::text, payee_type::text)::public.expense_payee_type,
              payee_name = coalesce($14, payee_name),
              tax_mode = coalesce($15::text, tax_mode::text)::public.expense_tax_mode,
              tax_recoverable = coalesce($16::boolean, tax_recoverable),
              updated_at = now()
        WHERE id = $1::uuid`,
      [
        entryId,
        h.expenseDate,
        h.dueDate,
        h.supplierId,
        h.employeeId,
        h.warehouseId,
        h.costCenterId,
        h.projectId,
        h.description,
        h.note,
        h.supplierInvoiceNumber,
        h.entryType ?? null,
        h.payeeType ?? null,
        h.payeeName ?? null,
        h.taxMode ?? null,
        h.taxRecoverable ?? null,
      ],
    );
  }

  async deleteExpenseLines(tx: PoolClient, entryId: string): Promise<void> {
    await tx.query("DELETE FROM public.expense_lines WHERE entry_id = $1::uuid", [entryId]);
  }

  /** البحث عن مصروف سابق بنفس مفتاح idempotency (لإعادة إرسال نفس الطلب). */
  async findExpenseByIdempotencyKey(
    tx: PoolClient,
    idempotencyKey: string,
    createdBy: string,
  ): Promise<{ id: string; reference: string; status?: string; version?: number } | null> {
    const { rows } = await tx.query<{
      id: string;
      reference: string;
      status?: string;
      version?: number;
    }>(
      `SELECT id::text, reference, status::text AS status, version
         FROM public.expense_entries
        WHERE create_idempotency_key = $1 AND created_by = $2::uuid
        LIMIT 1`,
      [idempotencyKey, createdBy],
    );
    return rows[0] ?? null;
  }
  /** يحفظ payment_method_id وreference_no على جدول المدفوعات — كانا يُهملان. */
  async insertExpensePayment(
    tx: PoolClient,
    p: {
      entryId: string;
      amount: number;
      paymentDate: string;
      paymentMethod: string;
      paymentMethodId: string | null;
      cashboxId: string | null;
      bankAccountId: string | null;
      referenceNo: string | null;
      notes: string | null;
      createdBy: string;
      currencyCode?: string | null;
      exchangeRate?: number | null;
      originalAmount?: number | null;
    },
  ): Promise<string> {
    // B6/P1-10: الحارس الموحّد — مُشغّل expense_payments سياقه 'expenses'
    // (الائتمان ليس وسيلة صرف فعلية هنا).
    const method = await resolveWritablePaymentMethod(tx, p.paymentMethod, "expenses");
    assertNotCreditTender(method, "سداد المصروف");
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.expense_payments
         (entry_id, amount, payment_date, payment_method, payment_method_id,
          cashbox_id, bank_account_id, reference_no, note, created_by,
          currency_code, exchange_rate, original_amount)
       VALUES ($1::uuid, $2::numeric, $3::date, $4, $5, $6::uuid, $7::uuid,
               $8, $9, $10::uuid, $11, $12::numeric, $13::numeric)
       RETURNING id::text AS id`,
      [
        p.entryId,
        String(p.amount),
        p.paymentDate,
        method,
        p.paymentMethodId,
        p.cashboxId,
        p.bankAccountId,
        p.referenceNo,
        p.notes,
        p.createdBy,
        p.currencyCode ?? null,
        p.exchangeRate != null ? String(p.exchangeRate) : null,
        p.originalAmount != null ? String(p.originalAmount) : null,
      ],
    );
    return rows[0].id;
  }

  /** هل للمصروف قيد مرحّل؟ نستخدمه لحماية التعديل/الإلغاء. */
  async hasPostedJournal(tx: PoolClient, entryId: string): Promise<boolean> {
    const { rows } = await tx.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM public.journal_entries
        WHERE source_type = 'expense_entry' AND source_id = $1::uuid`,
      [entryId],
    );
    return Number(rows[0]?.n ?? 0) > 0;
  }

  /** كود حساب الوعاء المحاسبي لوسيلة الدفع (نقدي/بنك/بطاقة/محفظة) — عقد القاعدة */
  async paymentMethodLedgerAccount(
    tx: PoolClient,
    paymentMethodId: string,
  ): Promise<string | null> {
    const { rows } = await tx.query<{ code: string | null }>(
      "SELECT public.payment_method_ledger_account($1) AS code",
      [paymentMethodId],
    );
    return rows[0]?.code ?? null;
  }

  /** توزيع صافي المصروف حسب حساب كل تصنيف، مع الرجوع لحساب المصروفات العمومية 5411. */
  async getExpenseDebitBreakdown(
    tx: PoolClient,
    entryId: string,
  ): Promise<Array<{ accountCode: string; netAmount: number }>> {
    const { rows } = await tx.query<{ account_code: string; net_amount: string }>(
      `SELECT coalesce(a.code, '5411') AS account_code,
              coalesce(sum(l.net_amount), 0)::text AS net_amount
         FROM public.expense_lines l
         LEFT JOIN public.expense_categories c ON c.id = l.category_id
         LEFT JOIN public.accounts a
           ON a.id = c.account_id AND a.is_active AND a.is_postable
        WHERE l.entry_id = $1::uuid
        GROUP BY coalesce(a.code, '5411')`,
      [entryId],
    );
    return rows
      .map((r) => ({ accountCode: r.account_code, netAmount: Number(r.net_amount) }))
      .filter((r) => r.netAmount > 0);
  }

  /** حل كود حساب الوعاء المالي (حساب بنكي / صندوق / وسيلة دفع) مع البدائل الصحيحة في دليل الحسابات. */
  async resolveVesselAccountCode(
    tx: PoolClient,
    opts: {
      paymentMethodId?: string | null;
      bankAccountId?: string | null;
      cashboxId?: string | null;
    },
  ): Promise<string> {
    if (opts.bankAccountId) {
      const { rows } = await tx.query<{ code: string }>(
        `SELECT a.code
           FROM public.company_bank_accounts b
           JOIN public.accounts a ON a.id = b.account_id
          WHERE b.id = $1::uuid AND b.is_active AND a.is_active AND a.is_postable
          LIMIT 1`,
        [opts.bankAccountId],
      );
      if (!rows[0]?.code) {
        throw new BusinessRuleError(
          "الحساب البنكي / المحفظة المختار غير نشط أو غير مربوط بحساب محاسبي قابل للترحيل",
        );
      }
      return rows[0].code;
    }
    if (opts.cashboxId) {
      const { rows } = await tx.query<{ code: string }>(
        `SELECT a.code
           FROM public.cashboxes cb
           JOIN public.accounts a ON a.id = cb.account_id
          WHERE cb.id = $1::uuid AND cb.is_active AND a.is_active AND a.is_postable
          LIMIT 1`,
        [opts.cashboxId],
      );
      if (!rows[0]?.code) {
        throw new BusinessRuleError(
          "الصندوق المختار غير نشط أو غير مربوط بحساب محاسبي قابل للترحيل",
        );
      }
      return rows[0].code;
    }
    if (opts.paymentMethodId) {
      const pmCode = await this.paymentMethodLedgerAccount(tx, opts.paymentMethodId);
      if (pmCode) return pmCode;
    }
    return "1101";
  }

  /** التوثيق المركزي لأحداث دورة المصروف (expense_approvals) — عقد القاعدة */
  async logExpenseAction(
    tx: PoolClient,
    a: {
      entryId: string;
      action: string;
      actorId: string;
      fromStatus?: string | null;
      toStatus?: string | null;
      notes?: string | null;
    },
  ): Promise<void> {
    let toStatus = a.toStatus ?? null;
    if (!toStatus) {
      const { rows } = await tx.query<{ status: string }>(
        "SELECT status::text AS status FROM public.expense_entries WHERE id = $1::uuid",
        [a.entryId],
      );
      toStatus = rows[0]?.status ?? a.fromStatus ?? "POSTED";
    }
    const fromStatus = a.fromStatus ?? toStatus;
    await tx.query(
      "SELECT public.expense_log_action($1::uuid, $2::text, $3::public.expense_status, $4::public.expense_status, $5::text, $6::uuid)",
      [a.entryId, a.action, fromStatus, toStatus, a.notes ?? null, a.actorId],
    );
  }

  async insertExpenseApproval(
    tx: PoolClient,
    a: {
      entryId: string;
      action: "approved" | "rejected";
      decidedBy: string;
      notes: string | null;
      toStatus: string;
    },
  ): Promise<void> {
    await tx.query(
      `INSERT INTO public.expense_approvals
         (entry_id, sequence, action, to_status, actor_id, reason)
       VALUES ($1::uuid,
               coalesce((SELECT max(sequence) + 1 FROM public.expense_approvals WHERE entry_id = $1::uuid), 1),
               $2, $3, $4::uuid, $5)`,
      [a.entryId, a.action, a.toStatus, a.decidedBy, a.notes],
    );
  }
}
