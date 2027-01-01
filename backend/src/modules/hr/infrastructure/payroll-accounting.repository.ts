import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { ConflictError, NotFoundError, ValidationError } from "../../../core/errors/domain-error";
import { businessTodayKey } from "../../../core/database/business-time";
import type { AccountMapping, AccrualLine } from "../domain/payroll.posting";
import type { RunRow } from "./payroll.repository";

/**
 * مستودع الرواتب المحاسبي — المرحلة 6.
 *
 * المكان الوحيد الذي يعيش فيه SQL الترحيل (ADR-004). لا يكتب أي قيد يومية:
 * الكتابة تمرّ حصراً عبر `AccountingService.createJournalEntryInner`.
 */

/** أدوار الربط — نفس تعداد CHECK في hr_ledger_account_mappings. */
export const HR_MAPPING_ROLES = [
  "SALARY_EXPENSE",
  "EMPLOYER_CONTRIBUTION_EXPENSE",
  "NET_PAY",
  "SI_EMPLOYEE",
  "SI_EMPLOYER",
  "INCOME_TAX",
  "OTHER_DEDUCTION",
  "EMPLOYEE_LOAN",
  "EOS_PROVISION",
  "EOS_PAYABLE",
  "EOS_EXPENSE",
  "FINES_INCOME",
] as const;

export type HrMappingRole = (typeof HR_MAPPING_ROLES)[number];

/** الأدوار المطلوبة لترحيل الاستحقاق P-01 — لا ترحيل بدونها. */
export const ACCRUAL_MAPPING_ROLES: ReadonlyArray<HrMappingRole> = [
  "SALARY_EXPENSE",
  "EMPLOYER_CONTRIBUTION_EXPENSE",
  "NET_PAY",
  "SI_EMPLOYEE",
  "SI_EMPLOYER",
  "INCOME_TAX",
  "OTHER_DEDUCTION",
  "EMPLOYEE_LOAN",
];

export interface MappingRow {
  role: HrMappingRole;
  account_code: string;
  account_name_ar: string | null;
  account_type: string | null;
  is_active: boolean | null;
  is_postable: boolean | null;
  updated_by: string | null;
  updated_at: string;
}

/** حساب فالِد للترحيل (للقائمة المنسدلة). */
export interface PostableAccountRow {
  code: string;
  name_ar: string;
  account_type: string;
}

export interface PayrollRunAccountingRow extends RunRow {
  posted_by: string | null;
  posted_at: string | null;
  paid_at: string | null;
  closed_at: string | null;
  reverses_run_id: string | null;
  reversed_by_entry_id: string | null;
  pay_date: string | null;
  period_start_date: string;
  period_end_date: string;
  period_status: string;
  paid_total: number;
}

/** سطر مُرحَّل من قيد الرواتب — لشاشة عرض القيد. */
export interface JournalLineViewRow {
  id: string;
  account_code: string;
  account_name_ar: string;
  account_type: string;
  debit: number;
  credit: number;
  memo: string | null;
  partner_type: string | null;
  partner_id: string | null;
  cost_center_id: string | null;
  cost_center_name: string | null;
}

export interface JournalEntryViewRow {
  id: string;
  entry_number: string;
  entry_date: string;
  memo: string;
  status: string;
  source_type: string | null;
  source_id: string | null;
  total_debit: number;
  total_credit: number;
  created_at: string;
  reverses_id: string | null;
  reversed_by_id: string | null;
}

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

@Injectable()
export class PayrollAccountingRepository {
  /* ----------------------- عنوان التشغيلة والتاريخ ----------------------- */

  async getRunAccounting(tx: PoolClient, runId: string): Promise<PayrollRunAccountingRow> {
    const { rows } = await tx.query(
      `SELECT r.id, r.run_number, r.period_id, p.code AS period_code, r.status::text AS status,
              r.currency, r.currency_code::text AS currency_code,
              r.exchange_rate::float8 AS exchange_rate,
              r.base_currency_code::text AS base_currency_code,
              r.employee_count, r.total_earnings, r.total_deductions,
              r.total_employer_contributions, r.total_net, r.proration_basis, r.working_days,
              r.journal_entry_id, r.calculated_at, r.approved_by, r.approved_at, r.created_at,
              r.posted_by, r.posted_at, r.paid_at, r.closed_at,
              r.reverses_run_id, r.reversed_by_entry_id,
              p.pay_date::text AS pay_date,
              p.start_date::text AS period_start_date,
              p.end_date::text AS period_end_date,
              p.status::text AS period_status,
              r.total_net::text AS paid_total
         FROM public.hr_payroll_runs r
         JOIN public.hr_payroll_periods p ON p.id = r.period_id
        WHERE r.id = $1::uuid
        FOR UPDATE OF r`,
      [runId],
    );
    if (!rows[0]) throw new NotFoundError("payroll_run", runId);
    const row = rows[0];
    return {
      ...(row as unknown as PayrollRunAccountingRow),
      employee_count: num(row.employee_count),
      total_earnings: num(row.total_earnings),
      total_deductions: num(row.total_deductions),
      total_employer_contributions: num(row.total_employer_contributions),
      total_net: num(row.total_net),
      working_days: num(row.working_days),
      // المدفوعات الفعلية (المرحلة 7)؛ حتى المرحلة 6 لا توجد مدفوعات جزئية.
      paid_total: row.status === "PAID" ? num(row.total_net) : 0,
    };
  }

  /** سطور التشغيلة كلقطة للترحيل (كل مبالغها محسوبة سلفاً في المرحلة 5). */
  async accrualLines(tx: PoolClient, runId: string): Promise<AccrualLine[]> {
    const [{ rows }, compRes] = await Promise.all([
      tx.query(
        `SELECT l.id, l.employee_id, l.employee_name, l.employee_code, l.cost_center_id,
                l.department_name, l.earnings, l.deductions, l.net_pay, l.loans_recovered,
                l.tax_amount, l.social_employee, l.social_employer
           FROM public.hr_payroll_lines l
          WHERE l.run_id = $1::uuid
          ORDER BY l.employee_name`,
        [runId],
      ),
      tx.query<{
        line_id: string;
        component_code: string;
        amount: string;
        source: string | null;
        account_code: string | null;
      }>(
        `SELECT c.line_id, c.component_code, c.amount::text, c.source, c.account_code
           FROM public.hr_payroll_line_components c
           JOIN public.hr_payroll_lines l ON l.id = c.line_id
          WHERE l.run_id = $1::uuid
            AND c.component_type = 'DEDUCTION'
          ORDER BY c.id`,
        [runId],
      ),
    ]);

    const compsByLine = new Map<
      string,
      Array<{
        componentCode: string;
        amount: number;
        source: string | null;
        accountCode: string | null;
      }>
    >();
    for (const c of compRes.rows) {
      const list = compsByLine.get(c.line_id) ?? [];
      list.push({
        componentCode: c.component_code,
        amount: num(c.amount),
        source: c.source,
        accountCode: c.account_code,
      });
      compsByLine.set(c.line_id, list);
    }

    return rows.map((r) => ({
      employeeId: r.employee_id as string,
      employeeName: r.employee_name as string,
      employeeCode: (r.employee_code as string | null) ?? null,
      costCenterId: (r.cost_center_id as string | null) ?? null,
      departmentName: (r.department_name as string | null) ?? null,
      earnings: num(r.earnings),
      deductions: num(r.deductions),
      netPay: num(r.net_pay),
      loansRecovered: num(r.loans_recovered),
      taxAmount: num(r.tax_amount),
      socialEmployee: num(r.social_employee),
      socialEmployer: num(r.social_employer),
      deductionComponents: compsByLine.get(r.id as string),
    }));
  }

  /**
   * تاريخ الترحيل: تاريخ الدفع إن حُدّد (FR-PAY-1)، وإلا نهاية الفترة.
   * لا نستخدم CURRENT_DATE أبداً — قيد رواتب بتاريخ طائش يفسد إقفال الشهر.
   */
  async postingDate(tx: PoolClient, runId: string): Promise<string> {
    const { rows } = await tx.query<{ date: string }>(
      `SELECT COALESCE(p.pay_date, p.end_date)::text AS date
         FROM public.hr_payroll_runs r
         JOIN public.hr_payroll_periods p ON p.id = r.period_id
        WHERE r.id = $1::uuid`,
      [runId],
    );
    return rows[0]?.date ?? businessTodayKey();
  }

  /* ------------------------- الربط بالمحاسبة ------------------------- */

  async listMappings(tx: PoolClient): Promise<MappingRow[]> {
    const { rows } = await tx.query(
      `SELECT m.role, m.account_code, a.name_ar AS account_name_ar,
              a.account_type, a.is_active, a.is_postable,
              m.updated_by, m.updated_at
         FROM public.hr_ledger_account_mappings m
         LEFT JOIN public.accounts a ON a.code = m.account_code
        ORDER BY m.role`,
    );
    return rows as MappingRow[];
  }

  /** يقرأ الربط ويتحقق من كل كود (موجود، نشط، قابل للترحيل) — كل شيء أم لا شيء. */
  async resolveMapping(
    tx: PoolClient,
  ): Promise<{ mapping: AccountMapping; roles: Record<string, string> }> {
    const rows = await this.listMappings(tx);
    const byRole = new Map<string, MappingRow>();
    for (const row of rows) byRole.set(row.role, row);

    const problems: string[] = [];
    for (const role of ACCRUAL_MAPPING_ROLES) {
      const row = byRole.get(role);
      if (!row) {
        problems.push(`الدور ${role} غير مربوط`);
        continue;
      }
      if (!row.account_name_ar) {
        problems.push(`${role}: الحساب ${row.account_code} غير موجود في دليل الحسابات`);
        continue;
      }
      if (row.is_active === false) {
        problems.push(`${role}: الحساب ${row.account_code} غير نشط`);
      }
      if (row.is_postable === false) {
        problems.push(`${role}: الحساب ${row.account_code} حساب تجميعي غير قابل للترحيل`);
      }
    }
    if (problems.length > 0) {
      throw new ValidationError(`ربط حسابات الرواتب غير مكتمل: ${problems.join(" · ")}`);
    }

    const roles: Record<string, string> = {};
    for (const [role, row] of byRole.entries()) roles[role] = row.account_code;
    // مصروف مكافأة نهاية الخدمة: إن لم يُربط صراحةً يسقط إلى مصروف الرواتب (5241 يُربط لاحقاً).
    if (!roles.EOS_EXPENSE) roles.EOS_EXPENSE = roles.SALARY_EXPENSE;

    const finesRow = byRole.get("FINES_INCOME");
    const finesIncome =
      finesRow &&
      finesRow.account_name_ar &&
      finesRow.is_active !== false &&
      finesRow.is_postable !== false
        ? finesRow.account_code
        : undefined;

    return {
      roles,
      mapping: {
        salaryExpense: roles.SALARY_EXPENSE,
        employerExpense: roles.EMPLOYER_CONTRIBUTION_EXPENSE,
        netPay: roles.NET_PAY,
        siEmployee: roles.SI_EMPLOYEE,
        siEmployer: roles.SI_EMPLOYER,
        incomeTax: roles.INCOME_TAX,
        otherDeduction: roles.OTHER_DEDUCTION,
        employeeLoan: roles.EMPLOYEE_LOAN,
        finesIncome,
      },
    };
  }

  async saveMapping(tx: PoolClient, userId: string, role: string, accountCode: string) {
    await tx.query(
      `INSERT INTO public.hr_ledger_account_mappings (role, account_code, updated_by, updated_at)
       VALUES ($1, $2, $3::uuid, now())
       ON CONFLICT (role) DO UPDATE
          SET account_code = EXCLUDED.account_code,
              updated_by = EXCLUDED.updated_by,
              updated_at = now()`,
      [role, accountCode, userId],
    );
  }

  /** مقابل كل دور: الحسابات القابلة للترحيل من نوعه المتوقع. */
  async listPostableAccounts(tx: PoolClient): Promise<PostableAccountRow[]> {
    const { rows } = await tx.query(
      `SELECT code, name_ar, account_type
         FROM public.accounts
        WHERE is_active AND is_postable
        ORDER BY code`,
    );
    return rows as PostableAccountRow[];
  }

  /* ------------------- كتابة حالة التشغيلة والتدقيق ------------------- */

  async markPosted(
    tx: PoolClient,
    runId: string,
    userId: string,
    journalEntryId: string,
  ): Promise<void> {
    // الشرط في SQL يفشل بصمت لو تغيّرت الحالة بين التحقق والكتابة —
    // فنرمي خطأً صريحاً بدل ترك تشغيلة "مُرحّلة" بلا حالة صحيحة.
    const { rowCount } = await tx.query(
      `UPDATE public.hr_payroll_runs
          SET status = 'POSTED',
              journal_entry_id = $2::uuid,
              posted_by = $3::uuid,
              posted_at = now(),
              version = version + 1,
              updated_at = now()
        WHERE id = $1::uuid
          AND status = 'APPROVED'`,
      [runId, journalEntryId, userId],
    );
    if (rowCount === 0) {
      throw new ConflictError("تغيرت حالة التشغيلة أثناء الترحيل — أعد المحاولة بعد تحديث الشاشة");
    }
  }

  async markReversed(
    tx: PoolClient,
    runId: string,
    userId: string,
    reversalEntryId: string,
  ): Promise<void> {
    await tx.query(
      `UPDATE public.hr_payroll_runs
          SET status = 'REVERSED',
              reversed_by_entry_id = $2::uuid,
              posted_by = COALESCE($3::uuid, posted_by),
              version = version + 1,
              updated_at = now()
        WHERE id = $1::uuid`,
      [runId, reversalEntryId, userId],
    );
  }

  async stampPostingAudit(
    tx: PoolClient,
    userId: string,
    action: string,
    runId: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    await tx.query(
      `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
       VALUES ($1::uuid, $2, 'hr_payroll_run', $3::uuid, $4::jsonb)`,
      [userId, action, runId, JSON.stringify(payload)],
    );
  }

  /* --------------------- عرض القيد وشاشة الرواتب --------------------- */

  async getEntryView(tx: PoolClient, entryId: string): Promise<JournalEntryViewRow | null> {
    const { rows } = await tx.query(
      `SELECT e.id::text, e.entry_number, e.entry_date::text, e.memo,
              e.status::text AS status, e.source_type, e.source_id::text AS source_id,
              e.total_debit::text AS total_debit, e.total_credit::text AS total_credit,
              e.created_at::text, e.reverses_id::text AS reverses_id
         FROM public.journal_entries e
        WHERE e.id = $1::uuid`,
      [entryId],
    );
    if (!rows[0]) return null;
    const r = rows[0];
    const { rows: reversals } = await tx.query<{ id: string }>(
      `SELECT id::text AS id FROM public.journal_entries WHERE reverses_id = $1::uuid LIMIT 1`,
      [entryId],
    );
    return {
      ...(r as unknown as JournalEntryViewRow),
      total_debit: num(r.total_debit),
      total_credit: num(r.total_credit),
      reversed_by_id: reversals[0]?.id ?? null,
    };
  }

  async getEntryLines(tx: PoolClient, entryId: string): Promise<JournalLineViewRow[]> {
    const { rows } = await tx.query(
      `SELECT l.id::text, a.code AS account_code, a.name_ar AS account_name_ar,
              a.account_type::text AS account_type, l.debit::text AS debit,
              l.credit::text AS credit, l.memo, l.partner_type, l.partner_id::text,
              l.cost_center_id::text AS cost_center_id, c.name_ar AS cost_center_name
         FROM public.journal_lines l
         JOIN public.accounts a ON a.id = l.account_id
         LEFT JOIN public.expense_cost_centers c ON c.id = l.cost_center_id
        WHERE l.entry_id = $1::uuid
        ORDER BY l.debit DESC, a.code`,
      [entryId],
    );
    return rows.map((r) => ({
      ...(r as unknown as JournalLineViewRow),
      debit: num(r.debit),
      credit: num(r.credit),
    }));
  }

  /** معرّف القيد الحالي للتشغيلة (إن وُجد) — للتشغيل الروتيني/idempotency. */
  async existingEntryId(tx: PoolClient, runId: string): Promise<string | null> {
    const { rows } = await tx.query<{ id: string | null }>(
      `SELECT journal_entry_id::text AS id FROM public.hr_payroll_runs WHERE id = $1::uuid`,
      [runId],
    );
    return rows[0]?.id ?? null;
  }

  /** قيد الاستحقاق النشط لهذه التشغيلة (غير المعكوس). */
  async activeAccrualEntry(tx: PoolClient, runId: string): Promise<string | null> {
    const { rows } = await tx.query<{ id: string }>(
      `SELECT id::text AS id
         FROM public.journal_entries
        WHERE source_type = 'hr_payroll_run'
          AND source_id = $1::uuid
          AND status <> 'REVERSED'
        ORDER BY created_at DESC
        LIMIT 1
        FOR UPDATE`,
      [runId],
    );
    return rows[0]?.id ?? null;
  }
}
