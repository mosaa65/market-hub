import { Injectable } from "@nestjs/common";
import { TransactionRunner } from "../../../core/database/transaction-runner";
import { businessTodayKey } from "../../../core/database/business-time";
import { ServerSession } from "../../../core/auth/session-context";
import {
  BusinessRuleError,
  ConflictError,
  ValidationError,
} from "../../../core/errors/domain-error";
import { AccountingService } from "../../accounting/services/accounting.service";
import { HrAuthService } from "./hr-auth.service";
import { PayrollAccountingRepository } from "../infrastructure/payroll-accounting.repository";
import { PaymentsRepository } from "../infrastructure/payments.repository";
import { PayrollRepository } from "../infrastructure/payroll.repository";
import {
  buildPaymentJournalLines,
  convertAccrualLinesToBase,
  round2,
} from "../domain/payroll.posting";
import { PayRunDto } from "../dto/payments.dto";
import { readBaseCurrency } from "../../../common/money/money";

/**
 * دفعات الرواتب — P-02 (المرحلة 7).
 *
 * - الدفع لا يتجاوز صافي الأجر المستحق.
 * - الدفع الجزئي مدعوم؛ الحالة تعكس المدفوع مقابل المتبقي.
 * - كل دفعة تُنشئ قيد تسوية واحداً: مدين 2222 (صافي مستحق) / دائن الوعاء.
 * - idempotency: إعادة النداء بنفس المفتاح تُرجع الدفعة القائمة.
 */
@Injectable()
export class PaymentsService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly repo: PaymentsRepository,
    private readonly payrollRepo: PayrollRepository,
    private readonly postingRepo: PayrollAccountingRepository,
    private readonly accounting: AccountingService,
    private readonly hrAuth: HrAuthService,
  ) {}

  async summary(session: ServerSession, runId: string) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.salary.view");
      const lines = await this.repo.unpaidLines(tx, runId);
      const payments = await this.repo.listPayments(tx, runId);
      const paid = await this.repo.totalPaid(tx, runId);
      const outstanding = round2(lines.reduce((s, l) => s + Math.max(0, l.net_pay - l.paid), 0));
      return { lines, payments, paidTotal: paid, outstanding };
    });
  }

  async pay(session: ServerSession, input: PayRunDto) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.payroll.pay");

      // idempotency — نفس المفتاح يعيد النتيجة القائمة.
      if (input.idempotency_key) {
        const { rows } = await tx.query<{ id: string }>(
          `SELECT id FROM public.hr_payroll_payments WHERE idempotency_key = $1`,
          [input.idempotency_key],
        );
        if (rows[0]) {
          return { ok: true as const, alreadyPaid: true, paymentId: rows[0].id, payments: [] };
        }
      }

      const run = await this.postingRepo.getRunAccounting(tx, input.run_id);
      if (run.status !== "POSTED" && run.status !== "PAID") {
        throw new BusinessRuleError(
          `لا يمكن الدفع إلا لتشغيلة مُرَحّلة (POSTED). الحالة الحالية: ${run.status}`,
        );
      }

      await this.repo.verifyVessel(tx, {
        cashbox_id: input.cashbox_id ?? null,
        bank_account_id: input.bank_account_id ?? null,
      });

      const vesselAccount = await this.repo.resolveVesselAccount(tx, {
        cashbox_id: input.cashbox_id ?? null,
        bank_account_id: input.bank_account_id ?? null,
        payment_method_id: input.payment_method_id ?? null,
        method: input.payment_method,
      });
      if (!vesselAccount) {
        throw new ValidationError("تعذّر تحديد حساب الوعاء المالي للدفع");
      }

      const { roles } = await this.postingRepo.resolveMapping(tx);
      const netPayAccount = roles.NET_PAY;

      const lines = await this.repo.unpaidLines(tx, run.id);
      const selected = new Set(input.employee_ids ?? []);
      const candidates = lines.filter(
        (l) => (selected.size === 0 || selected.has(l.employee_id)) && l.net_pay - l.paid > 0.005,
      );
      if (candidates.length === 0) {
        throw new ConflictError("لا توجد رواتب مستحقة للدفع في هذه التشغيلة");
      }

      // سقف المبلغ الكلي، موزّعاً على الموظفين بالترتيب حتى ينفد.
      let budget = input.amount ? round2(input.amount) : Infinity;
      const allocations: Array<{ employeeId: string; employeeName: string; amount: number }> = [];
      for (const line of candidates) {
        if (budget <= 0) break;
        const due = round2(Math.max(0, line.net_pay - line.paid));
        const take = round2(Math.min(due, budget));
        if (take <= 0) continue;
        allocations.push({
          employeeId: line.employee_id,
          employeeName: line.employee_name,
          amount: take,
        });
        budget = round2(budget - take);
      }

      const total = round2(allocations.reduce((s, a) => s + a.amount, 0));
      if (total <= 0) throw new ValidationError("لا يوجد مبلغ قابل للدفع");

      if (Math.abs(total - run.total_net) < 0.005 && (await this.repo.totalPaid(tx, run.id)) > 0) {
        throw new ConflictError("المبلغ المطلوب يساوي إجمالي التشغيلة مع وجود دفعات سابقة");
      }

      const paymentDate = input.payment_date ?? businessTodayKey();
      const paymentNumber = await this.repo.nextPaymentNumber(tx, paymentDate);

      const built = buildPaymentJournalLines({
        lines: allocations.map((a) => ({
          employeeId: a.employeeId,
          employeeName: a.employeeName,
          netPay: a.amount,
        })),
        netPayAccount,
        paymentAccount: vesselAccount,
        memoPrefix: `دفع رواتب ${run.run_number ?? ""}`.trim(),
        reference: input.reference ?? null,
      });
      if (!built.balanced || built.lines.length < 2) {
        throw new BusinessRuleError("قيد دفع الرواتب غير متوازن");
      }

      // H-6: دفع الرواتب بعملة التشغيلة المجمّدة وسعرها إلى العملة الأسـاسية.
      // مقادير الدفع (allocations) بعملة التشغيلة؛ القيد بالأساسي والأصل بعملة التشغيلة.
      const baseCurrency = await readBaseCurrency(tx);
      const runCurrency =
        (run.currency_code ?? run.currency ?? "").trim().toUpperCase() || baseCurrency;
      const runIsForeign = runCurrency !== baseCurrency;
      const rawRate = Number(run.exchange_rate ?? 1);
      const runRate = runIsForeign ? rawRate : 1;
      if (runIsForeign && !(runRate > 0 && Number.isFinite(runRate))) {
        throw new BusinessRuleError(
          `عملة تشغيلة الرواتب ${runCurrency} بلا سعر صرف صالح — أعِد ترحيل التشغيلة أو صحح السعر`,
        );
      }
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
        memo: `دفع رواتب ${run.run_number ?? ""} — ${paymentNumber}`.trim(),
        entryDate: paymentDate,
        sourceType: "hr_payroll_payment",
        sourceId: null,
        isSystem: true,
        currencyCode: runCurrency,
        exchangeRate: runRate,
        lines: journalLines,
      });

      const paymentIds: string[] = [];
      // رقم فريد لكل دفعة (الموظف): الرقم الأساسي + لاحقة الموظف، لأن
      // payment_number فريد على مستوى الجدول وليس لكل تشغيلة.
      let paymentSeq = 0;
      for (const alloc of allocations) {
        paymentSeq += 1;
        const id = await this.repo.insertPayment(tx, session.userId, {
          payment_number: allocations.length > 1 ? `${paymentNumber}-${paymentSeq}` : paymentNumber,
          run_id: run.id,
          employee_id: alloc.employeeId,
          amount: alloc.amount,
          payment_method: input.payment_method,
          payment_date: paymentDate,
          cashbox_id: input.cashbox_id ?? null,
          bank_account_id: input.bank_account_id ?? null,
          payment_method_id: input.payment_method_id ?? null,
          reference: input.reference ?? null,
          journal_entry_id: entryId,
          idempotency_key: input.idempotency_key ?? null,
          notes: input.notes ?? null,
          // H-6: الدفعة بعملة التشغيلة وسعرها المجمّد (amount بعملة التشغيلة كسطور الرواتب).
          currency_code: runCurrency,
          exchange_rate: runRate,
          original_amount: alloc.amount,
          base_currency_code: baseCurrency,
        });
        paymentIds.push(id);
      }

      const paidTotal = await this.repo.totalPaid(tx, run.id);
      const isFullyPaid = paidTotal >= round2(run.total_net) - 0.005;
      if (isFullyPaid) {
        await tx.query(
          `UPDATE public.hr_payroll_runs SET status = 'PAID', paid_at = now(), version = version + 1, updated_at = now()
            WHERE id = $1::uuid`,
          [run.id],
        );
      }

      await tx.query(
        `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
         VALUES ($1::uuid, $2, 'hr_payroll_run', $3::uuid, $4::jsonb)`,
        [
          session.userId,
          isFullyPaid ? "hr.payroll_run.paid" : "hr.payroll_run.partially_paid",
          run.id,
          JSON.stringify({
            payment_number: paymentNumber,
            total,
            employees: allocations.length,
            journal_entry_id: entryId,
            paid_total: paidTotal,
          }),
        ],
      );

      return {
        ok: true as const,
        alreadyPaid: false,
        paymentId: paymentIds[0],
        paymentNumber,
        journalEntryId: entryId,
        entryNumber,
        total,
        paidTotal,
        outstanding: round2(run.total_net - paidTotal),
        fullyPaid: isFullyPaid,
      };
    });
  }
}
