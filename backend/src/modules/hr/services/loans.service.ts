import { Injectable } from "@nestjs/common";
import { TransactionRunner } from "../../../core/database/transaction-runner";
import { ServerSession } from "../../../core/auth/session-context";
import {
  BusinessRuleError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from "../../../core/errors/domain-error";
import { AccountingService } from "../../accounting/services/accounting.service";
import { HrAuthService } from "./hr-auth.service";
import { LoansRepository } from "../infrastructure/loans.repository";
import { PayrollAccountingRepository } from "../infrastructure/payroll-accounting.repository";
import { buildLoanDisbursementJournalLines, round2 } from "../domain/payroll.posting";
import { buildLoanSchedule, validateLoanInput } from "../domain/loan.rules";
import { CreateLoanDto, DisburseLoanDto, LoanActionDto, LoanListDto } from "../dto/loans.dto";

/**
 * القروض والسلف — المرحلة 7.
 *
 * دورة الحياة: DRAFT → (صرف) ACTIVE → (سداد كامل) SETTLED.
 * الصرف يُنشئ قيد P-05 (مدين 1232 / دائن النقدية) عبر AccountingService.
 * الاسترداد يحدث داخل تشغيل الرواتب (لا قيد منفصل — دائن 1232 في P-01).
 */
@Injectable()
export class LoansService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly repo: LoansRepository,
    private readonly postingRepo: PayrollAccountingRepository,
    private readonly accounting: AccountingService,
    private readonly hrAuth: HrAuthService,
  ) {}

  async list(session: ServerSession, filters: LoanListDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.loan.manage");
      const loans = await this.repo.listLoans(tx, {
        status: filters.status,
        employeeId: filters.employee_id,
        limit: filters.limit ?? 100,
      });
      return { loans };
    });
  }

  async detail(session: ServerSession, id: string) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.loan.manage");
      const loan = await this.repo.getLoan(tx, id);
      const installments = await this.repo.listInstallments(tx, id);
      return { loan, installments };
    });
  }

  async create(session: ServerSession, input: CreateLoanDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.loan.manage");

      const problem = validateLoanInput({
        principal: input.principal,
        installmentsCount: input.installments_count,
        installmentAmount: input.installment_amount ?? 0,
      });
      if (problem) throw new ValidationError(problem);

      const { rows } = await tx.query<{ id: string; full_name_ar: string; status: string }>(
        `SELECT id, full_name_ar, status::text AS status FROM public.hr_employees WHERE id = $1::uuid`,
        [input.employee_id],
      );
      const employee = rows[0];
      if (!employee) throw new NotFoundError("hr_employee", input.employee_id);
      if (employee.status !== "ACTIVE") {
        throw new BusinessRuleError("لا يمكن إنشاء قرض لموظف غير نشط");
      }

      const loanNumber = await this.repo.nextLoanNumber(tx, input.kind, {
        voucherKind: input.voucher_kind ?? null,
        documentDate: input.document_date ?? null,
      });
      const principal = round2(input.principal);
      const loanId = await this.repo.insertLoan(tx, session.userId, {
        loan_number: loanNumber,
        employee_id: input.employee_id,
        kind: input.kind,
        principal,
        outstanding: principal,
        installment_amount: round2(input.installment_amount ?? 0),
        installments_count: input.installments_count,
        start_period_id: input.start_period_id ?? null,
        reason: input.reason?.trim() || null,
        notes: input.notes?.trim() || null,
      });

      const schedule = buildLoanSchedule({
        principal,
        installmentsCount: input.installments_count,
        installmentAmount: input.installment_amount ?? 0,
      });
      await this.repo.insertInstallments(tx, loanId, schedule, input.start_period_id ?? null);

      await tx.query(
        `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
         VALUES ($1::uuid, 'hr.loan.created', 'hr_loan', $2::uuid, $3::jsonb)`,
        [
          session.userId,
          loanId,
          JSON.stringify({ loan_number: loanNumber, principal, installments: schedule.length }),
        ],
      );

      return { ok: true as const, id: loanId, loanNumber };
    });
  }

  /** الصرف P-05: مدين 1232 (أصل) / دائن النقدية — ثم ACTIVE. */
  async disburse(session: ServerSession, input: DisburseLoanDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.loan.manage");

      const loan = await this.repo.getLoan(tx, input.id);
      if (loan.status === "ACTIVE") {
        if (loan.disbursement_entry_id) {
          return {
            ok: true as const,
            alreadyDisbursed: true,
            loanId: loan.id,
            journalEntryId: loan.disbursement_entry_id,
          };
        }
        throw new ConflictError("القرض نشط لكن بلا قيد صرف — حالة غير متسقة");
      }
      if (loan.status !== "DRAFT") {
        throw new ConflictError(`لا يمكن صرف قرض في الحالة ${loan.status}`);
      }

      const { roles } = await this.postingRepo.resolveMapping(tx);
      const paymentAccount = input.payment_account_code;
      const { rows: acc } = await tx.query<{ is_active: boolean; is_postable: boolean }>(
        `SELECT is_active, is_postable FROM public.accounts WHERE code = $1`,
        [paymentAccount],
      );
      if (!acc[0]) throw new ValidationError(`حساب الدفع ${paymentAccount} غير موجود`);
      if (!acc[0].is_active) throw new ValidationError(`حساب الدفع ${paymentAccount} غير نشط`);
      if (!acc[0].is_postable) {
        throw new ValidationError(`حساب الدفع ${paymentAccount} تجميعي غير قابل للترحيل`);
      }

      const built = buildLoanDisbursementJournalLines({
        employeeId: loan.employee_id,
        employeeName: loan.employee_name,
        amount: loan.principal,
        loanAccount: roles.EMPLOYEE_LOAN,
        paymentAccount,
        reference: input.reference ?? null,
      });
      if (!built.balanced || built.lines.length < 2) {
        throw new BusinessRuleError("قيد صرف القرض غير متوازن");
      }

      const { entryId, entryNumber } = await this.accounting.createJournalEntryInner(tx, session, {
        memo: `صرف ${loan.kind === "ADVANCE" ? "سلفة" : "قرض"} ${loan.loan_number ?? ""} — ${loan.employee_name}`.trim(),
        entryDate: input.entry_date ?? null,
        sourceType: "hr_loan_disbursement",
        sourceId: loan.id,
        isSystem: true,
        lines: built.lines.map((l) => ({
          account_code: l.account_code,
          debit: l.debit,
          credit: l.credit,
          memo: l.memo,
          partner_type: l.partner_type,
          partner_id: l.partner_id,
          cost_center_id: l.cost_center_id,
        })),
      });

      await this.repo.activateLoan(tx, loan.id, entryId);
      await tx.query(
        `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
         VALUES ($1::uuid, 'hr.loan.disbursed', 'hr_loan', $2::uuid, $3::jsonb)`,
        [
          session.userId,
          loan.id,
          JSON.stringify({
            loan_number: loan.loan_number,
            amount: loan.principal,
            journal_entry_id: entryId,
          }),
        ],
      );

      return {
        ok: true as const,
        alreadyDisbursed: false,
        loanId: loan.id,
        journalEntryId: entryId,
        entryNumber,
      };
    });
  }

  async cancel(session: ServerSession, input: LoanActionDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.loan.manage");
      const loan = await this.repo.getLoan(tx, input.id);
      if (loan.status !== "DRAFT") {
        throw new ConflictError("لا يمكن إلغاء قرض صُرف — يجب تسويته أو معالجته محاسبياً");
      }
      await this.repo.cancelLoan(tx, loan.id);
      await tx.query(
        `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
         VALUES ($1::uuid, 'hr.loan.cancelled', 'hr_loan', $2::uuid, $3::jsonb)`,
        [session.userId, loan.id, JSON.stringify({ reason: input.reason ?? null })],
      );
      return { ok: true as const };
    });
  }
}
