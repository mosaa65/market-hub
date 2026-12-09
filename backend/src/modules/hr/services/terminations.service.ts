import { Injectable } from "@nestjs/common";
import { TransactionRunner } from "../../../core/database/transaction-runner";
import { ServerSession } from "../../../core/auth/session-context";
import {
  BusinessRuleError,
  ConflictError,
  ValidationError,
} from "../../../core/errors/domain-error";
import { AccountingService } from "../../accounting/services/accounting.service";
import { HrAuthService } from "./hr-auth.service";
import { DocumentsAssetsService } from "./documents-assets.service";
import { TerminationsRepository } from "../infrastructure/terminations.repository";
import { PayrollAccountingRepository } from "../infrastructure/payroll-accounting.repository";
import { buildEosSettlementLines, round2 } from "../domain/payroll.posting";
import {
  computeEosBenefit,
  computeLeaveEncashment,
  computeSettlement,
  validateSettlement,
} from "../domain/termination.rules";
import {
  CreateTerminationDto,
  SettleTerminationDto,
  TerminationActionDto,
  TerminationListDto,
} from "../dto/terminations.dto";

/**
 * إنهاء الخدمة والتسوية النهائية — المرحلة 7.
 *
 * التسوية النهائية:
 *   راتب غير مدفوع + تسييل إجازات + مكافأة نهاية الخدمة − رصيد القروض.
 * التسوية تُنشئ قيد P-06 (مخصص 2227 → مستحقات 2229، والعجز على 5241)،
 * ثم تدفع صافي المستحق إلى الموظف (2229 مدين / نقدية دائن) — قيداً واحداً
 * قابلاً للعكس. الإنهاء يمنع التشغيلات اللاحقة (الموظف TERMINATED).
 */
@Injectable()
export class TerminationsService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly repo: TerminationsRepository,
    private readonly postingRepo: PayrollAccountingRepository,
    private readonly accounting: AccountingService,
    private readonly hrAuth: HrAuthService,
    private readonly assets: DocumentsAssetsService,
  ) {}

  async list(session: ServerSession, filters: TerminationListDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.termination.manage");
      return {
        terminations: await this.repo.list(tx, {
          status: filters.status,
          employeeId: filters.employee_id,
          limit: filters.limit ?? 100,
        }),
      };
    });
  }

  async detail(session: ServerSession, id: string) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.termination.manage");
      return { termination: await this.repo.get(tx, id) };
    });
  }

  /** معاينة التسوية قبل الحفظ (بلا كتابة). */
  async preview(session: ServerSession, employeeId: string, lastWorkingDay: string) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.termination.manage");
      const employee = await this.repo.employeeForTermination(tx, employeeId);
      const basic = await this.repo.activeContractBasic(tx, employeeId);
      const year = new Date(lastWorkingDay).getFullYear();
      const leaveDays = await this.repo.leaveBalanceDays(tx, employeeId, year);
      const loanOutstanding = await this.repo.loanOutstanding(tx, employeeId);

      const eosBenefit = computeEosBenefit({
        basicSalary: basic,
        hireDate: employee.hire_date,
        lastWorkingDay,
      });
      const leaveEncashment = computeLeaveEncashment({
        remainingDays: leaveDays,
        basicSalary: basic,
      });
      const settlement = computeSettlement({
        unpaidSalary: 0,
        leaveEncashment,
        eosBenefit,
        loanOutstanding,
        otherAmount: 0,
      });

      return {
        employee: {
          id: employee.id,
          employee_code: employee.employee_code,
          full_name_ar: employee.full_name_ar,
          hire_date: employee.hire_date,
          status: employee.status,
        },
        basicSalary: basic,
        leaveDays,
        loanOutstanding,
        eosBenefit,
        leaveEncashment,
        settlement,
      };
    });
  }

  async create(session: ServerSession, input: CreateTerminationDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.termination.manage");

      const employee = await this.repo.employeeForTermination(tx, input.employee_id);
      if (employee.status === "TERMINATED") {
        throw new ConflictError("الموظف مُنهى بالفعل");
      }
      if (input.last_working_day < employee.hire_date) {
        throw new ValidationError("تاريخ آخر يوم عمل يسبق تاريخ التعيين");
      }
      await this.assets.assertNoOutstandingAssets(tx, input.employee_id);

      const basic = await this.repo.activeContractBasic(tx, input.employee_id);
      const year = new Date(input.last_working_day).getFullYear();
      const leaveDays = await this.repo.leaveBalanceDays(tx, input.employee_id, year);
      const loanOutstanding = await this.repo.loanOutstanding(tx, input.employee_id);

      const eosBenefit = computeEosBenefit({
        basicSalary: basic,
        hireDate: employee.hire_date,
        lastWorkingDay: input.last_working_day,
      });
      const leaveEncashment = computeLeaveEncashment({
        remainingDays: leaveDays,
        basicSalary: basic,
      });
      const settlement = computeSettlement({
        unpaidSalary: 0,
        leaveEncashment,
        eosBenefit,
        loanOutstanding,
        otherAmount: input.other_amount ?? 0,
      });
      const invalid = validateSettlement(settlement);
      if (invalid) throw new ValidationError(invalid);

      const number = await this.repo.nextNumber(tx);
      const id = await this.repo.insert(tx, session.userId, {
        termination_number: number,
        employee_id: input.employee_id,
        termination_type: input.termination_type,
        last_working_day: input.last_working_day,
        reason: input.reason?.trim() || null,
        unpaid_salary: 0,
        leave_encashment: leaveEncashment,
        eos_benefit: eosBenefit,
        loan_settlement: settlement.deductions,
        other_amount: input.other_amount ?? 0,
        total_settlement: settlement.net,
        notes: input.notes?.trim() || null,
      });

      await tx.query(
        `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
         VALUES ($1::uuid, 'hr.termination.created', 'hr_termination', $2::uuid, $3::jsonb)`,
        [
          session.userId,
          id,
          JSON.stringify({
            termination_number: number,
            net: settlement.net,
            type: input.termination_type,
          }),
        ],
      );

      return { ok: true as const, id, terminationNumber: number, settlement };
    });
  }

  /** اعتماد الإنهاء: يوسم الموظف TERMINATED ويمنع تشغيلات لاحقة. */
  async approve(session: ServerSession, input: TerminationActionDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.termination.manage");
      const termination = await this.repo.get(tx, input.id);
      if (termination.status !== "DRAFT") {
        throw new ConflictError(`لا يمكن اعتماد إنهاء في الحالة ${termination.status}`);
      }
      await this.repo.setStatus(tx, termination.id, "APPROVED", session.userId);
      await this.repo.terminateEmployee(tx, termination.employee_id, termination.last_working_day);
      await tx.query(
        `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
         VALUES ($1::uuid, 'hr.termination.approved', 'hr_termination', $2::uuid, $3::jsonb)`,
        [
          session.userId,
          termination.id,
          JSON.stringify({
            employee_id: termination.employee_id,
            last_working_day: termination.last_working_day,
          }),
        ],
      );
      return { ok: true as const };
    });
  }

  /** التسوية: قيد P-06 ثم دفع الصافي (مدين 2229 / دائن النقدية). */
  async settle(session: ServerSession, input: SettleTerminationDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.termination.manage");
      const termination = await this.repo.get(tx, input.id);
      if (termination.status === "SETTLED") {
        if (termination.settlement_entry_id) {
          return {
            ok: true as const,
            alreadySettled: true,
            settlementEntryId: termination.settlement_entry_id,
          };
        }
        throw new ConflictError("الإنهاء مُسوَّى لكن بلا قيد — حالة غير متسقة");
      }
      if (termination.status !== "APPROVED") {
        throw new ConflictError("يجب اعتماد الإنهاء قبل تسويته");
      }
      if (
        termination.total_settlement <= 0 &&
        termination.leave_encashment <= 0 &&
        termination.eos_benefit <= 0
      ) {
        throw new BusinessRuleError("لا يوجد مستحق للتسوية");
      }

      const { roles } = await this.postingRepo.resolveMapping(tx);
      const payAccount = input.payment_account_code ?? "1101";
      const { rows: acc } = await tx.query<{ is_active: boolean; is_postable: boolean }>(
        `SELECT is_active, is_postable FROM public.accounts WHERE code = $1`,
        [payAccount],
      );
      if (!acc[0]) throw new ValidationError(`حساب الدفع ${payAccount} غير موجود`);
      if (!acc[0].is_active) throw new ValidationError(`حساب الدفع ${payAccount} غير نشط`);
      if (!acc[0].is_postable) throw new ValidationError(`حساب الدفع ${payAccount} تجميعي`);

      const memo = `تسوية نهاية خدمة ${termination.employee_name}`;
      const entryDate = input.entry_date ?? termination.last_working_day;

      // 1) استحقاق التسوية: مخصص → مستحقات (بلا خصم القرض هنا؛ القرض يُسوّى في الاستحقاق)
      const eos = buildEosSettlementLines({
        employeeId: termination.employee_id,
        employeeName: termination.employee_name,
        amount: round2(termination.eos_benefit),
        provisionUsed: 0,
        provisionAccount: roles.EOS_PROVISION,
        expenseAccount: roles.EOS_EXPENSE,
        payableAccount: roles.EOS_PAYABLE,
        memoPrefix: memo,
      });
      // أضف تسييل الإجازات + الراتب غير المدفوع + أخرى إلى مستحقات نهاية الخدمة
      const extras = round2(
        termination.leave_encashment + termination.unpaid_salary + termination.other_amount,
      );
      const lines = [...eos.lines];
      if (extras > 0) {
        lines.push({
          account_code: roles.EOS_EXPENSE,
          debit: extras,
          credit: 0,
          memo: `${memo} — تسييل إجازات/راتب/مبالغ أخرى`,
          partner_type: null,
          partner_id: null,
          cost_center_id: null,
        });
        lines.push({
          account_code: roles.EOS_PAYABLE,
          debit: 0,
          credit: extras,
          memo: `${memo} — مستحقات`,
          partner_type: "EMPLOYEE",
          partner_id: termination.employee_id,
          cost_center_id: null,
        });
      }
      // خصم رصيد القروض من المستحقات
      if (termination.loan_settlement > 0) {
        lines.push({
          account_code: roles.EOS_PAYABLE,
          debit: termination.loan_settlement,
          credit: 0,
          memo: `${memo} — خصم قروض`,
          partner_type: "EMPLOYEE",
          partner_id: termination.employee_id,
          cost_center_id: null,
        });
        lines.push({
          account_code: roles.EMPLOYEE_LOAN,
          debit: 0,
          credit: termination.loan_settlement,
          memo: `${memo} — إغلاق قروض`,
          partner_type: "EMPLOYEE",
          partner_id: termination.employee_id,
          cost_center_id: null,
        });
      }

      const totalDebit = round2(lines.reduce((s, l) => s + l.debit, 0));
      const totalCredit = round2(lines.reduce((s, l) => s + l.credit, 0));
      if (Math.abs(totalDebit - totalCredit) > 0.005 || lines.length < 2) {
        throw new BusinessRuleError("قيد التسوية غير متوازن");
      }

      let settlementEntryId: string | null = null;
      let entryNumber: string | null = null;
      if (lines.length >= 2) {
        const created = await this.accounting.createJournalEntryInner(tx, session, {
          memo,
          entryDate,
          sourceType: "hr_eos_settlement",
          sourceId: termination.id,
          isSystem: true,
          lines: lines.map((l) => ({
            account_code: l.account_code,
            debit: l.debit,
            credit: l.credit,
            memo: l.memo,
            partner_type: l.partner_type,
            partner_id: l.partner_id,
            cost_center_id: l.cost_center_id,
          })),
        });
        settlementEntryId = created.entryId;
        entryNumber = created.entryNumber;
      }

      // 2) الدفع الفعلي (إن طُلب): مدين 2229 / دائن نقدية.
      const paid = input.paid_amount ?? termination.total_settlement;
      let paymentEntryId: string | null = null;
      if (paid > 0) {
        const { entryId } = await this.accounting.createJournalEntryInner(tx, session, {
          memo: `دفع تسوية نهاية خدمة ${termination.employee_name}`,
          entryDate,
          sourceType: "hr_eos_payment",
          sourceId: termination.id,
          isSystem: true,
          lines: [
            {
              account_code: roles.EOS_PAYABLE,
              debit: paid,
              memo: `سداد مستحقات نهاية خدمة`,
              partner_type: "EMPLOYEE",
              partner_id: termination.employee_id,
              cost_center_id: null,
            },
            {
              account_code: payAccount,
              credit: paid,
              memo: `دفع من الخزينة`,
              cost_center_id: null,
            },
          ],
        });
        paymentEntryId = entryId;
      }

      if (settlementEntryId) {
        await this.repo.setSettlementEntry(tx, termination.id, settlementEntryId);
      }
      await this.repo.setStatus(tx, termination.id, "SETTLED", null);
      await tx.query(
        `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
         VALUES ($1::uuid, 'hr.termination.settled', 'hr_termination', $2::uuid, $3::jsonb)`,
        [
          session.userId,
          termination.id,
          JSON.stringify({
            settlement_entry: settlementEntryId,
            payment_entry: paymentEntryId,
            paid,
            net: termination.total_settlement,
          }),
        ],
      );

      return {
        ok: true as const,
        alreadySettled: false,
        settlementEntryId,
        entryNumber,
        paymentEntryId,
        paid,
      };
    });
  }

  async cancel(session: ServerSession, input: TerminationActionDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.termination.manage");
      const termination = await this.repo.get(tx, input.id);
      if (termination.status !== "DRAFT") {
        throw new ConflictError("لا يمكن إلغاء إنهاء معتمد أو مسوَّى");
      }
      await this.repo.setStatus(tx, termination.id, "CANCELLED", null);
      return { ok: true as const };
    });
  }
}
