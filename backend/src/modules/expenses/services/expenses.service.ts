import { Injectable } from "@nestjs/common";
import { TransactionRunner } from "@/core/database/transaction-runner";
import { ServerSession } from "@/core/auth/session-context";
import {
  AuthorizationError,
  BusinessRuleError,
  NotFoundError,
  ValidationError,
} from "@/core/errors/domain-error";
import { IdentityRepository } from "@/modules/identity/infrastructure/identity.repository";
import { AccountingService } from "@/modules/accounting/services/accounting.service";
import { ExpensesRepository } from "../infrastructure/expenses.repository";
import { round2 } from "@/modules/sales/infrastructure/sales.repository";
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
      const todayStr = new Date().toISOString().slice(0, 10);
      const expenseDate = input.expenseDate ?? todayStr;
      const initialStatus = input.submit ? "PENDING_APPROVAL" : "DRAFT";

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

      for (const line of lines) {
        await this.expensesRepo.insertExpenseLine(tx, {
          entryId,
          ...line,
        });
      }

      return { entryId, entryNumber, totalAmount };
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

      await this.expensesRepo.updateExpenseStatus(tx, input.entryId, "PENDING_APPROVAL");
      return { ok: true };
    });
  }

  async decideExpense(session: ServerSession, input: DecideExpenseDto): Promise<{ ok: boolean }> {
    return this.txRunner.withTransaction(async (tx) => {
      const isOwner = await this.identityRepo.hasRole(tx, session.userId, "owner");
      const isManager = await this.identityRepo.hasRole(tx, session.userId, "manager");
      if (!isOwner && !isManager) {
        throw new AuthorizationError("اعتماد أو رفض المصروفات مقتصر على المدير أو المالك");
      }

      const expense = await this.expensesRepo.lockExpenseById(tx, input.entryId);
      if (!expense) throw new NotFoundError("expense entry", input.entryId);
      if (expense.status !== "PENDING_APPROVAL") {
        throw new BusinessRuleError(
          `المصروف ليس في حالة انتظار الاعتماد (الحالة: ${expense.status})`,
        );
      }

      const action = input.approve ? "approved" : "rejected";
      const newStatus = input.approve ? "APPROVED" : "REJECTED";

      await this.expensesRepo.insertExpenseApproval(tx, {
        entryId: input.entryId,
        action,
        decidedBy: session.userId,
        notes: input.reason ?? null,
      });

      await this.expensesRepo.updateExpenseStatus(tx, input.entryId, newStatus);
      return { ok: true };
    });
  }

  async postExpense(
    session: ServerSession,
    input: PostExpenseDto,
  ): Promise<{ ok: boolean; journalEntryId: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      const isOwner = await this.identityRepo.hasRole(tx, session.userId, "owner");
      const isAccountant = await this.identityRepo.hasRole(tx, session.userId, "accountant");
      if (!isOwner && !isAccountant) {
        throw new AuthorizationError("ترحيل المصروفات مقتصر على المالك أو المحاسب");
      }

      const expense = await this.expensesRepo.lockExpenseById(tx, input.entryId);
      if (!expense) throw new NotFoundError("expense entry", input.entryId);
      if (expense.status !== "APPROVED" && expense.status !== "DRAFT") {
        throw new BusinessRuleError(`لا يمكن ترحيل المصروف من حالة: ${expense.status}`);
      }

      await this.expensesRepo.updateExpenseStatus(tx, input.entryId, "POSTED");

      const total = Number(expense.total_amount);
      const tax = Number(expense.tax_amount);
      const net = round2(total - tax);

      // قيد اليومية: Dr مصاريف عمومية 5501 + Dr ضريبة مدخلات 1316 / Cr ذمم دائنة أو نقدية
      const creditAccount = input.payNow ? (input.bankAccountId ? "1102" : "1101") : "2111"; // ذمم موردين / دائنين

      const lines: Array<{
        account_code: string;
        debit?: number;
        credit?: number;
        memo?: string | null;
      }> = [];
      if (net > 0)
        lines.push({ account_code: "5501", debit: net, memo: `مصروف ${expense.entry_number}` });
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

      const todayStr = new Date().toISOString().slice(0, 10);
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

      return { ok: true, journalEntryId };
    });
  }

  async recordExpensePayment(
    session: ServerSession,
    input: RecordExpensePaymentDto,
  ): Promise<{ paymentId: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      const isOwner = await this.identityRepo.hasRole(tx, session.userId, "owner");
      const isAccountant = await this.identityRepo.hasRole(tx, session.userId, "accountant");
      if (!isOwner && !isAccountant) {
        throw new AuthorizationError("سداد المصروفات مقتصر على المالك أو المحاسب");
      }

      const expense = await this.expensesRepo.lockExpenseById(tx, input.entryId);
      if (!expense) throw new NotFoundError("expense entry", input.entryId);
      if (expense.status !== "POSTED") {
        throw new BusinessRuleError("لا يمكن سداد مصروف غير مرحل");
      }

      const todayStr = new Date().toISOString().slice(0, 10);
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

      // قيد تسوية السداد: Dr ذمم دائنة 2111 / Cr الصندوق أو البنك
      const creditAccount = input.bankAccountId ? "1102" : "1101";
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
