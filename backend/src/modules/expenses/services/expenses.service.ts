import { Injectable } from "@nestjs/common";
import { TransactionRunner } from "../../../core/database/transaction-runner";
import { businessTodayKey } from "../../../core/database/business-time";
import { ServerSession, resolveCompanyContext } from "../../../core/auth/session-context";
import {
  AuthorizationError,
  BusinessRuleError,
  NotFoundError,
  ValidationError,
} from "../../../core/errors/domain-error";
import { IdentityRepository } from "../../identity/infrastructure/identity.repository";
import { AccountingService } from "../../accounting/services/accounting.service";
import { ExpensesRepository } from "../infrastructure/expenses.repository";
import { CurrencyService } from "../../currency/services/currency.service";
import { resolveDocumentCurrency } from "../../currency/services/currency-wiring";
import { round2 } from "../../sales/infrastructure/sales.repository";
import {
  CurrencyPrecision,
  readBaseCurrency,
  requireExplicitCurrency,
} from "../../../common/money";
import { assertSufficientVesselBalance } from "../../treasury/services/vessel-balance";
import {
  CreateExpenseDto,
  CreateAndPostExpenseDto,
  SubmitExpenseDto,
  DecideExpenseDto,
  PostExpenseDto,
  RecordExpensePaymentDto,
  UpdateExpenseDto,
  CloseExpenseDto,
  CancelExpenseDto,
  ReverseExpenseDto,
} from "../dto/expenses.dto";

/**
 * يحسب سطور المصروف وإجماليها من مصدر واحد. كان الحساب مكررًا في الخدمة
 * وفي insertExpenseLine مما يجعل `expense_entries.total_amount` قد يختلف عن
 * `sum(expense_lines.gross_amount)` الذي يقرأه lockExpenseById عند الترحيل.
 */
function computeExpenseLines(lines: CreateExpenseDto["lines"]) {
  let subtotal = 0;
  let totalTax = 0;
  const computed = lines.map((l) => {
    const qty = l.quantity ?? 1;
    const price = l.unit_price ?? 0;
    const lineSub = round2(qty * price);
    const taxRate = l.tax_rate ?? 0;
    const lineTax = round2(lineSub * (taxRate / 100));
    const lineTot = round2(lineSub + lineTax);
    subtotal = round2(subtotal + lineSub);
    totalTax = round2(totalTax + lineTax);
    return {
      categoryId: l.category_id ?? null,
      description: l.description ?? null,
      quantity: qty,
      unitPrice: price,
      taxRate,
      taxAmount: lineTax,
      totalAmount: lineTot,
      costCenterId: l.cost_center_id ?? null,
      projectId: l.project_id ?? null,
    };
  });
  return { lines: computed, subtotal, totalTax, totalAmount: round2(subtotal + totalTax) };
}

@Injectable()
export class ExpensesService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly expensesRepo: ExpensesRepository,
    private readonly identityRepo: IdentityRepository,
    private readonly accountingService: AccountingService,
    private readonly currencyService: CurrencyService,
  ) {}

  private async assertStaff(session: ServerSession, tx: any): Promise<void> {
    const isStaff =
      (await this.identityRepo.hasRole(tx, session.userId, "cashier")) ||
      (await this.identityRepo.hasRole(tx, session.userId, "accountant")) ||
      (await this.identityRepo.hasRole(tx, session.userId, "manager")) ||
      (await this.identityRepo.hasRole(tx, session.userId, "owner"));
    if (!isStaff) throw new AuthorizationError("المصادقة بصلاحية موظف مطلوبة لإدارة المصروفات");
  }

  async createExpense(
    session: ServerSession,
    input: CreateExpenseDto,
  ): Promise<{
    entryId: string;
    entryNumber: string;
    totalAmount: number;
    status: string;
    version: number;
    reused?: boolean;
  }> {
    return this.txRunner.withTransaction((tx) => this.createExpenseInTx(tx, session, input));
  }

  /** منطق createExpense داخل معاملة قائمة؛ يُستخدم أيضًا في الصرف المباشر الذري. */
  private async createExpenseInTx(
    tx: any,
    session: ServerSession,
    input: CreateExpenseDto,
  ): Promise<{
    entryId: string;
    entryNumber: string;
    totalAmount: number;
    status: string;
    version: number;
    reused?: boolean;
  }> {
    await this.assertStaff(session, tx);

    const computed = computeExpenseLines(input.lines);
    const totalAmount = computed.totalAmount;
    const todayStr = businessTodayKey();
    const expenseDate = input.expenseDate ?? todayStr;
    const initialStatus = input.submit ? "SUBMITTED" : "DRAFT";

    // Idempotency: إعادة إرسال نفس الطلب (نقر مزدوج/شبكة) تُرجع المصروف الأول
    // بدل إنشاء مصروف مكرر. الفهرس الفريد في القاعدة هو خط الدفاع الأخير.
    if (input.idempotencyKey && input.idempotencyKey.trim()) {
      const existing = await this.expensesRepo.findExpenseByIdempotencyKey(
        tx,
        input.idempotencyKey.trim(),
        session.userId,
      );
      if (existing) {
        // الحالة الفعلية للمصروف المحفوظ، لا الحالة المطلوبة في الطلب المكرر؛
        // كانت تُرجع SUBMITTED دائمًا فيفشل الاعتماد عند إعادة المحاولة.
        return {
          entryId: existing.id,
          entryNumber: existing.reference,
          totalAmount,
          status: existing.status ?? initialStatus,
          version: existing.version ?? 1,
          reused: true,
        };
      }
    }

    const entryNumber = await this.expensesRepo.nextExpenseNumber(tx);

    const baseCurrency = await this.getBaseCurrency(tx);
    const requestedDocCurrency = (input.currencyCode ?? "").trim().toUpperCase();
    const docCurrency = requestedDocCurrency || baseCurrency;
    const docFx =
      docCurrency === baseCurrency
        ? { currencyCode: baseCurrency, exchangeRate: 1, baseCurrencyCode: baseCurrency }
        : await this.resolveExpenseCurrency(tx, {
            currencyCode: docCurrency,
            exchangeRate: input.exchangeRate ?? null,
            date: expenseDate,
            context: "إنشاء المصروف",
          });
    const prec = new CurrencyPrecision(tx);
    const originalTotal = await prec.round(totalAmount, docFx.currencyCode);
    const originalTax = await prec.round(computed.totalTax, docFx.currencyCode);
    const convertedLines =
      docFx.exchangeRate === 1
        ? computed
        : computeExpenseLines(
            input.lines.map((l) => ({
              ...l,
              unit_price: round2((l.unit_price ?? 0) * docFx.exchangeRate),
            })),
          );
    const baseTotalAmount = convertedLines.totalAmount;
    const baseTaxAmount = convertedLines.totalTax;

    const entryId = await this.expensesRepo.insertExpenseEntry(tx, {
      entryNumber,
      expenseDate,
      dueDate: input.dueDate ?? null,
      status: initialStatus,
      entryType: input.entryType ?? null,
      payeeType: input.payeeType ?? null,
      payeeName: input.payeeName ?? null,
      taxMode: input.taxMode ?? null,
      taxRecoverable: input.taxRecoverable ?? null,
      idempotencyKey: input.idempotencyKey?.trim() || null,
      supplierId: input.supplierId ?? null,
      employeeId: input.employeeId ?? null,
      warehouseId: input.warehouseId ?? null,
      costCenterId: input.costCenterId ?? null,
      projectId: input.projectId ?? null,
      description: input.description ?? null,
      note: input.note ?? null,
      totalAmount: baseTotalAmount,
      taxAmount: baseTaxAmount,
      createdBy: session.userId,
      // سياق الشركة (المرحلة 10): توسم رأس المصروف بشركة الجلسة إن وُجدت (NULL = مشترك).
      companyId: resolveCompanyContext(session).companyId,
      currencyCode: docFx.currencyCode,
      exchangeRate: docFx.exchangeRate,
      baseCurrencyCode: docFx.baseCurrencyCode,
      originalTotal,
      originalTax,
    });

    // supplier_invoice_number وحقول أخرى كانت تُقبل في DTO ثم تُهمل — تُحفظ الآن.
    if (input.supplierInvoiceNumber) {
      await this.expensesRepo.updateExpenseHeader(tx, entryId, {
        expenseDate,
        dueDate: input.dueDate ?? null,
        supplierId: input.supplierId ?? null,
        employeeId: input.employeeId ?? null,
        warehouseId: input.warehouseId ?? null,
        costCenterId: input.costCenterId ?? null,
        projectId: input.projectId ?? null,
        description: input.description ?? null,
        note: input.note ?? null,
        supplierInvoiceNumber: input.supplierInvoiceNumber,
        entryType: input.entryType ?? null,
        payeeType: input.payeeType ?? null,
        payeeName: input.payeeName ?? null,
        taxMode: input.taxMode ?? null,
        taxRecoverable: input.taxRecoverable ?? null,
      });
    }

    await this.insertComputedLines(tx, entryId, convertedLines);

    if (input.submit) {
      await this.expensesRepo.logExpenseAction(tx, {
        entryId,
        action: "submitted",
        actorId: session.userId,
        fromStatus: "DRAFT",
        toStatus: "SUBMITTED",
      });
    }

    return {
      entryId,
      entryNumber,
      totalAmount: baseTotalAmount,
      status: initialStatus,
      version: 1,
    };
  }

  /** يحوّل سطور الطلب إلى صفوف سطور ويجمع الإجمالي والضريبة (مصدر واحد للحقيقة). */
  private async insertComputedLines(
    tx: any,
    entryId: string,
    computed: ReturnType<typeof computeExpenseLines>,
  ): Promise<void> {
    for (const [i, line] of computed.lines.entries()) {
      await this.expensesRepo.insertExpenseLine(tx, {
        entryId,
        lineNo: i + 1,
        netAmount: line.totalAmount - line.taxAmount,
        ...line,
      });
    }
  }

  async submitExpense(session: ServerSession, input: SubmitExpenseDto): Promise<{ ok: boolean }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertStaff(session, tx);

      const expense = await this.expensesRepo.lockExpenseById(tx, input.entryId);
      if (!expense) throw new NotFoundError("expense entry", input.entryId);
      if (expense.status !== "DRAFT" && expense.status !== "REJECTED") {
        throw new BusinessRuleError(`لا يمكن رفع المصروف للاعتماد من حالة: ${expense.status}`);
      }

      await this.expensesRepo.updateExpenseStatus(tx, input.entryId, "SUBMITTED");
      // كان الإرسال لا يُسجّل في سجل التدقيق — نصف المسار مفقود في السجل الزمني.
      await this.expensesRepo.logExpenseAction(tx, {
        entryId: input.entryId,
        action: "submitted",
        actorId: session.userId,
        fromStatus: expense.status,
        toStatus: "SUBMITTED",
      });
      return { ok: true };
    });
  }

  async decideExpense(
    session: ServerSession,
    input: DecideExpenseDto,
  ): Promise<{ ok: boolean; entryId: string; status: string; version: number }> {
    return this.txRunner.withTransaction((tx) => this.decideExpenseInTx(tx, session, input));
  }

  /**
   * الصرف المباشر: إنشاء المصروف واعتماده وترحيله وسداده في معاملة واحدة.
   * كانت الواجهة تنفذ ثلاث طلبات منفصلة (إنشاء ← اعتماد ← ترحيل)، فإذا فشل
   * الترحيل بقي المصروف «معتمدًا» في السجلات بينما تعرض شاشة الإنشاء خطأ.
   * الآن إما أن تنجح الخطوات كلها أو لا يُحفظ شيء.
   */
  async createAndPostExpense(
    session: ServerSession,
    input: CreateAndPostExpenseDto,
  ): Promise<{
    entryId: string;
    entryNumber: string;
    totalAmount: number;
    status: "POSTED";
    journalEntryId: string | null;
  }> {
    return this.txRunner.withTransaction(async (tx) => {
      const { payment, approvalReason, ...expenseInput } = input;
      const created = await this.createExpenseInTx(tx, session, {
        ...expenseInput,
        submit: true,
      });

      // إعادة إرسال الطلب نفسه بعد نجاحه (انقطاع شبكة بعد الحفظ): لا تكرار.
      if (created.reused && created.status === "POSTED") {
        return {
          entryId: created.entryId,
          entryNumber: created.entryNumber,
          totalAmount: created.totalAmount,
          status: "POSTED" as const,
          journalEntryId: null,
        };
      }
      if (created.status !== "APPROVED") {
        if (created.status !== "SUBMITTED") {
          throw new BusinessRuleError(
            `لا يمكن صرف المصروف مباشرة من حالة: ${created.status ?? "غير معروفة"}`,
          );
        }
        await this.decideExpenseInTx(tx, session, {
          entryId: created.entryId,
          approve: true,
          reason: approvalReason ?? "صرف واعتماد مباشر بصلاحية الإدارة",
        });
      }
      const posted = await this.postExpenseInTx(tx, session, {
        ...payment,
        entryId: created.entryId,
        payNow: payment.payNow ?? true,
      });
      return {
        entryId: created.entryId,
        entryNumber: created.entryNumber,
        totalAmount: created.totalAmount,
        status: "POSTED" as const,
        journalEntryId: posted.journalEntryId,
      };
    });
  }

  /** منطق decideExpense داخل معاملة قائمة؛ يُستخدم أيضًا في الصرف المباشر الذري. */
  private async decideExpenseInTx(
    tx: any,
    session: ServerSession,
    input: DecideExpenseDto,
  ): Promise<{ ok: boolean; entryId: string; status: string; version: number }> {
    const isOwner = await this.identityRepo.hasRole(tx, session.userId, "owner");
    const isManager = await this.identityRepo.hasRole(tx, session.userId, "manager");
    if (!isOwner && !isManager) {
      throw new AuthorizationError("اعتماد أو رفض المصروفات مقتصر على المدير أو المالك");
    }

    const expense = await this.expensesRepo.lockExpenseById(tx, input.entryId);
    if (!expense) throw new NotFoundError("expense entry", input.entryId);
    // الاعتماد من DRAFT يسمح بتجاوز مسار الإرسال بالكامل. المسودة تُرسل أولاً.
    if (expense.status !== "SUBMITTED") {
      throw new BusinessRuleError(
        `المصروف ليس في حالة قابلة للاعتماد (الحالة: ${expense.status}) — يجب إرساله للاعتماد أولاً`,
      );
    }

    const action = input.approve ? "approved" : "rejected";
    const newStatus = input.approve ? "APPROVED" : "REJECTED";

    await this.expensesRepo.insertExpenseApproval(tx, {
      entryId: input.entryId,
      action,
      decidedBy: session.userId,
      notes: input.reason ?? null,
      toStatus: newStatus,
    });

    await this.expensesRepo.updateExpenseStatus(tx, input.entryId, newStatus);
    return { ok: true, entryId: input.entryId, status: newStatus, version: expense.version };
  }

  async postExpense(
    session: ServerSession,
    input: PostExpenseDto,
  ): Promise<{ ok: boolean; journalEntryId: string }> {
    return this.txRunner.withTransaction((tx) => this.postExpenseInTx(tx, session, input));
  }

  /** منطق postExpense داخل معاملة قائمة؛ يُستخدم أيضًا في الصرف المباشر الذري. */
  private async postExpenseInTx(
    tx: any,
    session: ServerSession,
    input: PostExpenseDto,
  ): Promise<{ ok: boolean; journalEntryId: string }> {
    const isOwner = await this.identityRepo.hasRole(tx, session.userId, "owner");
    const isManager = await this.identityRepo.hasRole(tx, session.userId, "manager");
    const isAccountant = await this.identityRepo.hasRole(tx, session.userId, "accountant");
    if (!isOwner && !isManager && !isAccountant) {
      throw new AuthorizationError("ترحيل المصروفات مقتصر على المالك أو المدير أو المحاسب");
    }

    const expense = await this.expensesRepo.lockExpenseById(tx, input.entryId);
    if (!expense) throw new NotFoundError("expense entry", input.entryId);
    // لا يُقبل الترحيل من المسودة مباشرة؛ التدفق المباشر ينشئ المسودة ثم يسجل قرار اعتماد APPROVED قبل post.
    if (expense.status !== "APPROVED") {
      throw new BusinessRuleError(
        `لا يمكن ترحيل المصروف من حالة: ${expense.status} — يجب أن يمر بالاعتماد أولًا`,
      );
    }

    await this.expensesRepo.updateExpenseStatus(tx, input.entryId, "POSTED");

    // إجمالي المصروف يُقرأ من السطور (المصدر المركزي) لا من رأس القيد.
    const total = round2(Number(expense.total_amount));
    const tax = round2(Number(expense.tax_amount));
    const net = round2(total - tax);

    // حساب الدائن: أولوية لوسيلة الدفع من الكتالوج (عقد القاعدة)،
    // ثم الحساب البنكي، ثم الصندوق، وإلا ذمم دائنة (استحقاق).
    // إصلاح: كان السداد الفوري يخرج دائمًا على الصندوق/البنك الحقيقي،
    // والسداد المؤجل على ذمم 2111 — وهذا صحيح. لكن كان `payment_method_id`
    // يُهمل عند حفظ الدفعة فيظهر التقرير «نقدي» رغم اختيار البطاقة.
    const isSupplierExpense = expense.payee_type === "SUPPLIER" && Boolean(expense.supplier_id);
    const creditAccount = input.payNow
      ? await this.expensesRepo.resolveVesselAccountCode(tx, {
          paymentMethodId: input.paymentMethodId,
          bankAccountId: input.bankAccountId,
          cashboxId: input.cashboxId,
        })
      : isSupplierExpense
        ? "2111" // ذمم موردين (متطابق مع supplier_ledger)
        : "2221"; // مصروفات مستحقة الدفع (لغير الموردين)

    // Y8 + Y3: السداد الفوري حركة نقدية بعملة صريحة؛ سطر الوعاء يحمل عملته وسعره وأصله.
    const baseCurrency = await this.getBaseCurrency(tx);
    const payDate = input.paymentDate ?? expense.expense_date ?? businessTodayKey();
    const payFx = input.payNow
      ? await this.resolveExpenseCurrency(tx, {
          currencyCode: input.currencyCode ?? null,
          exchangeRate: input.exchangeRate ?? null,
          date: payDate,
          context: "السداد الفوري للمصروف",
        })
      : { currencyCode: baseCurrency, exchangeRate: 1, baseCurrencyCode: baseCurrency };
    if (input.payNow) {
      await this.assertVesselCurrency(tx, {
        currencyCode: payFx.currencyCode,
        cashboxId: input.cashboxId ?? null,
        bankAccountId: input.bankAccountId ?? null,
      });
    }
    const payOriginal =
      payFx.currencyCode === baseCurrency
        ? total
        : await new CurrencyPrecision(tx).round(total / payFx.exchangeRate, payFx.currencyCode);
    if (input.payNow && total > 0) {
      await this.assertExpenseVesselBalance(tx, session, {
        cashboxId: input.cashboxId ?? null,
        bankAccountId: input.bankAccountId ?? null,
        accountCode: creditAccount,
        currencyCode: payFx.currencyCode,
        amount: payOriginal,
        context: `السداد الفوري لمصروف ${expense.entry_number}`,
        entryId: input.entryId,
      });
    }

    const lines: Array<{
      account_code: string;
      debit?: number;
      credit?: number;
      memo?: string | null;
      partner_type?: string | null;
      partner_id?: string | null;
      currency_code?: string | null;
      exchange_rate?: number | null;
      original_debit?: number | null;
      original_credit?: number | null;
    }> = [];
    const debitBreakdown = await this.expensesRepo.getExpenseDebitBreakdown(tx, input.entryId);
    if (debitBreakdown.length > 0) {
      for (const row of debitBreakdown) {
        lines.push({
          account_code: row.accountCode,
          debit: round2(row.netAmount),
          memo: `مصروف ${expense.entry_number}`,
        });
      }
    } else if (net > 0) {
      lines.push({ account_code: "5411", debit: net, memo: `مصروف ${expense.entry_number}` });
    }
    if (tax > 0) {
      if (expense.tax_recoverable) {
        // ضريبة قابلة للاسترداد ⇒ أصل ضريبي 1316.
        lines.push({
          account_code: "1316",
          debit: tax,
          memo: `ضريبة مدخلات مصروف ${expense.entry_number}`,
        });
      } else {
        // ضريبة غير قابلة للاسترداد ⇒ تُرسمل في تكلفة المصروف نفسه (IAS 2 / مبدأ التكلفة).
        // كان يُقيّدها 1316 دائمًا فيتضخم أصل ضريبي غير مسترد ويُنقص المصروف الفعلي.
        const firstDebit = lines.find((l) => (l.debit ?? 0) > 0);
        if (firstDebit) {
          firstDebit.debit = round2((firstDebit.debit ?? 0) + tax);
          firstDebit.memo = `${firstDebit.memo ?? ""} + ضريبة غير مستردة`;
        } else {
          lines.push({
            account_code: "5411",
            debit: tax,
            memo: `ضريبة غير مستردة مصروف ${expense.entry_number}`,
          });
        }
      }
    }
    const expenseCurrency = (expense.currency_code ?? "").trim().toUpperCase() || baseCurrency;
    const expenseRateRaw = Number(expense.exchange_rate ?? 1);
    const expenseRate = expenseRateRaw > 0 ? expenseRateRaw : 1;
    const expenseOriginalTotal =
      expense.original_total != null && Number(expense.original_total) > 0
        ? Number(expense.original_total)
        : expenseCurrency === baseCurrency
          ? total
          : await new CurrencyPrecision(tx).round(total / expenseRate, expenseCurrency);

    const creditCurrency = input.payNow ? payFx.currencyCode : expenseCurrency;
    const creditRate = input.payNow ? payFx.exchangeRate : expenseRate;
    const creditOriginal = input.payNow ? payOriginal : expenseOriginalTotal;

    for (const l of lines) {
      l.currency_code = baseCurrency;
      l.exchange_rate = 1;
      l.original_debit = l.debit ?? 0;
    }
    lines.push({
      account_code: creditAccount,
      credit: total,
      memo: `استحقاق مصروف ${expense.entry_number}`,
      ...(!input.payNow && isSupplierExpense
        ? { partner_type: "supplier", partner_id: expense.supplier_id }
        : {}),
      currency_code: creditCurrency,
      exchange_rate: creditRate,
      original_credit: creditOriginal,
    });

    const todayStr = businessTodayKey();
    // تاريخ الترحيل يعتمد تاريخ المصروف (الاستحقاق) لا تاريخ الدفع؛
    // فالمصروف المستحق يُسجَّل في شهره المحاسبي الصحيح.
    const entryDate = expense.expense_date || input.paymentDate || todayStr;
    const { entryId: journalEntryId } = await this.accountingService.createJournalEntryInner(
      tx,
      session,
      {
        memo: `ترحيل مصروف ${expense.entry_number}`,
        entryDate,
        sourceType: "expense_entry",
        sourceId: input.entryId,
        isSystem: true,
        currencyCode: baseCurrency,
        exchangeRate: 1,
        lines,
      },
    );

    // B5: السداد الفوري يترك أثرًا فعليًا — صف في expense_payments
    // (المُشغّل tg_expense_payments_sync_entry يحدّث paid_amount/الحالة تلقائيًا).
    if (input.payNow && total > 0) {
      await this.expensesRepo.insertExpensePayment(tx, {
        entryId: input.entryId,
        amount: total,
        paymentDate: input.paymentDate ?? todayStr,
        paymentMethod: input.paymentMethod ?? (input.bankAccountId ? "bank_transfer" : "cash"),
        // الإصلاح: حفظ هوية طريقة الدفع والمرجع (كانا null دائمًا).
        paymentMethodId: input.paymentMethodId ?? null,
        cashboxId: input.cashboxId ?? null,
        bankAccountId: input.bankAccountId ?? null,
        referenceNo: input.referenceNo ?? null,
        notes: "سداد فوري عند الترحيل",
        currencyCode: payFx.currencyCode,
        exchangeRate: payFx.exchangeRate,
        originalAmount: payOriginal,
        createdBy: session.userId,
      });
      await this.expensesRepo.logExpenseAction(tx, {
        entryId: input.entryId,
        action: "payment",
        actorId: session.userId,
        fromStatus: "POSTED",
        notes: `سداد فوري بمبلغ ‎${total.toFixed(2)} عند الترحيل`,
      });
    } else if (!input.payNow && isSupplierExpense && expense.supplier_id && total > 0) {
      // H-06: كتابة الالتزام في دفتر المورد ليطابق رصيد 2111 في الأستاذ العام
      if (typeof this.expensesRepo.writeSupplierLedger === "function") {
        await this.expensesRepo.writeSupplierLedger(tx, {
          supplierId: expense.supplier_id,
          entryType: "EXPENSE",
          side: "CREDIT",
          amount: total,
          referenceType: "expense_entry",
          referenceId: input.entryId,
          sourceKey: `EXP-${input.entryId}`,
          dueDate: expense.due_date ?? null,
          occurredAt: entryDate,
          note: `مصروف مستحق ${expense.entry_number}`,
          actorId: session.userId,
        });
      }
    }

    return { ok: true, journalEntryId };
  }

  /** Y5: العملة الأساسية من company_settings.currency — بلا افتراض YER صامت. */
  private async getBaseCurrency(tx: any): Promise<string> {
    return readBaseCurrency(tx);
  }

  /**
   * يحل عملة السداد وسعر الصرف إلى العملة الأساسية (نفس منطق الخزينة).
   * - Y8: العملة إلزامية صراحةً — السداد حركة نقدية والصندوق متعدد العملات.
   * - إن كانت العملة = الأساسية: سعر 1.
   * - وإلا: السعر يُحلّ من exchange_rates (المُرسل يجب أن يطابقه).
   */
  private async resolveExpenseCurrency(
    tx: any,
    input: {
      currencyCode?: string | null;
      exchangeRate?: number | null;
      date: string;
      context: string;
    },
  ): Promise<{ currencyCode: string; exchangeRate: number; baseCurrencyCode: string }> {
    const baseCurrency = await this.getBaseCurrency(tx);
    const requested = requireExplicitCurrency(input.currencyCode, input.context);
    if (requested === baseCurrency) {
      return { currencyCode: baseCurrency, exchangeRate: 1, baseCurrencyCode: baseCurrency };
    }
    const resolved = await resolveDocumentCurrency({
      requestedCurrency: requested,
      requestedRate: input.exchangeRate ?? null,
      partyDefaultCurrency: null,
      baseCurrency,
      date: input.date,
      rateResolver: (from, to, date) =>
        this.currencyService.resolveRateInner(tx, from, to, date, null).then((r) => r.rate),
    });
    return {
      currencyCode: resolved.currencyCode,
      exchangeRate: resolved.exchangeRate,
      baseCurrencyCode: baseCurrency,
    };
  }

  /** Y7: يمنع/يحذّر من صرف مصروف يتجاوز رصيد الوعاء بعملة السداد. */
  private async assertExpenseVesselBalance(
    tx: any,
    session: ServerSession,
    o: {
      cashboxId?: string | null;
      bankAccountId?: string | null;
      accountCode: string;
      currencyCode: string;
      amount: number;
      context: string;
      entryId: string;
    },
  ): Promise<void> {
    await assertSufficientVesselBalance(tx, o, async (w) => {
      await this.expensesRepo.logExpenseAction(tx, {
        entryId: o.entryId,
        action: "payment",
        actorId: session.userId,
        fromStatus: null,
        notes: `تحذير رصيد: ${w.message}`,
      });
    });
  }

  /** جميع الأوعية (صناديق، بنوك، ومحافظ إلكترونية) متعددة العملات ولا تفرض عملة ثابتة. */
  private async getVesselCurrency(
    _tx: any,
    _o: { cashboxId?: string | null; bankAccountId?: string | null },
  ): Promise<string | null> {
    return null;
  }

  private async assertVesselCurrency(
    _tx: any,
    _args: { currencyCode: string; cashboxId?: string | null; bankAccountId?: string | null },
  ): Promise<void> {
    return;
  }

  async recordExpensePayment(
    session: ServerSession,
    input: RecordExpensePaymentDto,
  ): Promise<{ paymentId: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      const isOwner = await this.identityRepo.hasRole(tx, session.userId, "owner");
      const isManager = await this.identityRepo.hasRole(tx, session.userId, "manager");
      const isAccountant = await this.identityRepo.hasRole(tx, session.userId, "accountant");
      if (!isOwner && !isManager && !isAccountant) {
        throw new AuthorizationError("سداد المصروفات مقتصر على المالك أو المدير أو المحاسب");
      }

      const expense = await this.expensesRepo.lockExpenseById(tx, input.entryId);
      if (!expense) throw new NotFoundError("expense entry", input.entryId);
      if (expense.status !== "POSTED" && expense.status !== "PARTIALLY_PAID") {
        throw new BusinessRuleError("لا يمكن سداد مصروف غير مرحل");
      }

      const total = round2(Number(expense.total_amount));
      const alreadyPaid = round2(Number(expense.paid_amount));
      const remaining = round2(total - alreadyPaid);

      const todayStr = businessTodayKey();
      const paymentDate = input.paymentDate ?? todayStr;

      // دعم العملات: حل العملة/السعر إلى العملة الأساسية + التحقق من عملة الوعاء
      const currency = await this.resolveExpenseCurrency(tx, {
        currencyCode: input.currencyCode ?? null,
        exchangeRate: input.exchangeRate ?? null,
        date: paymentDate,
        context: "سداد المصروف",
      });
      await this.assertVesselCurrency(tx, {
        currencyCode: currency.currencyCode,
        cashboxId: input.cashboxId ?? null,
        bankAccountId: input.bankAccountId ?? null,
      });
      const prec = new CurrencyPrecision(tx);
      const originalAmount = await prec.round(input.amount, currency.currencyCode);
      const amountInBase = round2(originalAmount * currency.exchangeRate);
      // المتبقي بالأساسي؛ فالمقارنة بمقابل السداد بالأساسي لا بمبلغه بعملته.
      if (amountInBase > remaining + 0.005) {
        throw new BusinessRuleError(
          `مبلغ السداد (‎${originalAmount} ${currency.currencyCode} = ${amountInBase.toFixed(2)} ${currency.baseCurrencyCode}) يتجاوز المتبقي (‎${remaining.toFixed(2)}) من إجمالي المصروف (‎${total.toFixed(2)})`,
        );
      }

      const paymentId = await this.expensesRepo.insertExpensePayment(tx, {
        entryId: input.entryId,
        amount: amountInBase,
        paymentDate,
        paymentMethod: input.paymentMethod,
        paymentMethodId: input.paymentMethodId ?? null,
        cashboxId: input.cashboxId ?? null,
        bankAccountId: input.bankAccountId ?? null,
        referenceNo: input.referenceNo ?? null,
        notes: input.note ?? null,
        currencyCode: currency.currencyCode,
        exchangeRate: currency.exchangeRate,
        originalAmount,
        createdBy: session.userId,
      });

      if (
        expense.payee_type === "SUPPLIER" &&
        expense.supplier_id &&
        typeof this.expensesRepo.writeSupplierLedger === "function"
      ) {
        await this.expensesRepo.writeSupplierLedger(tx, {
          supplierId: expense.supplier_id,
          entryType: "EXPENSE_PAYMENT",
          side: "DEBIT",
          amount: amountInBase,
          referenceType: "expense_payment",
          referenceId: paymentId,
          sourceKey: `EXPPAY-${paymentId}`,
          occurredAt: paymentDate,
          note: `سداد مصروف ${expense.entry_number}`,
          actorId: session.userId,
        });
      }

      // توثيق حدث السداد في دورة المصروف (عقد القاعدة: expense_log_action)
      await this.expensesRepo.logExpenseAction(tx, {
        entryId: input.entryId,
        action: "payment",
        actorId: session.userId,
        fromStatus: expense.status,
        notes:
          input.note?.trim() || `سداد بمبلغ ‎${originalAmount.toFixed(2)} ${currency.currencyCode}`,
      });

      // قيد تسوية السداد: Dr ذمم موردين 2111 (للمورد) أو مصروفات مستحقة 2221 (لغير المورد) / Cr الوعاء المحلول
      const isSupplierExpense = expense.payee_type === "SUPPLIER" && Boolean(expense.supplier_id);
      const debitAccount = isSupplierExpense ? "2111" : "2221";
      const creditAccount = await this.expensesRepo.resolveVesselAccountCode(tx, {
        paymentMethodId: input.paymentMethodId,
        bankAccountId: input.bankAccountId,
        cashboxId: input.cashboxId,
      });
      // Y7: لا يُصرف من الوعاء أكثر من رصيده بعملة السداد.
      await this.assertExpenseVesselBalance(tx, session, {
        cashboxId: input.cashboxId ?? null,
        bankAccountId: input.bankAccountId ?? null,
        accountCode: creditAccount,
        currencyCode: currency.currencyCode,
        amount: originalAmount,
        context: `سداد مصروف ${expense.entry_number}`,
        entryId: input.entryId,
      });
      // H-3: عند سداد مصروف بعملة أجنبية بسعر صرف مختلف عن سعر الاستحقاق، يُسجّل فرق الصرف المحقق (4913/5711).
      const expenseCurrency =
        (expense.currency_code ?? "").trim().toUpperCase() || currency.baseCurrencyCode;
      const expenseRateRaw = Number(expense.exchange_rate ?? 1);
      const expenseRate = expenseRateRaw > 0 ? expenseRateRaw : 1;
      const sameForeignCurrency =
        expenseCurrency !== currency.baseCurrencyCode &&
        currency.currencyCode === expenseCurrency &&
        Math.abs(currency.exchangeRate - expenseRate) > 1e-6;
      const settledBookBase = sameForeignCurrency
        ? round2(originalAmount * expenseRate)
        : amountInBase;
      const fxDiff = sameForeignCurrency ? round2(settledBookBase - amountInBase) : 0;

      const journalLines: Array<{
        account_code: string;
        debit?: number;
        credit?: number;
        memo: string;
        partner_type?: string | null;
        partner_id?: string | null;
        currency_code: string;
        exchange_rate: number;
        original_debit?: number;
        original_credit?: number;
      }> = [
        {
          account_code: debitAccount,
          debit: settledBookBase,
          memo: `سداد ذمة مصروف ${expense.entry_number}`,
          ...(isSupplierExpense
            ? { partner_type: "supplier", partner_id: expense.supplier_id }
            : {}),
          currency_code: sameForeignCurrency ? expenseCurrency : currency.baseCurrencyCode,
          exchange_rate: sameForeignCurrency ? expenseRate : 1,
          original_debit: sameForeignCurrency ? originalAmount : settledBookBase,
        },
        {
          account_code: creditAccount,
          credit: amountInBase,
          memo: `صرف لسداد مصروف ${expense.entry_number}`,
          currency_code: currency.currencyCode,
          exchange_rate: currency.exchangeRate,
          original_credit: originalAmount,
        },
      ];
      if (fxDiff > 0) {
        // انخفضت القيمة الأساسية للالتزام عند السداد => ربح فرق عملة محقق (4913 دائن)
        journalLines.push({
          account_code: "4913",
          credit: fxDiff,
          memo: `ربح فرق عملة محقق — سداد مصروف ${expense.entry_number}`,
          currency_code: currency.baseCurrencyCode,
          exchange_rate: 1,
          original_credit: fxDiff,
        });
      } else if (fxDiff < 0) {
        // ارتفعت القيمة الأساسية للالتزام عند السداد => خسارة فرق عملة محققة (5711 مدين)
        journalLines.push({
          account_code: "5711",
          debit: Math.abs(fxDiff),
          memo: `خسارة فرق عملة محققة — سداد مصروف ${expense.entry_number}`,
          currency_code: currency.baseCurrencyCode,
          exchange_rate: 1,
          original_debit: Math.abs(fxDiff),
        });
      }

      // Y3: الذمة تُطفأ بقيمتها الدفترية، والوعاء يُخصم بعملة السداد وسعره ومبلغه الأصلي.
      await this.accountingService.createJournalEntryInner(tx, session, {
        memo: `سداد مصروف ${expense.entry_number}`,
        entryDate: paymentDate,
        sourceType: "expense_payment",
        sourceId: paymentId,
        isSystem: true,
        currencyCode: currency.baseCurrencyCode,
        exchangeRate: 1,
        lines: journalLines,
      });

      return { paymentId };
    });
  }

  /**
   * تعديل مسودة/مرفوض. الحقول المالية تُعاد حسابها من السطور.
   * لا يُقبل على مستند مرحّل (له قيد) ولا مُعتمد.
   */
  async updateExpense(
    session: ServerSession,
    input: UpdateExpenseDto,
  ): Promise<{ entryId: string; totalAmount: number; version: number }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertStaff(session, tx);
      const expense = await this.expensesRepo.lockExpenseById(tx, input.entryId);
      if (!expense) throw new NotFoundError("expense entry", input.entryId);
      if (expense.status !== "DRAFT" && expense.status !== "REJECTED") {
        throw new BusinessRuleError(`لا يمكن تعديل المصروف في حالة: ${expense.status}`);
      }

      const computed = computeExpenseLines(input.lines);

      await this.expensesRepo.updateExpenseHeader(tx, input.entryId, {
        expenseDate: input.expenseDate ?? null,
        dueDate: input.dueDate ?? null,
        supplierId: input.supplierId ?? null,
        employeeId: input.employeeId ?? null,
        warehouseId: input.warehouseId ?? null,
        costCenterId: input.costCenterId ?? null,
        projectId: input.projectId ?? null,
        description: input.description ?? null,
        note: input.note ?? null,
        supplierInvoiceNumber: input.supplierInvoiceNumber ?? null,
        entryType: input.entryType ?? null,
        payeeType: input.payeeType ?? null,
        payeeName: input.payeeName ?? null,
      });
      await this.expensesRepo.deleteExpenseLines(tx, input.entryId);
      await this.insertComputedLines(tx, input.entryId, computed);
      // الضريبة مشتقة من سطور المصروف (expense_lines.tax_amount) في lockExpenseById؛
      // لذلك إعادة كتابة السطور أعلاه تحدّثها تلقائيًا. نحدّث الإجمالي فقط
      // (لا يوجد عمود tax_amount في expense_entries).
      await tx.query(
        "UPDATE public.expense_entries SET total_amount = $2::numeric WHERE id = $1::uuid",
        [input.entryId, String(computed.totalAmount)],
      );

      const version = await this.expensesRepo.updateExpenseStatusVersioned(
        tx,
        input.entryId,
        expense.status, // لا تغيير حالة — مجرد زيادة إصدار
        input.expectedVersion ?? null,
      );
      await this.expensesRepo.logExpenseAction(tx, {
        entryId: input.entryId,
        action: "updated",
        actorId: session.userId,
        fromStatus: expense.status,
        toStatus: expense.status,
      });
      return { entryId: input.entryId, totalAmount: computed.totalAmount, version };
    });
  }

  /** إقفال مصروف مسدد بالكامل — لا يغيّر القيد ولا ينشئ حركة نقدية. */
  async closeExpense(
    session: ServerSession,
    input: CloseExpenseDto,
  ): Promise<{ entryId: string; status: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      const isOwner = await this.identityRepo.hasRole(tx, session.userId, "owner");
      const isManager = await this.identityRepo.hasRole(tx, session.userId, "manager");
      if (!isOwner && !isManager) {
        throw new AuthorizationError("إقفال المصروفات مقتصر على المالك أو المدير");
      }
      const expense = await this.expensesRepo.lockExpenseById(tx, input.entryId);
      if (!expense) throw new NotFoundError("expense entry", input.entryId);
      if (expense.status !== "PAID") {
        throw new BusinessRuleError(
          `لا يمكن إقفال مصروف غير مسدد بالكامل (الحالة: ${expense.status})`,
        );
      }
      await this.expensesRepo.updateExpenseStatus(tx, input.entryId, "CLOSED");
      await this.expensesRepo.logExpenseAction(tx, {
        entryId: input.entryId,
        action: "closed",
        actorId: session.userId,
        fromStatus: "PAID",
        toStatus: "CLOSED",
      });
      return { entryId: input.entryId, status: "CLOSED" };
    });
  }

  /**
   * إلغاء المصروف — هذه ليست «رفضًا». كانت الواجهة تستدعي /decide(approve=false)
   * للإلغاء، فيُسجل المستند REJECTED بدل CANCELLED ويَظهر في تقرير الرفض.
   */
  async cancelExpense(
    session: ServerSession,
    input: CancelExpenseDto,
  ): Promise<{ entryId: string; status: string; version: number }> {
    return this.txRunner.withTransaction(async (tx) => {
      const isOwner = await this.identityRepo.hasRole(tx, session.userId, "owner");
      const isManager = await this.identityRepo.hasRole(tx, session.userId, "manager");
      const isAccountant = await this.identityRepo.hasRole(tx, session.userId, "accountant");
      if (!isOwner && !isManager && !isAccountant) {
        throw new AuthorizationError("إلغاء المصروفات مقتصر على المالك أو المدير أو المحاسب");
      }
      const expense = await this.expensesRepo.lockExpenseById(tx, input.entryId);
      if (!expense) throw new NotFoundError("expense entry", input.entryId);

      const cancellable = ["DRAFT", "SUBMITTED", "APPROVED", "REJECTED"];
      if (!cancellable.includes(expense.status)) {
        const hint = (await this.expensesRepo.hasPostedJournal(tx, input.entryId))
          ? " المصروف مرحّل ولديه قيد — استخدم «العكس» بدل الإلغاء."
          : "";
        throw new BusinessRuleError(`لا يمكن إلغاء مصروف في حالة: ${expense.status}.${hint}`);
      }

      const version = await this.expensesRepo.updateExpenseStatusVersioned(
        tx,
        input.entryId,
        "CANCELLED",
        input.expectedVersion ?? null,
      );
      await tx.query(
        "UPDATE public.expense_entries SET cancel_reason = $2, cancelled_at = now() WHERE id = $1::uuid",
        [input.entryId, input.reason],
      );
      await this.expensesRepo.logExpenseAction(tx, {
        entryId: input.entryId,
        action: "cancelled",
        actorId: session.userId,
        fromStatus: expense.status,
        toStatus: "CANCELLED",
        notes: input.reason,
      });
      return { entryId: input.entryId, status: "CANCELLED", version };
    });
  }

  /**
   * عكس مصروف مرحّل: ينشئ قيد عكسي عبر خدمة المحاسبة (وليس RPC قديم غير موجود).
   * يحفظ النسخة الأصلية كما هي ويضيف مستندًا معاكسًا.
   */
  async reverseExpense(
    session: ServerSession,
    input: ReverseExpenseDto,
  ): Promise<{ entryId: string; status: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      const isOwner = await this.identityRepo.hasRole(tx, session.userId, "owner");
      const isManager = await this.identityRepo.hasRole(tx, session.userId, "manager");
      const isAccountant = await this.identityRepo.hasRole(tx, session.userId, "accountant");
      if (!isOwner && !isManager && !isAccountant) {
        throw new AuthorizationError("عكس المصروفات مقتصر على المالك أو المدير أو المحاسب");
      }
      const expense = await this.expensesRepo.lockExpenseById(tx, input.entryId);
      if (!expense) throw new NotFoundError("expense entry", input.entryId);
      if (expense.status !== "POSTED" && expense.status !== "PARTIALLY_PAID") {
        throw new BusinessRuleError(`يمكن عكس المصروف المرحّل فقط (الحالة: ${expense.status})`);
      }
      const total = round2(Number(expense.total_amount));
      const paid = round2(Number(expense.paid_amount));
      if (paid > 0) {
        throw new BusinessRuleError(
          "لا يمكن عكس مصروف تم سداد جزء منه — اعكس الدفعات أولًا ثم اعكس المصروف.",
        );
      }

      const isSupplierExpense = expense.payee_type === "SUPPLIER" && Boolean(expense.supplier_id);

      // عكس القيد الأصلي نفسه (يعكس حساباته الفعلية — بما فيها الوعاء الصحيح
      // والضريبة المستردة وغير المستردة — ويعلّم القيد الأصلي REVERSED).
      const postedJournal = await this.expensesRepo.findPostedExpenseJournal(tx, input.entryId);
      if (postedJournal) {
        await this.accountingService.reverseJournalEntryInner(tx, session, {
          entryId: postedJournal.id,
          reason: `عكس مصروف ${expense.entry_number}${input.reason ? ` — ${input.reason}` : ""}`,
          reversalDate: postedJournal.entry_date,
        });
      } else {
        // احتياطي للمستندات القديمة التي لا تحمل قيدًا مرحّلًا مطابقًا.
        const tax = round2(Number(expense.tax_amount));
        const net = round2(total - tax);
        const lines: Array<{
          account_code: string;
          debit?: number;
          credit?: number;
          memo?: string;
          partner_type?: string | null;
          partner_id?: string | null;
        }> = [];
        const debitBreakdown = await this.expensesRepo.getExpenseDebitBreakdown(tx, input.entryId);
        if (debitBreakdown.length > 0) {
          for (const row of debitBreakdown) {
            lines.push({
              account_code: row.accountCode,
              credit: round2(row.netAmount),
              memo: `عكس مصروف ${expense.entry_number}`,
            });
          }
        } else if (net > 0) {
          lines.push({
            account_code: "5411",
            credit: net,
            memo: `عكس مصروف ${expense.entry_number}`,
          });
        }
        if (tax > 0) {
          if (expense.tax_recoverable) {
            lines.push({
              account_code: "1316",
              credit: tax,
              memo: `عكس ضريبة مدخلات ${expense.entry_number}`,
            });
          } else {
            const firstCredit = lines.find((l) => (l.credit ?? 0) > 0);
            if (firstCredit) {
              firstCredit.credit = round2((firstCredit.credit ?? 0) + tax);
              firstCredit.memo = `${firstCredit.memo ?? ""} + ضريبة غير مستردة`;
            } else {
              lines.push({
                account_code: "5411",
                credit: tax,
                memo: `عكس ضريبة غير مستردة ${expense.entry_number}`,
              });
            }
          }
        }
        lines.push({
          account_code: isSupplierExpense ? "2111" : "2221",
          debit: total,
          memo: `عكس استحقاق مصروف ${expense.entry_number}`,
          ...(isSupplierExpense
            ? { partner_type: "supplier", partner_id: expense.supplier_id }
            : {}),
        });

        await this.accountingService.createJournalEntryInner(tx, session, {
          memo: `عكس مصروف ${expense.entry_number}${input.reason ? ` — ${input.reason}` : ""}`,
          entryDate: businessTodayKey(),
          sourceType: "expense_reversal",
          sourceId: input.entryId,
          isSystem: true,
          lines,
        });
      }

      // H-06: عكس قيد دفتر المورد ليطابق عكس 2111 في الأستاذ العام
      if (
        isSupplierExpense &&
        expense.supplier_id &&
        total > 0 &&
        typeof this.expensesRepo.writeSupplierLedger === "function"
      ) {
        await this.expensesRepo.writeSupplierLedger(tx, {
          supplierId: expense.supplier_id,
          entryType: "EXPENSE_REVERSAL",
          side: "DEBIT",
          amount: total,
          referenceType: "expense_entry",
          referenceId: input.entryId,
          sourceKey: `EXPREV-${input.entryId}`,
          occurredAt: businessTodayKey(),
          note: `عكس مصروف ${expense.entry_number}${input.reason ? ` — ${input.reason}` : ""}`,
          actorId: session.userId,
        });
      }

      await this.expensesRepo.updateExpenseStatus(tx, input.entryId, "REVERSED");
      await this.expensesRepo.logExpenseAction(tx, {
        entryId: input.entryId,
        action: "reversed",
        actorId: session.userId,
        fromStatus: expense.status,
        toStatus: "REVERSED",
        notes: input.reason ?? null,
      });
      return { entryId: input.entryId, status: "REVERSED" };
    });
  }
}
