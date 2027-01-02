import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { TransactionRunner } from "../../../core/database/transaction-runner";
import { ServerSession } from "../../../core/auth/session-context";
import {
  BusinessRuleError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from "../../../core/errors/domain-error";
import { AccountingService } from "../../accounting/services/accounting.service";
import { readBaseCurrency } from "../../../common/money/money";
import { HrAuthService } from "./hr-auth.service";
import {
  PayrollAccountingRepository,
  type HrMappingRole,
} from "../infrastructure/payroll-accounting.repository";
import {
  buildAccrualJournalLines,
  buildEosProvisionLines,
  buildEosSettlementLines,
  buildLoanDisbursementJournalLines,
  buildRemittanceJournalLines,
  convertAccrualLinesToBase,
} from "../domain/payroll.posting";
import { round2 } from "../domain/payroll.rules";
import {
  PostPayrollRunDto,
  ReversePayrollRunDto,
  RemittanceDto,
  EosProvisionDto,
  EosSettlementDto,
  LoanDisbursementDto,
  SaveLedgerMappingDto,
} from "../dto/payroll-accounting.dto";

/**
 * خدمة الترحيل المحاسبي للرواتب — المرحلة 6.
 *
 * القواعد (الخطة §11.1):
 *  - كل قيد يُنشأ عبر AccountingService.createJournalEntryInner (ADR-002/008).
 *  - قيد استحقاق واحد لكل تشغيلة؛ إعادة النداء تُرجع القيد القائم.
 *  - كل الخطوات في معاملة واحدة: فشل أي خطوة يُرجع المستند والقيد معاً.
 *  - لا ترحيل في فترة مالية مقفلة (AccountingService يفرض ذلك).
 *  - إجماليات التشغيلة يجب أن تساوي إجماليات القيد قبل الكتابة.
 */
@Injectable()
export class PayrollPostingService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly accounting: AccountingService,
    private readonly repo: PayrollAccountingRepository,
    private readonly hrAuth: HrAuthService,
  ) {}

  /* ============================ ربط الحسابات ============================ */

  async listMappings(session: ServerSession) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.settings.manage");
      const mappings = await this.repo.listMappings(tx);
      const accounts = await this.repo.listPostableAccounts(tx);
      return { mappings, accounts };
    });
  }

  async saveMapping(session: ServerSession, input: SaveLedgerMappingDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.settings.manage");

      const { rows } = await tx.query<{
        code: string;
        account_type: string;
        is_active: boolean;
        is_postable: boolean;
      }>(
        `SELECT code, account_type::text AS account_type, is_active, is_postable
           FROM public.accounts WHERE code = $1`,
        [input.account_code],
      );
      const account = rows[0];
      if (!account) throw new ValidationError(`الحساب ${input.account_code} غير موجود`);
      if (!account.is_active) throw new ValidationError(`الحساب ${input.account_code} غير نشط`);
      if (!account.is_postable) {
        throw new ValidationError(`الحساب ${input.account_code} تجميعي غير قابل للترحيل`);
      }

      const expected = expectedAccountTypes(input.role);
      if (expected.length > 0 && !expected.includes(account.account_type)) {
        throw new ValidationError(
          `نوع الحساب ${input.account_code} (${account.account_type}) لا يطابق الدور ${input.role} (المتوقع: ${expected.join(" / ")})`,
        );
      }

      await this.repo.saveMapping(tx, session.userId, input.role, input.account_code);
      await tx.query(
        `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
         VALUES ($1::uuid, 'hr.ledger_mapping.saved', 'hr_ledger_account_mapping', NULL, $2::jsonb)`,
        [session.userId, JSON.stringify({ role: input.role, account_code: input.account_code })],
      );
      return { ok: true as const };
    });
  }

  /* ============================ P-01 الترحيل ============================ */

  async postRun(session: ServerSession, input: PostPayrollRunDto) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.payroll.post");

      const run = await this.repo.getRunAccounting(tx, input.id);

      // idempotency: تشغيلة مُرحّلة تُرجع قيدها القائم بدل إنشاء ثانٍ.
      if (run.status === "POSTED" || run.status === "PAID" || run.status === "CLOSED") {
        if (!run.journal_entry_id) {
          throw new ConflictError("التشغيلة مُرحّلة لكن بلا قيد يومية — حالة غير متسقة");
        }
        return {
          ok: true as const,
          alreadyPosted: true,
          runId: run.id,
          journalEntryId: run.journal_entry_id,
          entryNumber: await this.entryNumber(tx, run.journal_entry_id),
        };
      }

      if (run.status === "REVERSED") {
        throw new ConflictError("التشغيلة معكوسة — أنشئ تشغيلة جديدة بدل إعادة ترحيلها");
      }
      if (run.status !== "APPROVED") {
        throw new BusinessRuleError(
          `لا يمكن الترحيل في الحالة ${run.status}. الترحيل يتطلب حالة APPROVED (BR-R1).`,
        );
      }
      if (run.period_status === "CLOSED") {
        throw new ConflictError("فترة الرواتب مقفلة — لا يمكن الترحيل");
      }
      if (run.total_net <= 0 || run.total_earnings <= 0) {
        throw new BusinessRuleError("لا يمكن ترحيل تشغيلة بمبالغ صفرية (E20)");
      }

      const lines = await this.repo.accrualLines(tx, run.id);
      if (lines.length === 0) {
        throw new BusinessRuleError("التشغيلة بلا سطور موظفين — أعد حسابها أولاً");
      }

      // H6: منع ترحيل أي تشغيلة تحتوي على موظف استقطاعاته أكبر من استحقاقه (صافي سالب مصفّر).
      const negativeLines = lines.filter((l) => round2(l.earnings - l.deductions) < -0.005);
      if (negativeLines.length > 0) {
        const names = negativeLines
          .map((l) => l.employeeName)
          .slice(0, 3)
          .join("، ");
        throw new BusinessRuleError(
          `لا يمكن ترحيل تشغيلة رواتب تحتوي على صافي سالب (الاستقطاعات تتجاوز الاستحقاق) للموظفين: ${names} — يجب تخفيض الاستقطاعات أو تحويل الفائض إلى سلفة موظف (1232).`,
        );
      }

      const { mapping } = await this.repo.resolveMapping(tx);

      const entryDate = input.entry_date ?? (await this.repo.postingDate(tx, run.id));

      const built = buildAccrualJournalLines(
        lines,
        mapping,
        `استحقاق رواتب ${run.run_number ?? ""} — ${run.period_code ?? ""}`.trim(),
      );

      // التحقق من التطابق مع إجماليات التشغيلة — قبل أي كتابة.
      this.assertTotalsMatch(run, built);

      if (!built.balanced) {
        throw new BusinessRuleError(
          `قيد الرواتب غير متوازن: مدين ${built.totalDebit.toFixed(2)} ≠ دائن ${built.totalCredit.toFixed(2)}`,
        );
      }
      if (built.lines.length < 2) {
        throw new BusinessRuleError("القيد الناتج أقل من سطرين — لا يمكن ترحيله");
      }

      // فرادة المصدر على مستوى قاعدة البيانات تمنع أي محاولة موازية.
      const existing = await this.repo.activeAccrualEntry(tx, run.id);
      if (existing) {
        await this.repo.markPosted(tx, run.id, session.userId, existing);
        return {
          ok: true as const,
          alreadyPosted: true,
          runId: run.id,
          journalEntryId: existing,
          entryNumber: await this.entryNumber(tx, existing),
        };
      }

      const baseCurrency = await readBaseCurrency(tx);
      // H-6: عملة التشغيلة المجمّدة (إن كانت أجنبية) وسعرها.
      // مقدار التشغيلة (earning/net…) بعملة التشغيلة؛ الأساسي = الأصلي × السعر.
      const runCurrency =
        (run.currency_code ?? run.currency ?? "").trim().toUpperCase() || baseCurrency;
      const runIsForeign = runCurrency !== baseCurrency;
      const rawRate = Number(run.exchange_rate ?? 1);
      const runRate = runIsForeign ? rawRate : 1;
      if (runIsForeign && !(runRate > 0 && Number.isFinite(runRate))) {
        throw new BusinessRuleError(
          `عملة تشغيلة الرواتب ${runCurrency} بلا سعر صرف صالح — أعد التشغيلة أو صحّح السعر`,
        );
      }
      // H-6: تحويل السطور إلى العملة الأساسية مع ضبط فرق التقريب (قيد متوازن)؛
      // الأصلي يبقى بعملة التشغيلة (value قبل التحويل).
      const converted = convertAccrualLinesToBase(built.lines, runRate);
      const journalLines = converted.lines.map((l, i) => ({
        account_code: l.account_code,
        debit: l.debit,
        credit: l.credit,
        memo: l.memo,
        partner_type: l.partner_type,
        partner_id: l.partner_id,
        cost_center_id: l.cost_center_id,
        currency_code: runCurrency,
        exchange_rate: runRate,
        original_debit: built.lines[i]?.debit ?? 0,
        original_credit: built.lines[i]?.credit ?? 0,
      }));
      const { entryId, entryNumber } = await this.accounting.createJournalEntryInner(tx, session, {
        memo: `استحقاق رواتب ${run.run_number ?? ""} — ${run.period_code ?? ""}`.trim(),
        entryDate,
        sourceType: "hr_payroll_run",
        sourceId: run.id,
        isSystem: true,
        currencyCode: runCurrency,
        exchangeRate: runRate,
        lines: journalLines,
      });

      await this.repo.markPosted(tx, run.id, session.userId, entryId);
      await this.repo.stampPostingAudit(tx, session.userId, "hr.payroll_run.posted", run.id, {
        run_number: run.run_number,
        period: run.period_code,
        journal_entry_id: entryId,
        entry_number: entryNumber,
        entry_date: entryDate,
        total_debit: built.totalDebit,
        total_credit: built.totalCredit,
        employees: lines.length,
      });

      return {
        ok: true as const,
        alreadyPosted: false,
        runId: run.id,
        journalEntryId: entryId,
        entryNumber,
        entryDate,
        totals: {
          debit: built.totalDebit,
          credit: built.totalCredit,
          earnings: built.totalEarnings,
          employerContributions: built.totalEmployerContributions,
          net: built.totalNet,
        },
      };
    });
  }

  /* ============================ P-07 العكس ============================ */

  async reverseRun(session: ServerSession, input: ReversePayrollRunDto) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.payroll.reverse");

      const reason = input.reason?.trim();
      if (!reason) throw new ValidationError("سبب العكس مطلوب");

      const run = await this.repo.getRunAccounting(tx, input.id);

      if (run.status === "REVERSED") {
        if (run.reversed_by_entry_id) {
          return {
            ok: true as const,
            alreadyReversed: true,
            runId: run.id,
            reversalEntryId: run.reversed_by_entry_id,
          };
        }
        throw new ConflictError("التشغيلة معكوسة بلا قيد عكسي — حالة غير متسقة");
      }

      if (run.status !== "POSTED") {
        throw new ConflictError(`لا يمكن عكس تشغيلة في الحالة ${run.status}. العكس يتطلب POSTED.`);
      }
      if (run.paid_total > 0) {
        throw new BusinessRuleError(
          "لا يمكن عكس تشغيلة تم صرف جزء من رواتبها — نفّذ استرداداً صريحاً أولاً (E10)",
        );
      }
      if (!run.journal_entry_id) {
        throw new ConflictError("التشغيلة مُرحّلة بلا قيد يومية — حالة غير متسقة");
      }

      const reversalDate = input.reversal_date ?? (await this.repo.postingDate(tx, run.id));
      const { reversalId, reversalNumber } = await this.accounting.reverseJournalEntryInner(
        tx,
        session,
        {
          entryId: run.journal_entry_id,
          reason,
          reversalDate,
        },
      );

      await this.repo.markReversed(tx, run.id, session.userId, reversalId);
      await this.repo.stampPostingAudit(tx, session.userId, "hr.payroll_run.reversed", run.id, {
        run_number: run.run_number,
        original_entry_id: run.journal_entry_id,
        reversal_entry_id: reversalId,
        reversal_number: reversalNumber,
        reason,
      });

      return {
        ok: true as const,
        alreadyReversed: false,
        runId: run.id,
        reversalEntryId: reversalId,
        reversalNumber,
        originalEntryId: run.journal_entry_id,
      };
    });
  }

  /* ============================ P-03/P-04 التسوية ============================ */

  async remitStatutory(session: ServerSession, input: RemittanceDto) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.payroll.pay");

      if (input.si_employee <= 0 && input.si_employer <= 0 && input.income_tax <= 0) {
        throw new ValidationError("لا يوجد مبلغ للتسوية");
      }
      const { roles } = await this.repo.resolveMapping(tx);
      const paymentAccount = input.payment_account_code;
      await this.assertPostable(tx, paymentAccount, "حساب الدفع");

      const entryDate = input.entry_date ?? (await this.repo.postingDate(tx, input.run_id));
      const built = buildRemittanceJournalLines({
        siEmployee: input.si_employee,
        siEmployer: input.si_employer,
        incomeTax: input.income_tax,
        siEmployeeAccount: roles.SI_EMPLOYEE,
        siEmployerAccount: roles.SI_EMPLOYER,
        incomeTaxAccount: roles.INCOME_TAX,
        paymentAccount,
        reference: input.reference ?? null,
      });

      if (!built.balanced || built.lines.length < 2) {
        throw new BusinessRuleError("قيد التسوية غير متوازن");
      }

      const baseCurrency = await readBaseCurrency(tx);
      const { entryId, entryNumber } = await this.accounting.createJournalEntryInner(tx, session, {
        memo: `تسوية مستحقات رواتب لدى الجهات — ${input.run_id}`,
        entryDate,
        sourceType: "hr_statutory_remittance",
        sourceId: input.run_id,
        isSystem: true,
        currencyCode: baseCurrency,
        exchangeRate: 1,
        lines: built.lines.map((l) => ({
          account_code: l.account_code,
          debit: l.debit,
          credit: l.credit,
          memo: l.memo,
          partner_type: l.partner_type,
          partner_id: l.partner_id,
          cost_center_id: l.cost_center_id,
          currency_code: baseCurrency,
          exchange_rate: 1,
          original_debit: l.debit ?? 0,
          original_credit: l.credit ?? 0,
        })),
      });

      await this.repo.stampPostingAudit(
        tx,
        session.userId,
        "hr.statutory_remittance.posted",
        input.run_id,
        {
          journal_entry_id: entryId,
          entry_number: entryNumber,
          si_employee: input.si_employee,
          si_employer: input.si_employer,
          income_tax: input.income_tax,
          payment_account_code: paymentAccount,
        },
      );

      return { ok: true as const, journalEntryId: entryId, entryNumber };
    });
  }

  /* ============================ P-05 صرف القرض ============================ */

  async disburseLoan(session: ServerSession, input: LoanDisbursementDto) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.loan.manage");

      const { rows } = await tx.query<{ id: string; full_name_ar: string }>(
        `SELECT id, full_name_ar FROM public.hr_employees WHERE id = $1::uuid`,
        [input.employee_id],
      );
      const employee = rows[0];
      if (!employee) throw new NotFoundError("hr_employee", input.employee_id);

      const { roles } = await this.repo.resolveMapping(tx);
      await this.assertPostable(tx, input.payment_account_code, "حساب الدفع");

      const built = buildLoanDisbursementJournalLines({
        employeeId: employee.id,
        employeeName: employee.full_name_ar,
        amount: input.amount,
        loanAccount: roles.EMPLOYEE_LOAN,
        paymentAccount: input.payment_account_code,
        reference: input.reference ?? null,
      });

      if (!built.balanced || built.lines.length < 2) {
        throw new BusinessRuleError("قيد صرف القرض غير متوازن");
      }

      const baseCurrency = await readBaseCurrency(tx);
      const { entryId, entryNumber } = await this.accounting.createJournalEntryInner(tx, session, {
        memo: `صرف قرض/سلفة — ${employee.full_name_ar}`,
        entryDate: input.entry_date ?? null,
        sourceType: "hr_loan_disbursement",
        sourceId: input.loan_id ?? null,
        isSystem: true,
        currencyCode: baseCurrency,
        exchangeRate: 1,
        lines: built.lines.map((l) => ({
          account_code: l.account_code,
          debit: l.debit,
          credit: l.credit,
          memo: l.memo,
          partner_type: l.partner_type,
          partner_id: l.partner_id,
          cost_center_id: l.cost_center_id,
          currency_code: baseCurrency,
          exchange_rate: 1,
          original_debit: l.debit ?? 0,
          original_credit: l.credit ?? 0,
        })),
      });

      await this.repo.stampPostingAudit(
        tx,
        session.userId,
        "hr.loan.disbursed",
        input.loan_id ?? employee.id,
        {
          employee_id: employee.id,
          amount: input.amount,
          journal_entry_id: entryId,
          entry_number: entryNumber,
        },
      );

      return { ok: true as const, journalEntryId: entryId, entryNumber };
    });
  }

  /* ============================ P-06 مكافأة نهاية الخدمة ============================ */

  async postEosProvision(session: ServerSession, input: EosProvisionDto) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.payroll.post");
      const { roles } = await this.repo.resolveMapping(tx);

      const built = buildEosProvisionLines({
        amount: input.amount,
        provisionAccount: roles.EOS_PROVISION,
        expenseAccount: roles.EOS_EXPENSE,
        memoPrefix: input.memo ?? "مخصص مكافأة نهاية الخدمة",
      });

      if (!built.balanced || built.lines.length < 2) {
        throw new BusinessRuleError("قيد المخصص غير متوازن");
      }

      const baseCurrency = await readBaseCurrency(tx);
      const { entryId, entryNumber } = await this.accounting.createJournalEntryInner(tx, session, {
        memo: input.memo ?? "مخصص مكافأة نهاية الخدمة",
        entryDate: input.entry_date ?? null,
        sourceType: "hr_eos_provision",
        sourceId: null,
        isSystem: true,
        currencyCode: baseCurrency,
        exchangeRate: 1,
        lines: built.lines.map((l) => ({
          account_code: l.account_code,
          debit: l.debit,
          credit: l.credit,
          memo: l.memo,
          partner_type: l.partner_type,
          partner_id: l.partner_id,
          cost_center_id: l.cost_center_id,
          currency_code: baseCurrency,
          exchange_rate: 1,
          original_debit: l.debit ?? 0,
          original_credit: l.credit ?? 0,
        })),
      });

      await this.repo.stampPostingAudit(tx, session.userId, "hr.eos_provision.posted", entryId, {
        amount: input.amount,
        journal_entry_id: entryId,
        entry_number: entryNumber,
      });

      return { ok: true as const, journalEntryId: entryId, entryNumber };
    });
  }

  async postEosSettlement(session: ServerSession, input: EosSettlementDto) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.termination.manage");

      const { rows } = await tx.query<{ id: string; full_name_ar: string }>(
        `SELECT id, full_name_ar FROM public.hr_employees WHERE id = $1::uuid`,
        [input.employee_id],
      );
      const employee = rows[0];
      if (!employee) throw new NotFoundError("hr_employee", input.employee_id);

      const { roles } = await this.repo.resolveMapping(tx);
      const built = buildEosSettlementLines({
        employeeId: employee.id,
        employeeName: employee.full_name_ar,
        amount: input.amount,
        provisionUsed: input.provision_used,
        provisionAccount: roles.EOS_PROVISION,
        expenseAccount: roles.EOS_EXPENSE,
        payableAccount: roles.EOS_PAYABLE,
      });

      if (!built.balanced || built.lines.length < 2) {
        throw new BusinessRuleError("قيد تسوية نهاية الخدمة غير متوازن");
      }

      const baseCurrency = await readBaseCurrency(tx);
      const { entryId, entryNumber } = await this.accounting.createJournalEntryInner(tx, session, {
        memo: `تسوية مكافأة نهاية الخدمة — ${employee.full_name_ar}`,
        entryDate: input.entry_date ?? null,
        sourceType: "hr_eos_settlement",
        sourceId: null,
        isSystem: true,
        currencyCode: baseCurrency,
        exchangeRate: 1,
        lines: built.lines.map((l) => ({
          account_code: l.account_code,
          debit: l.debit,
          credit: l.credit,
          memo: l.memo,
          partner_type: l.partner_type,
          partner_id: l.partner_id,
          cost_center_id: l.cost_center_id,
          currency_code: baseCurrency,
          exchange_rate: 1,
          original_debit: l.debit ?? 0,
          original_credit: l.credit ?? 0,
        })),
      });

      await this.repo.stampPostingAudit(
        tx,
        session.userId,
        "hr.eos_settlement.posted",
        employee.id,
        {
          amount: input.amount,
          provision_used: input.provision_used,
          journal_entry_id: entryId,
          entry_number: entryNumber,
        },
      );

      return { ok: true as const, journalEntryId: entryId, entryNumber };
    });
  }

  /* ============================ عرض القيد ============================ */

  async getRunJournal(session: ServerSession, runId: string) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.salary.view");
      const run = await this.repo.getRunAccounting(tx, runId);
      const accrualId = run.journal_entry_id;
      const accrual = accrualId ? await this.repo.getEntryView(tx, accrualId) : null;
      const accrualLines = accrualId ? await this.repo.getEntryLines(tx, accrualId) : [];

      let reversal = null;
      let reversalLines: Awaited<ReturnType<typeof this.repo.getEntryLines>> = [];
      if (run.reversed_by_entry_id) {
        reversal = await this.repo.getEntryView(tx, run.reversed_by_entry_id);
        reversalLines = await this.repo.getEntryLines(tx, run.reversed_by_entry_id);
      }

      return {
        run,
        accrual,
        accrualLines,
        reversal,
        reversalLines,
      };
    });
  }

  /* ============================ مساعدات ============================ */

  private async entryNumber(tx: PoolClient, entryId: string): Promise<string | null> {
    const { rows } = await tx.query<{ entry_number: string }>(
      `SELECT entry_number FROM public.journal_entries WHERE id = $1::uuid`,
      [entryId],
    );
    return rows[0]?.entry_number ?? null;
  }

  private async assertPostable(tx: PoolClient, code: string, label: string): Promise<void> {
    const { rows } = await tx.query<{ is_active: boolean; is_postable: boolean }>(
      `SELECT is_active, is_postable FROM public.accounts WHERE code = $1`,
      [code],
    );
    const account = rows[0];
    if (!account) throw new ValidationError(`${label} ${code} غير موجود`);
    if (!account.is_active) throw new ValidationError(`${label} ${code} غير نشط`);
    if (!account.is_postable) throw new ValidationError(`${label} ${code} تجميعي غير قابل للترحيل`);
  }

  private assertTotalsMatch(
    run: { total_earnings: number; total_net: number; total_employer_contributions: number },
    built: { totalEarnings: number; totalNet: number; totalEmployerContributions: number },
  ): void {
    const checks: Array<[string, number, number]> = [
      ["إجمالي الاستحقاقات", run.total_earnings, built.totalEarnings],
      ["إجمالي الصافي", run.total_net, built.totalNet],
      ["مساهمات المنشأة", run.total_employer_contributions, built.totalEmployerContributions],
    ];
    for (const [label, expected, actual] of checks) {
      if (Math.abs(round2(expected) - round2(actual)) > 0.009) {
        throw new BusinessRuleError(
          `${label} في التشغيلة (${expected.toFixed(2)}) لا يطابق القيد (${actual.toFixed(2)}) — أعد حساب التشغيلة`,
        );
      }
    }
  }
}

/** الأنواع المقبولة لكل دور ربط — تمنع ربط حساب مصروف كالتزام. */
function expectedAccountTypes(role: HrMappingRole | string): string[] {
  switch (role) {
    case "SALARY_EXPENSE":
    case "EMPLOYER_CONTRIBUTION_EXPENSE":
    case "EOS_EXPENSE":
      return ["EXPENSE"];
    case "NET_PAY":
    case "SI_EMPLOYEE":
    case "SI_EMPLOYER":
    case "INCOME_TAX":
    case "OTHER_DEDUCTION":
    case "EOS_PROVISION":
    case "EOS_PAYABLE":
      return ["LIABILITY"];
    case "EMPLOYEE_LOAN":
      return ["ASSET"];
    case "FINES_INCOME":
      return ["REVENUE"];
    default:
      return [];
  }
}
