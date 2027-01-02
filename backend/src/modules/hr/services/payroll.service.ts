import { Injectable } from "@nestjs/common";
import { TransactionRunner } from "../../../core/database/transaction-runner";
import { ServerSession } from "../../../core/auth/session-context";
import {
  BusinessRuleError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from "../../../core/errors/domain-error";
import { HrAuthService } from "./hr-auth.service";
import { readBaseCurrency } from "../../../common/money/money";
import { CurrencyService } from "../../currency/services/currency.service";
import { resolveDocumentCurrency } from "../../currency/services/currency-wiring";
import { resolveCompanyContext } from "../../../core/auth/session-context";
import { PayrollRepository } from "../infrastructure/payroll.repository";
import { LoansRepository } from "../infrastructure/loans.repository";
import {
  computePayrollLine,
  computeTotals,
  round2,
  type ProrationBasis,
} from "../domain/payroll.rules";
import {
  UpsertPeriodDto,
  PeriodStatusDto,
  CreateRunDto,
  RunActionDto,
  PayrollRunListDto,
  UpsertAdjustmentDto,
} from "../dto/payroll.dto";

/** الحالات التي يُسمح فيها بإعادة الحساب. */
const RECALCULABLE = new Set(["DRAFT", "CALCULATED", "REVIEWED"]);
/** الحالات التي تُقفل أي تعديل. */
const LOCKED = new Set(["POSTED", "PAID", "CLOSED", "REVERSED", "CANCELLED"]);

@Injectable()
export class PayrollService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly repo: PayrollRepository,
    private readonly loanRepo: LoansRepository,
    private readonly hrAuth: HrAuthService,
    private readonly currencyService?: CurrencyService,
  ) {}

  /* ============================ الفترات ============================ */

  async listPeriods(session: ServerSession) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.payroll.prepare");
      return { periods: await this.repo.listPeriods(tx) };
    });
  }

  async savePeriod(session: ServerSession, input: UpsertPeriodDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.payroll.prepare");

      if (input.end_date < input.start_date) {
        throw new ValidationError("تاريخ نهاية الفترة لا يمكن أن يسبق بدايتها");
      }

      let id: string;
      if (input.id) {
        const period = await this.repo.getPeriod(tx, input.id);
        if (period.status === "CLOSED") {
          throw new ConflictError("الفترة مقفلة ولا يمكن تعديلها");
        }
        await this.repo.updatePeriod(tx, input.id, {
          start_date: input.start_date,
          end_date: input.end_date,
          pay_date: input.pay_date ?? null,
          notes: input.notes?.trim() || null,
        });
        id = input.id;
      } else {
        const exists = await this.repo.periodExists(tx, input.year, input.month);
        if (exists) throw new ConflictError("فترة هذا الشهر موجودة بالفعل");
        const code = `${input.year}-${String(input.month).padStart(2, "0")}`;
        id = await this.repo.insertPeriod(tx, session.userId, {
          code,
          year: input.year,
          month: input.month,
          start_date: input.start_date,
          end_date: input.end_date,
          pay_date: input.pay_date ?? null,
          notes: input.notes?.trim() || null,
        });
      }
      return { ok: true as const, id };
    });
  }

  async setPeriodStatus(session: ServerSession, input: PeriodStatusDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.payroll.prepare");
      await this.repo.setPeriodStatus(tx, input.id, input.status);
      await tx.query(
        `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
         VALUES ($1::uuid, $2, 'hr_payroll_period', $3::uuid, $4::jsonb)`,
        [
          session.userId,
          input.status === "CLOSED" ? "hr.payroll_period.closed" : "hr.payroll_period.opened",
          input.id,
          JSON.stringify({ status: input.status }),
        ],
      );
      return { ok: true as const };
    });
  }

  /* ============================ التشغيلات ============================ */

  async listRuns(session: ServerSession, filters: PayrollRunListDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.payroll.prepare");
      const runs = await this.repo.listRuns(tx, {
        status: filters.status,
        periodId: filters.period_id,
        limit: filters.limit ?? 100,
      });
      return { runs };
    });
  }

  async createRun(session: ServerSession, input: CreateRunDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.payroll.prepare");

      const period = await this.repo.getPeriod(tx, input.period_id);
      if (period.status === "CLOSED") {
        throw new ConflictError("الفترة مقفلة — لا يمكن فتح تشغيل جديد");
      }

      const existing = await this.repo.listRuns(tx, { periodId: period.id, limit: 1 });
      if (existing.length > 0) {
        throw new ConflictError(
          `توجد تشغيلة لهذه الفترة بالفعل (${existing[0].run_number ?? "—"}). اعكسها أو ألغِها أولاً.`,
        );
      }

      const settings = await this.hrSettings(tx);
      const periodCode = `${period.year}${String(period.month).padStart(2, "0")}`;
      const runNumber = await this.repo.nextRunNumber(tx, periodCode);
      const workingDays = await this.repo.workingDays(
        tx,
        period.start_date,
        period.end_date,
        settings.weekendDays,
      );

      // H-6: عملة التشغيلة وسعر الصرف المجمّد. فارغة = العملة الأساسية (السلوك السابق).
      const baseCurrency = settings.currency;
      const requested = (input.currency_code ?? "").trim().toUpperCase() || baseCurrency;
      let runCurrency = baseCurrency;
      let runRate = 1;
      if (requested !== baseCurrency) {
        if (!this.currencyService) {
          throw new ValidationError("عملة أجنبية لتشغيلة الرواتب غير متاحة حالياً");
        }
        const resolved = await resolveDocumentCurrency({
          requestedCurrency: requested,
          baseCurrency,
          date: period.end_date,
          rateResolver: (from, to, date) =>
            this.currencyService!.resolveRateInner(
              tx,
              from,
              to,
              date,
              resolveCompanyContext(session).companyId,
            ).then((r) => r.rate),
        });
        runCurrency = resolved.currencyCode;
        runRate = resolved.exchangeRate;
      }

      const id = await this.repo.insertRun(tx, session.userId, {
        run_number: runNumber,
        period_id: period.id,
        currency: runCurrency,
        currency_symbol: settings.currencySymbol,
        proration_basis: settings.prorationBasis,
        working_days: workingDays,
        notes: input.notes?.trim() || null,
        currency_code: runCurrency,
        exchange_rate: runRate,
        base_currency_code: baseCurrency,
      });

      await tx.query(
        `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
         VALUES ($1::uuid, 'hr.payroll_run.created', 'hr_payroll_run', $2::uuid, $3::jsonb)`,
        [session.userId, id, JSON.stringify({ run_number: runNumber, period: period.code })],
      );

      return { ok: true as const, id, runNumber, workingDays };
    });
  }

  private async hrSettings(tx: any) {
    const { rows } = await tx.query(
      "SELECT working_days, weekend_days, proration_basis FROM public.hr_settings WHERE id = 1",
    );
    const baseCurrency = await readBaseCurrency(tx);
    const { rows: company } = await tx.query(
      "SELECT currency_symbol FROM public.company_settings WHERE id = 1",
    );
    return {
      weekendDays: (rows[0]?.weekend_days as string[]) ?? ["friday"],
      prorationBasis: (rows[0]?.proration_basis as ProrationBasis) ?? "WORKING_DAYS",
      currency: baseCurrency,
      currencySymbol: (company[0]?.currency_symbol as string) ?? "",
    };
  }

  /**
   * الحساب: يمسح السطور السابقة ويُعيد بناءها من المصادر الحالية.
   * لا يُسمح بعد الترحيل — الحالات المالية مقفلة.
   */
  async calculateRun(session: ServerSession, input: RunActionDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.payroll.prepare");

      const run = await this.repo.getRun(tx, input.id);
      if (!RECALCULABLE.has(run.status)) {
        throw new ConflictError(`لا يمكن إعادة الحساب في الحالة ${run.status}`);
      }

      const period = await this.repo.getPeriod(tx, run.period_id);
      const settings = await this.hrSettings(tx);
      const periodDays = await this.repo.totalDays(tx, period.start_date, period.end_date);
      const workingDays =
        run.working_days ||
        (await this.repo.workingDays(tx, period.start_date, period.end_date, settings.weekendDays));

      const sources = await this.repo.employeePayrollSources(
        tx,
        { id: period.id, start_date: period.start_date, end_date: period.end_date },
        null,
      );

      await this.repo.deleteRunLines(tx, run.id);

      const computed = sources.map((source) => {
        // أجر الساعة: ساعات أسبوعية من العقد، وإلا 8 ساعات × 5 أيام.
        const weeklyHours =
          source.weekly_hours && source.weekly_hours > 0 ? source.weekly_hours : 40;
        const hourlyRate = round2(source.basic_salary / (weeklyHours * 4));
        return computePayrollLine(
          {
            employeeId: source.employee_id,
            employeeCode: source.employee_code,
            employeeName: source.employee_name,
            contractId: source.contract_id,
            departmentId: source.department_id,
            departmentName: source.department_name,
            branchId: source.branch_id,
            costCenterId: source.cost_center_id,
            basicSalary: source.basic_salary,
            components: source.components,
            attendance: {
              payableDays: source.payable_days,
              absentDays: source.absent_days,
              unpaidLeaveDays: source.unpaid_leave_days,
              overtimeMinutes: source.overtime_minutes,
            },
            adjustments: source.adjustments,
            loanInstalment: source.loan_instalment,
            loanOutstanding: source.loan_outstanding,
            hourlyRate,
          },
          {
            prorationBasis: run.proration_basis as ProrationBasis,
            periodDays,
            workingDaysInPeriod: workingDays,
          },
        );
      });

      const lineIdByEmployee = new Map<string, string>();
      for (const line of computed) {
        const lineId = await this.repo.insertLine(tx, run.id, {
          employeeId: line.employeeId,
          employeeCode: line.employeeCode,
          employeeName: line.employeeName,
          contractId: line.contractId,
          departmentId: line.departmentId,
          departmentName: line.departmentName,
          branchId: line.branchId,
          costCenterId: line.costCenterId,
          basicSalary: line.basicSalary,
          payableDays: line.payableDays,
          absentDays: line.absentDays,
          unpaidLeaveDays: line.unpaidLeaveDays,
          overtimeMinutes: line.overtimeMinutes,
          earnings: line.earnings,
          deductions: line.deductions,
          employerContributions: line.employerContributions,
          netPay: line.netPay,
          loansRecovered: line.loansRecovered,
          taxAmount: line.taxAmount,
          socialEmployee: line.socialEmployee,
          socialEmployer: line.socialEmployer,
        });
        lineIdByEmployee.set(line.employeeId, lineId);

        for (const component of line.components) {
          await this.repo.insertLineComponent(tx, lineId, {
            componentId: component.componentId,
            componentCode: component.componentCode,
            componentName: component.componentName,
            componentType: component.componentType,
            calc: component.calc,
            quantity: component.quantity,
            rate: component.rate,
            amount: component.amount,
            source: component.source,
            accountCode: component.accountCode,
          });
        }
      }

      const totals = computeTotals(computed);
      await this.repo.updateRunTotals(tx, run.id, totals);
      await this.repo.markAdjustmentsApplied(tx, run.id, lineIdByEmployee);
      // استرداد أقساط القروض: يحدّث سطور الأقساط وأرصدة القروض (بعد إنشاء السطور).
      for (const line of computed) {
        if (line.loansRecovered <= 0) continue;
        const activeLoans = await this.loanRepo.listActiveLoansForEmployee(tx, line.employeeId);
        let remaining = round2(line.loansRecovered);
        for (const loan of activeLoans) {
          if (remaining <= 0) break;
          const take = round2(Math.min(remaining, loan.outstanding));
          if (take <= 0) continue;
          await this.loanRepo.applyRecovery(tx, {
            loanId: loan.id,
            payrollLineId: lineIdByEmployee.get(line.employeeId)!,
            amount: take,
          });
          remaining = round2(remaining - take);
        }
      }
      await this.repo.setRunStatus(tx, run.id, "CALCULATED", { calculatedAt: true });

      const exceptions = computed.flatMap((line) =>
        line.exceptions.map((message) => ({
          employeeId: line.employeeId,
          employeeName: line.employeeName,
          message,
        })),
      );

      await tx.query(
        `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
         VALUES ($1::uuid, 'hr.payroll_run.calculated', 'hr_payroll_run', $2::uuid, $3::jsonb)`,
        [
          session.userId,
          run.id,
          JSON.stringify({
            employees: totals.employeeCount,
            net: totals.totalNet,
            exceptions: exceptions.length,
          }),
        ],
      );

      return { ok: true as const, totals, exceptions };
    });
  }

  async reviewRun(session: ServerSession, input: RunActionDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.payroll.prepare");
      const run = await this.repo.getRun(tx, input.id);
      if (!RECALCULABLE.has(run.status)) {
        throw new ConflictError(`لا يمكن المراجعة في الحالة ${run.status}`);
      }
      if (run.status !== "CALCULATED") {
        throw new ConflictError("يجب حساب التشغيلة قبل مراجعتها");
      }
      await this.repo.setRunStatus(tx, run.id, "REVIEWED", { reviewedBy: session.userId });
      return { ok: true as const };
    });
  }

  /** الاعتماد — فصل مهام: من حسب لا يعتمد (إلا المالك مع إعداد صريح). */
  async approveRun(session: ServerSession, input: RunActionDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.payroll.approve");

      const run = await this.repo.getRun(tx, input.id);
      if (run.status !== "REVIEWED" && run.status !== "CALCULATED") {
        throw new ConflictError(`لا يمكن الاعتماد في الحالة ${run.status}`);
      }
      if (run.total_net <= 0 && run.total_earnings <= 0) {
        throw new BusinessRuleError("لا يمكن اعتماد تشغيلة بمبالغ صفرية");
      }

      // H6: منع اعتماد أي تشغيلة تحتوي على موظف استقطاعاته أكبر من استحقاقه (صافي سالب مصفّر).
      const runLines = await this.repo.listLines(tx, run.id);
      const negativeLines = runLines.filter((l) => round2(l.earnings - l.deductions) < -0.005);
      if (negativeLines.length > 0) {
        const names = negativeLines
          .map((l) => l.employee_name)
          .slice(0, 3)
          .join("، ");
        throw new BusinessRuleError(
          `لا يمكن اعتماد تشغيلة رواتب تحتوي على صافي سالب (الاستقطاعات تتجاوز الاستحقاق) للموظفين: ${names} — يجب تصحيح الاستقطاعات أو تحويل الفائض إلى سلفة موظف (1232).`,
        );
      }

      const [settings] = await Promise.all([this.hrSettings(tx)]);
      const { rows } = await tx.query<{ allow_owner_self_approval: boolean }>(
        "SELECT allow_owner_self_approval FROM public.hr_settings WHERE id = 1",
      );
      const allowSelf = rows[0]?.allow_owner_self_approval === true;
      const isOwner = await this.hrAuth.can(tx, session, "hr.payroll.reverse");
      if (!allowSelf && !isOwner && run.calculated_at) {
        const { rows: who } = await tx.query<{ created_by: string | null }>(
          "SELECT created_by FROM public.hr_payroll_runs WHERE id = $1::uuid",
          [run.id],
        );
        if (who[0]?.created_by === session.userId) {
          throw new BusinessRuleError("لا يمكن لمعِدّ التشغيلة اعتمادها — فصل المهام مطلوب");
        }
      }
      void settings;

      await this.repo.setRunStatus(tx, run.id, "APPROVED", { approvedBy: session.userId });

      await tx.query(
        `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
         VALUES ($1::uuid, 'hr.payroll_run.approved', 'hr_payroll_run', $2::uuid, $3::jsonb)`,
        [
          session.userId,
          run.id,
          JSON.stringify({ net: run.total_net, employees: run.employee_count }),
        ],
      );

      return { ok: true as const };
    });
  }

  async cancelRun(session: ServerSession, input: RunActionDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.payroll.prepare");
      const run = await this.repo.getRun(tx, input.id);
      if (LOCKED.has(run.status) && run.status !== "CANCELLED") {
        throw new ConflictError("لا يمكن إلغاء تشغيلة مُرحَّلة أو مدفوعة");
      }
      if (!input.reason?.trim()) throw new ValidationError("سبب الإلغاء مطلوب");
      await this.repo.deleteRunLines(tx, run.id);
      await this.repo.updateRunTotals(tx, run.id, {
        employeeCount: 0,
        totalEarnings: 0,
        totalDeductions: 0,
        totalEmployerContributions: 0,
        totalNet: 0,
      });
      await this.repo.setRunStatus(tx, run.id, "CANCELLED");
      return { ok: true as const };
    });
  }

  /* ------------------------ تفاصيل التشغيلة ------------------------ */

  async getRunDetail(session: ServerSession, runId: string) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.salary.view");
      const run = await this.repo.getRun(tx, runId);
      const lines = await this.repo.listLines(tx, runId);
      return { run, lines };
    });
  }

  async getLineDetail(session: ServerSession, lineId: string) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.salary.view");
      const components = await this.repo.listLineComponents(tx, lineId);
      return { components };
    });
  }

  /**
   * كشوف رواتب التشغيلة (FR-PAY-9): بيان لكل موظف بمكوّناته وبياناته البنكية.
   * متاح للمعتمد/المصروف أيضاً — الكشف يعكس ما تم ترحيله فعلاً، لا يعيد حسابه.
   */
  async listPayslips(session: ServerSession, runId: string) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.salary.view");
      const run = await this.repo.getRun(tx, runId);
      if (!run) throw new NotFoundError("payroll_run", runId);

      const lines = await this.repo.listLines(tx, runId);
      const components = await this.repo.listLineComponentsForRun(tx, runId);
      const employees = await this.repo.payslipEmployeeInfo(tx, runId);

      const employeeByLine = new Map(employees.map((e) => [e.line_id, e]));
      const componentsByLine = new Map<string, Array<(typeof components)[number]>>();
      for (const component of components) {
        const bucket = componentsByLine.get(component.line_id);
        if (bucket) bucket.push(component);
        else componentsByLine.set(component.line_id, [component]);
      }

      const payslips = lines.map((line) => ({
        line,
        employee: employeeByLine.get(line.id) ?? null,
        components: componentsByLine.get(line.id) ?? [],
      }));

      return { run, payslips };
    });
  }

  /**
   * الترحيل المحاسبي انتقل إلى PayrollPostingService (المرحلة 6) عبر
   * POST /hr/payroll/runs/:id/post. لا يوجد مسار احتياطي هنا — الرفض الصريح
   * أدناه يمنع أي استدعاء قديم من "النجاح" بلا قيد.
   */
  async postRun(session: ServerSession, _input: RunActionDto) {
    void session;
    throw new BusinessRuleError(
      "الترحيل المحاسبي متاح عبر /hr/payroll/runs/:id/post (خدمة محاسبة الرواتب).",
    );
  }

  /** صرف الرواتب يمرّ عبر HrPaymentsService (POST /hr/payroll/pay). */
  async payRun(session: ServerSession, _input: RunActionDto) {
    void session;
    throw new BusinessRuleError("صرف الرواتب متاح عبر /hr/payroll/pay (خدمة الدفعات).");
  }

  /** العكس انتقل إلى PayrollPostingService — الرفض هنا احتياط فقط. */
  async reverseRun(session: ServerSession, _input: RunActionDto) {
    void session;
    throw new BusinessRuleError(
      "عكس التشغيلة متاح عبر /hr/payroll/runs/:id/reverse (خدمة محاسبة الرواتب).",
    );
  }

  /* ============================ التعديلات ============================ */

  async listAdjustments(session: ServerSession) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.salary.view");
      return { adjustments: await this.repo.listAdjustments(tx) };
    });
  }

  async saveAdjustment(session: ServerSession, input: UpsertAdjustmentDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.salary.manage");

      if (!input.component_id && !input.kind) {
        throw new ValidationError("يجب تحديد نوع العملية (مكافأة أو خصم)");
      }

      // عند التعديل يُحتفظ برقم السند الأصلي ما دام النوع (مكافأة/خصم) لم يتغير.
      let preservedNumber: string | null = null;
      let preservedKind: string | null = null;
      if (input.id) {
        const current = await this.repo.getAdjustment(tx, input.id);
        if (!current) throw new NotFoundError("payroll_adjustment", input.id);
        if (current.status !== "PENDING") {
          throw new ConflictError("لا يمكن تعديل تعديل تم تطبيقه أو إلغاؤه");
        }
        preservedNumber = current.adjustment_number;
        preservedKind = current.component_type === "DEDUCTION" ? "DEDUCTION" : "BONUS";
        await this.repo.deleteAdjustment(tx, input.id);
      }

      const componentId =
        input.component_id ??
        (await this.repo.resolveAdjustmentComponentId(tx, input.kind ?? "BONUS"));

      const componentType = await this.repo.adjustmentComponentType(tx, componentId);
      const newKind = componentType === "DEDUCTION" ? "DEDUCTION" : "BONUS";
      const { id, adjustmentNumber } = await this.repo.insertAdjustment(tx, session.userId, {
        employee_id: input.employee_id,
        component_id: componentId,
        run_id: input.run_id ?? null,
        amount: round2(Math.abs(input.amount)),
        reason: input.reason,
        entry_date: input.entry_date ?? null,
        adjustment_number: preservedKind === newKind ? preservedNumber : null,
      });
      return { ok: true as const, id, adjustmentNumber };
    });
  }

  async deleteAdjustment(session: ServerSession, id: string) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.salary.manage");
      const current = await this.repo.getAdjustment(tx, id);
      if (!current) throw new NotFoundError("payroll_adjustment", id);
      if (current.status !== "PENDING") {
        throw new ConflictError("لا يمكن حذف تعديل تم تطبيقه");
      }
      await this.repo.deleteAdjustment(tx, id);
      return { ok: true as const };
    });
  }
}
