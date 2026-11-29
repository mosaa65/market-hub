import { Injectable } from "@nestjs/common";
import { TransactionRunner } from "../../../core/database/transaction-runner";
import { businessTodayKey } from "../../../core/database/business-time";
import { ServerSession } from "../../../core/auth/session-context";
import {
  AuthorizationError,
  BusinessRuleError,
  NotFoundError,
  ValidationError,
} from "../../../core/errors/domain-error";
import { IdentityRepository } from "../../identity/infrastructure/identity.repository";
import { AccountingService } from "../../accounting/services/accounting.service";
import { ExpensesRepository } from "../infrastructure/expenses.repository";
import { round2 } from "../../sales/infrastructure/sales.repository";
import {
  CreateExpenseDto,
  SubmitExpenseDto,
  DecideExpenseDto,
  PostExpenseDto,
  RecordExpensePaymentDto,
} from "../dto/expenses.dto";

@Injectable()
export class ExpensesService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly expensesRepo: ExpensesRepository,
    private readonly identityRepo: IdentityRepository,
    private readonly accountingService: AccountingService,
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
  ): Promise<{ entryId: string; entryNumber: string; totalAmount: number }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertStaff(session, tx);

      let subtotal = 0;
      let totalTax = 0;
      const lines = input.lines.map((l) => {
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

      const totalAmount = round2(subtotal + totalTax);
      const entryNumber = await this.expensesRepo.nextExpenseNumber(tx);
      const todayStr = businessTodayKey();
      const expenseDate = input.expenseDate ?? todayStr;
      const initialStatus = input.submit ? "SUBMITTED" : "DRAFT";

      const entryId = await this.expensesRepo.insertExpenseEntry(tx, {
        entryNumber,
        expenseDate,
        dueDate: input.dueDate ?? null,
        status: initialStatus,
        supplierId: input.supplierId ?? null,
        employeeId: input.employeeId ?? null,
        warehouseId: input.warehouseId ?? null,
        costCenterId: input.costCenterId ?? null,
        projectId: input.projectId ?? null,
        description: input.description ?? null,
        note: input.note ?? null,
        totalAmount,
        taxAmount: totalTax,
        createdBy: session.userId,
      });

      for (const [i, line] of lines.entries()) {
        await this.expensesRepo.insertExpenseLine(tx, {
          entryId,
          lineNo: i + 1,
          netAmount: line.totalAmount - line.taxAmount,
          ...line,
        });
      }

      return { entryId, entryNumber, totalAmount, status: initialStatus, version: 1 };
    });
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
      return { ok: true };
    });
  }

  async decideExpense(session: ServerSession, input: DecideExpenseDto): Promise<{ ok: boolean; entryId: string; status: string; version: number }> {
    return this.txRunner.withTransaction(async (tx) => {
      const isOwner = await this.identityRepo.hasRole(tx, session.userId, "owner");
      const isManager = await this.identityRepo.hasRole(tx, session.userId, "manager");
      if (!isOwner && !isManager) {
        throw new AuthorizationError("اعتماد أو رفض المصروفات مقتصر على المدير أو المالك");
      }

      const expense = await this.expensesRepo.lockExpenseById(tx, input.entryId);
      if (!expense) throw new NotFoundError("expense entry", input.entryId);
      if (expense.status !== "SUBMITTED" && expense.status !== "DRAFT") {
        throw new BusinessRuleError(
          `المصروف ليس في حالة قابلة للاعتماد (الحالة: ${expense.status})`,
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
    });
  }

  async postExpense(
    session: ServerSession,
    input: PostExpenseDto,
  ): Promise<{ ok: boolean; journalEntryId: string }> {
    return this.txRunner.withTransaction(async (tx) => {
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
      const creditAccount = input.payNow
        ? await this.expensesRepo.resolveVesselAccountCode(tx, {
            paymentMethodId: input.paymentMethodId,
            bankAccountId: input.bankAccountId,
            cashboxId: input.cashboxId,
          })
        : "2111"; // ذمم موردين / دائنين

      const lines: Array<{
        account_code: string;
        debit?: number;
        credit?: number;
        memo?: string | null;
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
      if (tax > 0)
        lines.push({
          account_code: "1316",
          debit: tax,
          memo: `ضريبة مدخلات مصروف ${expense.entry_number}`,
        });
      lines.push({
        account_code: creditAccount,
        credit: total,
        memo: `استحقاق مصروف ${expense.entry_number}`,
      });

      const todayStr = businessTodayKey();
      const { entryId: journalEntryId } = await this.accountingService.createJournalEntryInner(
        tx,
        session,
        {
          memo: `ترحيل مصروف ${expense.entry_number}`,
          entryDate: input.paymentDate ?? todayStr,
          sourceType: "expense_entry",
          sourceId: input.entryId,
          isSystem: true,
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
          cashboxId: input.cashboxId ?? null,
          bankAccountId: input.bankAccountId ?? null,
          referenceNo: null,
          notes: "سداد فوري عند الترحيل",
          createdBy: session.userId,
        });
        await this.expensesRepo.logExpenseAction(tx, {
          entryId: input.entryId,
          action: "payment",
          actorId: session.userId,
          fromStatus: "POSTED",
          notes: `سداد فوري بمبلغ ‎${total.toFixed(2)} عند الترحيل`,
        });
      }

      return { ok: true, journalEntryId };
    });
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
      if (round2(input.amount) > remaining + 0.005) {
        throw new BusinessRuleError(
          `مبلغ السداد (‎${round2(input.amount).toFixed(2)}) يتجاوز المتبقي (‎${remaining.toFixed(2)}) من إجمالي المصروف (‎${total.toFixed(2)})`,
        );
      }

      const todayStr = businessTodayKey();
      const paymentDate = input.paymentDate ?? todayStr;

      const paymentId = await this.expensesRepo.insertExpensePayment(tx, {
        entryId: input.entryId,
        amount: input.amount,
        paymentDate,
        paymentMethod: input.paymentMethod,
        cashboxId: input.cashboxId ?? null,
        bankAccountId: input.bankAccountId ?? null,
        referenceNo: input.referenceNo ?? null,
        notes: input.note ?? null,
        createdBy: session.userId,
      });

      // توثيق حدث السداد في دورة المصروف (عقد القاعدة: expense_log_action)
      await this.expensesRepo.logExpenseAction(tx, {
        entryId: input.entryId,
        action: "payment",
        actorId: session.userId,
        fromStatus: expense.status,
        notes: input.note?.trim() || `سداد بمبلغ ‎${round2(input.amount).toFixed(2)}`,
      });

      // قيد تسوية السداد: Dr ذمم دائنة 2111 / Cr الوعاء المحلول
      const creditAccount = await this.expensesRepo.resolveVesselAccountCode(tx, {
        bankAccountId: input.bankAccountId,
        cashboxId: input.cashboxId,
      });
      await this.accountingService.createJournalEntryInner(tx, session, {
        memo: `سداد مصروف ${expense.entry_number}`,
        entryDate: paymentDate,
        sourceType: "expense_payment",
        sourceId: paymentId,
        isSystem: true,
        lines: [
          {
            account_code: "2111",
            debit: input.amount,
            memo: `سداد ذمة مصروف ${expense.entry_number}`,
          },
          {
            account_code: creditAccount,
            credit: input.amount,
            memo: `صرف لسداد مصروف ${expense.entry_number}`,
          },
        ],
      });

      return { paymentId };
    });
  }
}
