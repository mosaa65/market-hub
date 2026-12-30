import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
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
import {
  AccountingRepository,
  roundN,
  type JournalLineInput,
} from "../infrastructure/accounting.repository";
import { AccountingService } from "./accounting.service";
import type {
  CloseFiscalYearInput,
  OpenFiscalYearInput,
  ReopenFiscalYearInput,
} from "../dto/fiscal-year.dto";

export const FISCAL_CLOSE_SOURCE = "fiscal_year_close";
export const FISCAL_CLOSE_REVERSAL_SOURCE = "fiscal_year_close_reversal";
const RETAINED_EARNINGS = "3911";
const CURRENT_RESULT = "3921";

export type ChecklistSeverity = "blocker" | "warning" | "info" | "ok";
export interface ChecklistItem {
  key: string;
  severity: ChecklistSeverity;
  title: string;
  detail: string;
  count?: number;
  /** مسار الشاشة التي يُعالَج منها البند. */
  link?: string;
}

export interface ClosingLine {
  account_code: string;
  account_name: string;
  account_type: string;
  /** الرصيد قبل الإقفال (مدين − دائن). */
  balance: number;
  debit: number;
  credit: number;
  role: "revenue" | "expense" | "current_result" | "drawings" | "retained" | "drawings_target";
}

export interface FiscalYearSummary {
  year: number;
  status: "OPEN" | "CLOSED";
  periods_total: number;
  periods_closed: number;
  entries_count: number;
  total_debit: number;
  total_credit: number;
  revenue: number;
  expense: number;
  net_result: number;
  closing_entry_id: string | null;
  closing_entry_number: string | null;
  closed_at: string | null;
  closed_by_name: string | null;
  reopened_at: string | null;
  reopen_reason: string | null;
  reopen_count: number;
}

function money(n: number): string {
  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n);
}

/**
 * الإقفال السنوي وفق الممارسة المعتمدة في أنظمة ERP:
 *  1. فحص جاهزية (موانع + تنبيهات) قبل أي كتابة.
 *  2. قيد إقفال واحد بتاريخ 31/12 يصفّر الإيرادات والمصروفات (ونتيجة النشاط الجارية 3921)
 *     ويرحّل الصافي إلى الأرباح المحتجزة 3911، وإقفال المسحوبات اختياريًا.
 *  3. إقفال الفترات الاثنتي عشرة → قاعدة البيانات ترفض أي قيد بتاريخ السنة (بيع، شراء، سند…).
 *  4. فتح السنة التالية تلقائيًا إن لم تكن مفتوحة، حتى لا يتوقف البيع في 1 يناير.
 *  5. إعادة الفتح للمالك فقط، بسبب مكتوب، وبقيد عكسي للإقفال — لا حذف.
 * كل خطوة في معاملة واحدة، مسجلة في fiscal_year_events وaudit_logs.
 */
@Injectable()
export class FiscalYearService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly identityRepo: IdentityRepository,
    private readonly accountingRepo: AccountingRepository,
    private readonly accountingService: AccountingService,
  ) {}

  // ─── صلاحيات ──────────────────────────────────────────────────────────────
  private async assertFinanceRole(tx: PoolClient, session: ServerSession): Promise<void> {
    for (const r of ["owner", "manager", "accountant"]) {
      if (await this.identityRepo.hasRole(tx, session.userId, r)) return;
    }
    throw new AuthorizationError(
      "إدارة السنوات والفترات المالية متاحة للمالك والمدير والمحاسب فقط",
    );
  }

  private async assertOwner(tx: PoolClient, session: ServerSession): Promise<void> {
    if (await this.identityRepo.hasRole(tx, session.userId, "owner")) return;
    throw new AuthorizationError("إعادة فتح سنة مالية مقفلة صلاحية للمالك فقط");
  }

  /** يسمح لمعاملة الإقفال/إعادة الفتح وحدها بتغيير فترات سنة مقفلة. */
  private async enterMaintenance(tx: PoolClient): Promise<void> {
    await tx.query("SELECT set_config('app.fiscal_year_maintenance', 'on', true)");
  }

  private async ensureYearRow(tx: PoolClient, year: number): Promise<void> {
    await tx.query(
      `INSERT INTO public.fiscal_years (fiscal_year, status) VALUES ($1, 'OPEN')
       ON CONFLICT (fiscal_year) DO NOTHING`,
      [year],
    );
  }

  private async logEvent(
    tx: PoolClient,
    session: ServerSession,
    ev: {
      year: number;
      action: "YEAR_OPENED" | "YEAR_CLOSED" | "YEAR_REOPENED" | "PERIOD_CLOSED" | "PERIOD_OPENED";
      periodCode?: string | null;
      entryId?: string | null;
      entryNumber?: string | null;
      net?: number | null;
      reason?: string | null;
    },
  ): Promise<void> {
    await tx.query(
      `INSERT INTO public.fiscal_year_events
         (fiscal_year, action, period_code, journal_entry_id, journal_entry_number, net_result, reason, actor_id)
       VALUES ($1, $2, $3, $4::uuid, $5, $6, $7, $8::uuid)`,
      [
        ev.year,
        ev.action,
        ev.periodCode ?? null,
        ev.entryId ?? null,
        ev.entryNumber ?? null,
        ev.net ?? null,
        ev.reason ?? null,
        session.userId,
      ],
    );
  }

  private async createPeriods(tx: PoolClient, year: number): Promise<number> {
    const overlap = await tx.query(
      `SELECT 1 FROM public.fiscal_periods
        WHERE daterange(start_date, end_date, '[]') && daterange(make_date($1,1,1), make_date($1,12,31), '[]')
          AND fiscal_year <> $1
        LIMIT 1`,
      [year],
    );
    if (overlap.rows[0]) {
      throw new BusinessRuleError(`السنة ${year} تتداخل مع فترات مالية قائمة لسنة أخرى.`);
    }
    const { rowCount } = await tx.query(
      `INSERT INTO public.fiscal_periods (code, fiscal_year, period_no, start_date, end_date, status)
       SELECT to_char(g.d, 'YYYY-MM'), $1, EXTRACT(MONTH FROM g.d)::int, g.d::date,
              (date_trunc('month', g.d) + interval '1 month - 1 day')::date, 'OPEN'
         FROM generate_series(make_date($1,1,1), make_date($1,12,1), interval '1 month') AS g(d)
       ON CONFLICT (code) DO NOTHING`,
      [year],
    );
    await this.ensureYearRow(tx, year);
    return rowCount ?? 0;
  }

  // ─── قراءة: نظرة عامة على السنوات ────────────────────────────────────────
  async overview(session: ServerSession): Promise<{ years: FiscalYearSummary[]; today: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      // الملخص يكشف إيرادات ومصروفات كل سنة؛ ليس لكل مستخدم مصادَق.
      await this.assertFinanceRole(tx, session);
      const { rows } = await tx.query(
        `WITH yrs AS (
           SELECT fiscal_year AS y FROM public.fiscal_periods
           UNION SELECT fiscal_year FROM public.fiscal_years
         ),
         per AS (
           SELECT fiscal_year AS y, count(*)::int AS total,
                  count(*) FILTER (WHERE status = 'CLOSED')::int AS closed
             FROM public.fiscal_periods GROUP BY fiscal_year
         ),
         ent AS (
           SELECT EXTRACT(YEAR FROM je.entry_date)::int AS y,
                  count(*) FILTER (WHERE je.status = 'POSTED')::int AS cnt,
                  coalesce(sum(je.total_debit) FILTER (WHERE je.status IN ('POSTED','REVERSED')), 0) AS dr,
                  coalesce(sum(je.total_credit) FILTER (WHERE je.status IN ('POSTED','REVERSED')), 0) AS cr
             FROM public.journal_entries je
            WHERE coalesce(je.source_type, '') NOT IN ($1, $2)
            GROUP BY 1
         ),
         pnl AS (
           SELECT EXTRACT(YEAR FROM je.entry_date)::int AS y,
                  coalesce(sum(jl.credit - jl.debit) FILTER (WHERE a.account_type = 'REVENUE'), 0) AS rev,
                  coalesce(sum(jl.debit - jl.credit) FILTER (WHERE a.account_type = 'EXPENSE'), 0) AS exp
             FROM public.journal_lines jl
             JOIN public.journal_entries je ON je.id = jl.entry_id AND je.status IN ('POSTED','REVERSED')
             JOIN public.accounts a ON a.id = jl.account_id
            WHERE a.account_type IN ('REVENUE','EXPENSE')
              AND coalesce(je.source_type, '') NOT IN ($1, $2)
            GROUP BY 1
         )
         SELECT yrs.y AS year,
                coalesce(fy.status, 'OPEN') AS status,
                coalesce(per.total, 0) AS periods_total,
                coalesce(per.closed, 0) AS periods_closed,
                coalesce(ent.cnt, 0) AS entries_count,
                round(coalesce(ent.dr, 0), 2)::float8 AS total_debit,
                round(coalesce(ent.cr, 0), 2)::float8 AS total_credit,
                round(coalesce(pnl.rev, 0), 2)::float8 AS revenue,
                round(coalesce(pnl.exp, 0), 2)::float8 AS expense,
                fy.closing_entry_id::text, fy.closing_entry_number,
                fy.closed_at, pc.full_name AS closed_by_name,
                fy.reopened_at, fy.reopen_reason, coalesce(fy.reopen_count, 0) AS reopen_count,
                fy.net_result::float8 AS stored_net
           FROM yrs
           LEFT JOIN public.fiscal_years fy ON fy.fiscal_year = yrs.y
           LEFT JOIN per ON per.y = yrs.y
           LEFT JOIN ent ON ent.y = yrs.y
           LEFT JOIN pnl ON pnl.y = yrs.y
           LEFT JOIN public.profiles pc ON pc.id = fy.closed_by
          ORDER BY yrs.y DESC`,
        [FISCAL_CLOSE_SOURCE, FISCAL_CLOSE_REVERSAL_SOURCE],
      );
      const years: FiscalYearSummary[] = rows.map((r) => ({
        year: Number(r.year),
        status: r.status === "CLOSED" ? "CLOSED" : "OPEN",
        periods_total: Number(r.periods_total),
        periods_closed: Number(r.periods_closed),
        entries_count: Number(r.entries_count),
        total_debit: Number(r.total_debit),
        total_credit: Number(r.total_credit),
        revenue: Number(r.revenue),
        expense: Number(r.expense),
        net_result: roundN(Number(r.revenue) - Number(r.expense), 2),
        closing_entry_id: r.closing_entry_id ?? null,
        closing_entry_number: r.closing_entry_number ?? null,
        closed_at: r.closed_at ? new Date(r.closed_at).toISOString() : null,
        closed_by_name: r.closed_by_name ?? null,
        reopened_at: r.reopened_at ? new Date(r.reopened_at).toISOString() : null,
        reopen_reason: r.reopen_reason ?? null,
        reopen_count: Number(r.reopen_count ?? 0),
      }));
      return { years, today: businessTodayKey() };
    });
  }

  // ─── أرصدة الإقفال ───────────────────────────────────────────────────────
  /**
   * أرصدة حسابات النتيجة (إيراد/مصروف) والنتيجة الجارية (3921) والمسحوبات (32xx)
   * **داخل السنة فقط** — من 1/1 إلى 31/12. الحد الأدنى حاسم: بدونه تُضمّ
   * أرصدة سنوات سابقة غير مسجّلة كمقفلة إلى قيد الإقفال فيُقفلها خطأً.
   */
  private async closingBalances(tx: PoolClient, year: number, includeDrawings: boolean) {
    const { rows } = await tx.query<{
      code: string;
      name_ar: string;
      account_type: string;
      is_active: boolean;
      is_postable: boolean;
      bal: string;
    }>(
      `SELECT a.code, a.name_ar, a.account_type::text, a.is_active, a.is_postable,
              round(sum(jl.debit - jl.credit), 2)::text AS bal
         FROM public.journal_lines jl
         JOIN public.journal_entries je
           ON je.id = jl.entry_id AND je.status IN ('POSTED','REVERSED')
         JOIN public.accounts a ON a.id = jl.account_id
        WHERE je.entry_date BETWEEN make_date($1, 1, 1) AND make_date($1, 12, 31)
          AND (a.account_type IN ('REVENUE','EXPENSE')
               OR a.code = $2
               OR ($3 AND a.account_type = 'EQUITY' AND a.code LIKE '32%'))
        GROUP BY a.id, a.code, a.name_ar, a.account_type, a.is_active, a.is_postable
       HAVING round(sum(jl.debit - jl.credit), 2) <> 0
        ORDER BY a.code`,
      [year, CURRENT_RESULT, includeDrawings],
    );
    return rows.map((r) => ({ ...r, bal: Number(r.bal) }));
  }

  private buildClosingLines(
    year: number,
    balances: Awaited<ReturnType<FiscalYearService["closingBalances"]>>,
    drawingsTarget: "NONE" | "3111" | "3911",
    accountNames: Map<string, string>,
  ) {
    const lines: ClosingLine[] = [];
    let pnlSum = 0;
    let drawingsSum = 0;
    let revenue = 0;
    let expense = 0;
    for (const b of balances) {
      const isDrawings = b.account_type === "EQUITY" && b.code.startsWith("32");
      if (isDrawings && drawingsTarget === "NONE") continue;
      const role: ClosingLine["role"] = isDrawings
        ? "drawings"
        : b.account_type === "REVENUE"
          ? "revenue"
          : b.account_type === "EXPENSE"
            ? "expense"
            : "current_result";
      if (role === "revenue") revenue = roundN(revenue - b.bal, 2);
      if (role === "expense") expense = roundN(expense + b.bal, 2);
      if (isDrawings) drawingsSum = roundN(drawingsSum + b.bal, 2);
      else pnlSum = roundN(pnlSum + b.bal, 2);
      lines.push({
        account_code: b.code,
        account_name: b.name_ar,
        account_type: b.account_type,
        balance: b.bal,
        debit: b.bal < 0 ? -b.bal : 0,
        credit: b.bal > 0 ? b.bal : 0,
        role,
      });
    }
    // الصافي إلى الأرباح المحتجزة: مجموع الأرصدة الموجب = خسارة (مدين)، السالب = ربح (دائن).
    if (pnlSum !== 0) {
      lines.push({
        account_code: RETAINED_EARNINGS,
        account_name: accountNames.get(RETAINED_EARNINGS) ?? "أرباح محتجزة",
        account_type: "EQUITY",
        balance: 0,
        debit: pnlSum > 0 ? pnlSum : 0,
        credit: pnlSum < 0 ? -pnlSum : 0,
        role: "retained",
      });
    }
    if (drawingsSum !== 0 && drawingsTarget !== "NONE") {
      lines.push({
        account_code: drawingsTarget,
        account_name: accountNames.get(drawingsTarget) ?? drawingsTarget,
        account_type: "EQUITY",
        balance: 0,
        debit: drawingsSum > 0 ? drawingsSum : 0,
        credit: drawingsSum < 0 ? -drawingsSum : 0,
        role: "drawings_target",
      });
    }
    const totalDebit = roundN(
      lines.reduce((s, l) => s + l.debit, 0),
      2,
    );
    const totalCredit = roundN(
      lines.reduce((s, l) => s + l.credit, 0),
      2,
    );
    return {
      year,
      lines,
      revenue,
      expense,
      net: roundN(-pnlSum, 2),
      drawings: drawingsSum,
      totalDebit,
      totalCredit,
    };
  }

  private async accountNames(tx: PoolClient, codes: string[]) {
    const { rows } = await tx.query<{
      code: string;
      name_ar: string;
      is_active: boolean;
      is_postable: boolean;
    }>(
      `SELECT code, name_ar, is_active, is_postable FROM public.accounts WHERE code = ANY($1::text[])`,
      [codes],
    );
    return rows;
  }

  // ─── فحص الجاهزية ────────────────────────────────────────────────────────
  private async buildPreview(
    tx: PoolClient,
    year: number,
    drawingsTarget: "NONE" | "3111" | "3911",
  ) {
    const today = businessTodayKey();
    const closeDate = `${year}-12-31`;
    const checklist: ChecklistItem[] = [];

    const yr = await tx.query(`SELECT status FROM public.fiscal_years WHERE fiscal_year = $1`, [
      year,
    ]);
    const status: "OPEN" | "CLOSED" = yr.rows[0]?.status === "CLOSED" ? "CLOSED" : "OPEN";

    const per = await tx.query<{ total: number; closed: number; dec_status: string | null }>(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE status = 'CLOSED')::int AS closed,
              max(status) FILTER (WHERE make_date($1,12,31) BETWEEN start_date AND end_date) AS dec_status
         FROM public.fiscal_periods WHERE fiscal_year = $1`,
      [year],
    );
    const periodsTotal = Number(per.rows[0]?.total ?? 0);
    const periodsClosed = Number(per.rows[0]?.closed ?? 0);

    if (status === "CLOSED") {
      checklist.push({
        key: "already_closed",
        severity: "blocker",
        title: "السنة مقفلة بالفعل",
        detail: `السنة ${year} مقفلة. لتعديل أي حركة فيها يجب إعادة فتحها (للمالك فقط).`,
      });
    }

    if (periodsTotal === 0) {
      checklist.push({
        key: "no_periods",
        severity: "blocker",
        title: "لا توجد فترات للسنة",
        detail: `لم تُفتح السنة ${year} بعد. افتحها أولًا لإنشاء فتراتها الشهرية.`,
      });
    } else {
      checklist.push({
        key: "periods",
        severity: "ok",
        title: "الفترات الشهرية",
        detail: `${periodsClosed} من ${periodsTotal} فترة مقفلة — بقية الفترات تُقفل تلقائيًا مع الإقفال.`,
        count: periodsTotal,
      });
    }

    if (closeDate > today) {
      checklist.push({
        key: "year_not_ended",
        severity: "blocker",
        title: "السنة لم تنتهِ بعد",
        detail: `لا يُقفل العام قبل نهايته. يمكن الإقفال ابتداءً من ${year + 1}-01-01. يمكنك في الأثناء إقفال الأشهر المنتهية من جدول الفترات.`,
      });
    } else {
      checklist.push({
        key: "year_ended",
        severity: "ok",
        title: "انتهاء السنة",
        detail: `انتهت السنة في ${closeDate}.`,
      });
    }

    const prior = await tx.query<{ y: number }>(
      `SELECT y FROM (
         SELECT fiscal_year AS y FROM public.fiscal_periods WHERE fiscal_year < $1
         UNION SELECT fiscal_year FROM public.fiscal_years WHERE fiscal_year < $1
       ) s
       WHERE NOT EXISTS (SELECT 1 FROM public.fiscal_years fy WHERE fy.fiscal_year = s.y AND fy.status = 'CLOSED')
       ORDER BY y`,
      [year],
    );
    if (prior.rows.length > 0) {
      checklist.push({
        key: "prior_open",
        severity: "blocker",
        title: "سنوات سابقة غير مقفلة",
        detail: `يجب إقفال السنوات بالترتيب. أقفل أولًا: ${prior.rows.map((r) => r.y).join("، ")}.`,
        count: prior.rows.length,
      });
    } else {
      checklist.push({
        key: "prior_closed",
        severity: "ok",
        title: "تسلسل الإقفال",
        detail: "لا توجد سنة سابقة مفتوحة.",
      });
    }

    // توازن الدفتر حتى تاريخ الإقفال.
    const bal = await tx.query<{ dr: string; cr: string }>(
      `SELECT round(coalesce(sum(jl.debit), 0), 2)::text AS dr, round(coalesce(sum(jl.credit), 0), 2)::text AS cr
         FROM public.journal_lines jl
         JOIN public.journal_entries je ON je.id = jl.entry_id AND je.status IN ('POSTED','REVERSED')
        WHERE je.entry_date <= make_date($1, 12, 31)`,
      [year],
    );
    const dr = Number(bal.rows[0]?.dr ?? 0);
    const cr = Number(bal.rows[0]?.cr ?? 0);
    if (Math.abs(dr - cr) >= 0.01) {
      checklist.push({
        key: "ledger_unbalanced",
        severity: "blocker",
        title: "الدفتر غير متوازن",
        detail: `مجموع المدين ${money(dr)} لا يساوي مجموع الدائن ${money(cr)} حتى ${closeDate}. راجع ميزان المراجعة.`,
        link: "/trial-balance",
      });
    } else {
      checklist.push({
        key: "ledger_balanced",
        severity: "ok",
        title: "توازن الدفتر",
        detail: `المدين = الدائن = ${money(dr)} حتى ${closeDate}.`,
      });
    }

    // فترات ناقصة: السنة تحتاج 12 فترة تغطي كل يوم من 1/1 إلى 31/12.
    if (periodsTotal > 0 && periodsTotal < 12) {
      checklist.push({
        key: "incomplete_periods",
        severity: "blocker",
        title: "فترات السنة غير مكتملة",
        detail: `السنة ${year} فيها ${periodsTotal} فترة فقط من 12. أي تاريخ بلا فترة لا يُسمح بترحيله، فأكمل الفترات الناقصة أولًا.`,
        link: "/fiscal-periods",
      });
    }

    // تغطية كاملة: مجموع أيام الفترات يجب أن يغطي أيام السنة بلا فراغات ولا تداخل.
    if (periodsTotal > 0) {
      const cov = await tx.query<{ days: number; overlaps: number }>(
        `SELECT
            coalesce((SELECT sum(end_date - start_date + 1)::int FROM public.fiscal_periods WHERE fiscal_year = $1), 0) AS days,
            (SELECT count(*)::int
               FROM public.fiscal_periods p
               JOIN public.fiscal_periods q
                 ON q.fiscal_year = p.fiscal_year AND q.id <> p.id
                AND daterange(q.start_date, q.end_date, '[]') && daterange(p.start_date, p.end_date, '[]')
              WHERE p.fiscal_year = $1) AS overlaps`,
        [year],
      );
      const days = Number(cov.rows[0]?.days ?? 0);
      const overlaps = Number(cov.rows[0]?.overlaps ?? 0);
      if (overlaps > 0) {
        checklist.push({
          key: "periods_overlap",
          severity: "blocker",
          title: "فترات متداخلة",
          detail: `توجد فترات مالية متداخلة داخل ${year} — يجب ألا يقع أي تاريخ في أكثر من فترة واحدة.`,
          link: "/fiscal-periods",
        });
      } else if (days !== 365 && days !== 366) {
        checklist.push({
          key: "periods_gap",
          severity: "blocker",
          title: "فجوات في تغطية السنة",
          detail: `مجموع أيام الفترات ${days} يومًا بدل 365/366 — توجد أيام من ${year} بلا فترة مالية لا يمكن الترحيل فيها.`,
          link: "/fiscal-periods",
        });
      }
    }

    // قيود مرجّحة داخل السنة لكن بلا فترة تغطي تاريخها (لا يمكن أن تُقفل بأمان).
    const orphan = await tx.query<{ n: number }>(
      `SELECT count(*)::int AS n
         FROM public.journal_entries je
        WHERE je.status IN ('POSTED','REVERSED')
          AND je.entry_date BETWEEN make_date($1,1,1) AND make_date($1,12,31)
          AND NOT EXISTS (
            SELECT 1 FROM public.fiscal_periods p
             WHERE je.entry_date BETWEEN p.start_date AND p.end_date)`,
      [year],
    );
    if (Number(orphan.rows[0]?.n ?? 0) > 0) {
      checklist.push({
        key: "entries_without_period",
        severity: "blocker",
        title: "قيود بلا فترة مالية",
        detail: `${orphan.rows[0].n} قيد بتاريخ داخل ${year} بلا فترة تغطي تاريخه — أكمل الفترات ثم أعد المحاولة.`,
        count: Number(orphan.rows[0].n),
        link: "/fiscal-periods",
      });
    }

    // قيود غير متوازنة داخل السنة (خلل بيانات): الإقفال يُبطلها، فيجب إصلاحها أولًا.
    const unbal = await tx.query<{ n: number }>(
      `SELECT count(*)::int AS n
         FROM public.journal_entries je
        WHERE je.status IN ('POSTED','REVERSED')
          AND je.entry_date BETWEEN make_date($1,1,1) AND make_date($1,12,31)
          AND round(je.total_debit, 2) <> round(je.total_credit, 2)`,
      [year],
    );
    if (Number(unbal.rows[0]?.n ?? 0) > 0) {
      checklist.push({
        key: "unbalanced_entries",
        severity: "blocker",
        title: "قيود غير متوازنة",
        detail: `${unbal.rows[0].n} قيد داخل ${year} مجموع مدينه لا يساوي دائنه — صحّحها قبل الإقفال.`,
        count: Number(unbal.rows[0].n),
        link: "/trial-balance",
      });
    }

    // أرصدة أصول/خصوم بعملة أجنبية في السنة ما زالت بحاجة إلى إعادة تقييم.
    // نفس شرط queryForeignBalances في FxService (سطور قيود مرجّحة ومقومة بعملة أجنبية).
    const fxForeign = await tx.query<{ n: number }>(
      `SELECT count(DISTINCT a.code)::int AS n
         FROM public.journal_lines jl
         JOIN public.journal_entries je
           ON je.id = jl.entry_id AND je.status IN ('POSTED','REVERSED')
         JOIN public.accounts a ON a.id = jl.account_id
        WHERE je.entry_date BETWEEN make_date($1,1,1) AND make_date($1,12,31)
          AND jl.currency_code <> (
                SELECT upper(btrim(currency)) FROM public.company_settings ORDER BY id LIMIT 1
              )::char(3)
          AND a.account_type IN ('ASSET','LIABILITY')`,
      [year],
    );
    if (Number(fxForeign.rows[0]?.n ?? 0) > 0) {
      checklist.push({
        key: "fx_foreign_balances",
        severity: "warning",
        title: "أرصدة بعملات أجنبية",
        detail: `${fxForeign.rows[0].n} حساب بأصول/خصوم بعملة أجنبية خلال ${year}. يُنصح بتشغيل إعادة تقييم فروق العملة بتاريخ ${closeDate} قبل الإقفال حتى لا تُقفل السنة بفروق غير محققة.`,
        count: Number(fxForeign.rows[0].n),
        link: "/fx-revaluation",
      });
    }

    // إعادة تقييم عملة مرحّلة داخل السنة تُرحّل فروق غير محققة متاحة.
    const fxRevals = await tx.query<{ n: number }>(
      `SELECT count(*)::int AS n
         FROM public.fx_revaluations r
        WHERE r.revaluation_date BETWEEN make_date($1,1,1) AND make_date($1,12,31)
          AND r.status = 'POSTED'`,
      [year],
    );
    if (Number(fxRevals.rows[0]?.n ?? 0) > 0) {
      checklist.push({
        key: "fx_revaluations_posted",
        severity: "info",
        title: "إعادات تقييم عملة مرحّلة",
        detail: `${fxRevals.rows[0].n} إعادة تقييم عملة مرحّلة داخل ${year} — ستدخل فروقها غير المحققة في نتيجة السنة المقفلة.`,
        count: Number(fxRevals.rows[0].n),
        link: "/fx-revaluation",
      });
    }

    // مستندات معلّقة داخل السنة.
    const pending = await tx.query<{
      sales_drafts: number;
      purchase_drafts: number;
      journal_drafts: number;
      unposted_sales: number;
    }>(
      `SELECT
         (SELECT count(*)::int FROM public.sales_invoices
           WHERE status = 'draft'
             AND (created_at AT TIME ZONE public.business_timezone())::date BETWEEN make_date($1,1,1) AND make_date($1,12,31)) AS sales_drafts,
         (SELECT count(*)::int FROM public.purchase_invoices
           WHERE status = 'draft'
             AND (created_at AT TIME ZONE public.business_timezone())::date BETWEEN make_date($1,1,1) AND make_date($1,12,31)) AS purchase_drafts,
         (SELECT count(*)::int FROM public.journal_entries
           WHERE status = 'DRAFT' AND entry_date BETWEEN make_date($1,1,1) AND make_date($1,12,31)) AS journal_drafts,
         (SELECT count(*)::int FROM public.invoice_ledger_status ils
            JOIN public.sales_invoices si ON si.id = ils.invoice_id
           WHERE ils.ledger_state = 'NOT_POSTED'
             AND (si.created_at AT TIME ZONE public.business_timezone())::date BETWEEN make_date($1,1,1) AND make_date($1,12,31)) AS unposted_sales`,
      [year],
    );
    const p = pending.rows[0] ?? {
      sales_drafts: 0,
      purchase_drafts: 0,
      journal_drafts: 0,
      unposted_sales: 0,
    };
    const pend = (
      key: string,
      count: number,
      title: string,
      detail: string,
      okDetail: string,
      link: string,
    ) =>
      checklist.push(
        count > 0
          ? {
              key,
              severity: "warning",
              title,
              detail: detail.replace("{n}", String(count)),
              count,
              link,
            }
          : { key, severity: "ok", title, detail: okDetail },
      );
    pend(
      "unposted_sales",
      Number(p.unposted_sales),
      "فواتير نهائية غير مرحّلة",
      "{n} فاتورة مبيعات نهائية بلا قيد أستاذ. بعد الإقفال لن يمكن ترحيلها بتاريخها.",
      "كل الفواتير النهائية مرحّلة إلى الأستاذ.",
      "/general-ledger",
    );
    pend(
      "sales_drafts",
      Number(p.sales_drafts),
      "مسودات مبيعات",
      "{n} مسودة فاتورة مبيعات بتاريخ السنة. لن يمكن اعتمادها بتاريخها بعد الإقفال.",
      "لا توجد مسودات مبيعات.",
      "/sales",
    );
    pend(
      "purchase_drafts",
      Number(p.purchase_drafts),
      "مسودات مشتريات",
      "{n} مسودة فاتورة مشتريات بتاريخ السنة.",
      "لا توجد مسودات مشتريات.",
      "/purchases",
    );
    pend(
      "journal_drafts",
      Number(p.journal_drafts),
      "قيود يومية غير مرحّلة",
      "{n} قيد يومية بحالة مسودة داخل السنة.",
      "لا توجد قيود مسودة.",
      "/daily-journal",
    );

    // أرصدة الإقفال وسلامة الحسابات.
    const balances = await this.closingBalances(tx, year, drawingsTarget !== "NONE");
    const required = [RETAINED_EARNINGS, ...(drawingsTarget !== "NONE" ? [drawingsTarget] : [])];
    const accounts = await this.accountNames(tx, required);
    const names = new Map(accounts.map((a) => [a.code, a.name_ar]));
    for (const code of required) {
      const acc = accounts.find((a) => a.code === code);
      if (!acc || !acc.is_active || !acc.is_postable) {
        checklist.push({
          key: `account_${code}`,
          severity: "blocker",
          title: `الحساب ${code} غير جاهز`,
          detail: `حساب ${code === RETAINED_EARNINGS ? "الأرباح المحتجزة" : "رأس المال"} (${code}) غير موجود أو غير نشط أو غير قابل للترحيل في الدليل.`,
          link: "/accounts",
        });
      }
    }
    const badAccounts = balances.filter((b) => !b.is_active || !b.is_postable);
    if (badAccounts.length > 0) {
      checklist.push({
        key: "inactive_balances",
        severity: "blocker",
        title: "حسابات موقوفة لها أرصدة",
        detail: `فعّل هذه الحسابات مؤقتًا ليُقفل رصيدها: ${badAccounts.map((b) => `${b.code} ${b.name_ar}`).join("، ")}.`,
        count: badAccounts.length,
        link: "/accounts",
      });
    }

    const closing = this.buildClosingLines(year, balances, drawingsTarget, names);

    const next = await tx.query(
      `SELECT count(*)::int AS n FROM public.fiscal_periods WHERE fiscal_year = $1`,
      [year + 1],
    );
    if (Number(next.rows[0]?.n ?? 0) === 0) {
      checklist.push({
        key: "next_year",
        severity: "info",
        title: `السنة ${year + 1} غير مفتوحة`,
        detail: `ستُفتح السنة ${year + 1} تلقائيًا بفتراتها الاثنتي عشرة حتى لا يتوقف البيع والشراء.`,
      });
    }

    const blockers = checklist.filter((c) => c.severity === "blocker").length;
    const warnings = checklist.filter((c) => c.severity === "warning").length;
    return {
      year,
      status,
      closeDate,
      periodsTotal,
      periodsClosed,
      checklist,
      blockers,
      warnings,
      canClose: blockers === 0,
      closing,
    };
  }

  async preview(session: ServerSession, year: number, drawingsTarget: "NONE" | "3111" | "3911") {
    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      throw new ValidationError("السنة المالية غير صالحة");
    }
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertFinanceRole(tx, session);
      return this.buildPreview(tx, year, drawingsTarget);
    });
  }

  async events(session: ServerSession, year: number | null) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertFinanceRole(tx, session);
      const { rows } = await tx.query(
        `SELECT e.id::text, e.fiscal_year, e.action, e.period_code, e.journal_entry_id::text,
                e.journal_entry_number, e.net_result::float8, e.reason, e.created_at,
                p.full_name AS actor_name
           FROM public.fiscal_year_events e
           LEFT JOIN public.profiles p ON p.id = e.actor_id
          WHERE ($1::int IS NULL OR e.fiscal_year = $1)
          ORDER BY e.created_at DESC
          LIMIT 300`,
        [year],
      );
      return rows.map((r) => ({ ...r, created_at: new Date(r.created_at).toISOString() }));
    });
  }

  // ─── فتح سنة ─────────────────────────────────────────────────────────────
  async openYear(session: ServerSession, input: OpenFiscalYearInput) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertFinanceRole(tx, session);
      const existing = await tx.query(
        `SELECT count(*)::int AS n FROM public.fiscal_periods WHERE fiscal_year = $1`,
        [input.year],
      );
      if (Number(existing.rows[0]?.n ?? 0) >= 12) {
        throw new BusinessRuleError(`السنة ${input.year} مفتوحة بالفعل بفتراتها الاثنتي عشرة.`);
      }
      const created = await this.createPeriods(tx, input.year);
      await this.logEvent(tx, session, { year: input.year, action: "YEAR_OPENED" });
      await this.accountingRepo.insertAudit(
        tx,
        "fiscal_year.opened",
        "fiscal_year",
        session.userId,
        session.userId,
        {
          year: input.year,
          periods_created: created,
        },
      );
      return { year: input.year, periodsCreated: created };
    });
  }

  // ─── الإقفال ─────────────────────────────────────────────────────────────
  async closeYear(session: ServerSession, input: CloseFiscalYearInput) {
    if (input.confirmYear !== input.year) {
      throw new ValidationError("اكتب رقم السنة نفسه لتأكيد الإقفال");
    }
    const target = input.drawingsTarget ?? "NONE";
    return this.txRunner.withTransaction({ statementTimeoutMs: 120_000 }, async (tx) => {
      await this.assertFinanceRole(tx, session);
      // قفل استشاري على السنة: يمنع إقفالين متزامنين.
      await tx.query("SELECT pg_advisory_xact_lock(hashtext('fiscal_year_close'), $1)", [
        input.year,
      ]);
      await this.ensureYearRow(tx, input.year);
      await tx.query(`SELECT 1 FROM public.fiscal_years WHERE fiscal_year = $1 FOR UPDATE`, [
        input.year,
      ]);

      const preview = await this.buildPreview(tx, input.year, target);
      if (!preview.canClose) {
        const first = preview.checklist.find((c) => c.severity === "blocker");
        throw new BusinessRuleError(
          first ? `${first.title}: ${first.detail}` : "السنة غير جاهزة للإقفال",
        );
      }
      if (preview.warnings > 0 && !input.acknowledgeWarnings) {
        throw new BusinessRuleError(
          "توجد تنبيهات في قائمة الجاهزية — راجعها ووافق عليها قبل الإقفال",
        );
      }

      await this.enterMaintenance(tx);
      // ديسمبر يجب أن يكون مفتوحًا لحظة كتابة قيد 31/12 (حتى لو أُقفل يدويًا قبلها).
      await tx.query(
        `UPDATE public.fiscal_periods SET status = 'OPEN', closed_at = NULL, closed_by = NULL
          WHERE fiscal_year = $1 AND make_date($1,12,31) BETWEEN start_date AND end_date AND status = 'CLOSED'`,
        [input.year],
      );

      let entryId: string | null = null;
      let entryNumber: string | null = null;
      const c = preview.closing;
      if (c.lines.length >= 2) {
        if (c.totalDebit !== c.totalCredit) {
          throw new BusinessRuleError(
            `قيد الإقفال غير متوازن (مدين ${money(c.totalDebit)} / دائن ${money(c.totalCredit)})`,
          );
        }
        const lines: JournalLineInput[] = c.lines.map((l) => ({
          account_code: l.account_code,
          debit: l.debit,
          credit: l.credit,
          memo:
            l.role === "retained"
              ? `نتيجة سنة ${input.year} — ${c.net >= 0 ? "ربح" : "خسارة"} محوّل إلى الأرباح المحتجزة`
              : l.role === "drawings_target"
                ? `إقفال مسحوبات سنة ${input.year}`
                : `إقفال سنة ${input.year} — ${l.account_name}`,
        }));
        const res = await this.accountingService.createJournalEntryInner(tx, session, {
          memo: `قيد إقفال السنة المالية ${input.year}${input.notes ? ` — ${input.notes}` : ""}`,
          entryDate: preview.closeDate,
          sourceType: FISCAL_CLOSE_SOURCE,
          sourceId: null,
          isSystem: true,
          isReversal: false,
          lines,
        });
        entryId = res.entryId;
        entryNumber = res.entryNumber;
      }

      // إقفال كل فترات السنة: من هنا ترفض القاعدة أي ترحيل بتاريخها.
      await tx.query(
        `UPDATE public.fiscal_periods
            SET status = 'CLOSED', closed_at = coalesce(closed_at, now()), closed_by = coalesce(closed_by, $2::uuid)
          WHERE fiscal_year = $1 AND status <> 'CLOSED'`,
        [input.year, session.userId],
      );

      await tx.query(
        `UPDATE public.fiscal_years
            SET status = 'CLOSED', closing_entry_id = $2::uuid, closing_entry_number = $3,
                revenue_total = $4, expense_total = $5, net_result = $6,
                drawings_total = $7, drawings_target_code = $8,
                closed_at = now(), closed_by = $9::uuid, notes = $10, updated_at = now()
          WHERE fiscal_year = $1`,
        [
          input.year,
          entryId,
          entryNumber,
          c.revenue,
          c.expense,
          c.net,
          target === "NONE" ? 0 : c.drawings,
          target === "NONE" ? null : target,
          session.userId,
          input.notes ?? null,
        ],
      );

      // فتح السنة التالية إن لم تكن مفتوحة — لا يتوقف البيع في أول يوم.
      let nextOpened = false;
      const next = await tx.query(
        `SELECT count(*)::int AS n FROM public.fiscal_periods WHERE fiscal_year = $1`,
        [input.year + 1],
      );
      if (Number(next.rows[0]?.n ?? 0) === 0) {
        await this.createPeriods(tx, input.year + 1);
        await this.logEvent(tx, session, {
          year: input.year + 1,
          action: "YEAR_OPENED",
          reason: "فتح تلقائي مع إقفال السنة السابقة",
        });
        nextOpened = true;
      } else {
        await this.ensureYearRow(tx, input.year + 1);
      }

      await this.logEvent(tx, session, {
        year: input.year,
        action: "YEAR_CLOSED",
        entryId,
        entryNumber,
        net: c.net,
        reason: input.notes ?? null,
      });
      await this.accountingRepo.insertAudit(
        tx,
        "fiscal_year.closed",
        "fiscal_year",
        entryId ?? session.userId,
        session.userId,
        {
          year: input.year,
          entry_number: entryNumber,
          revenue: c.revenue,
          expense: c.expense,
          net: c.net,
          drawings_target: target,
          drawings: c.drawings,
          warnings_acknowledged: preview.warnings,
        },
      );

      return {
        year: input.year,
        entryId,
        entryNumber,
        revenue: c.revenue,
        expense: c.expense,
        net: c.net,
        nextYearOpened: nextOpened,
      };
    });
  }

  // ─── إعادة الفتح ─────────────────────────────────────────────────────────
  async reopenYear(session: ServerSession, input: ReopenFiscalYearInput) {
    return this.txRunner.withTransaction({ statementTimeoutMs: 120_000 }, async (tx) => {
      await this.assertOwner(tx, session);
      await tx.query("SELECT pg_advisory_xact_lock(hashtext('fiscal_year_close'), $1)", [
        input.year,
      ]);
      const { rows } = await tx.query(
        `SELECT fiscal_year, status, closing_entry_id::text FROM public.fiscal_years WHERE fiscal_year = $1 FOR UPDATE`,
        [input.year],
      );
      const fy = rows[0];
      if (!fy) throw new NotFoundError("fiscal year", String(input.year));
      if (fy.status !== "CLOSED") throw new BusinessRuleError(`السنة ${input.year} ليست مقفلة.`);

      const later = await tx.query(
        `SELECT fiscal_year FROM public.fiscal_years WHERE fiscal_year > $1 AND status = 'CLOSED' ORDER BY fiscal_year`,
        [input.year],
      );
      if (later.rows.length > 0) {
        throw new BusinessRuleError(
          `أعد فتح السنوات اللاحقة أولًا (${later.rows.map((r) => r.fiscal_year).join("، ")}) — الإقفال وإعادة الفتح بالتسلسل.`,
        );
      }

      await this.enterMaintenance(tx);
      await tx.query(
        `UPDATE public.fiscal_periods SET status = 'OPEN', closed_at = NULL, closed_by = NULL
          WHERE fiscal_year = $1 AND status = 'CLOSED'`,
        [input.year],
      );

      let reversalNumber: string | null = null;
      let reversalId: string | null = null;
      if (fy.closing_entry_id) {
        const entry = await this.accountingRepo.lockEntry(tx, fy.closing_entry_id);
        if (entry && entry.status === "POSTED") {
          const orig = await this.accountingRepo.entryLines(tx, fy.closing_entry_id);
          const rev = await this.accountingService.createJournalEntryInner(tx, session, {
            memo: `عكس قيد إقفال السنة ${input.year} (${entry.entry_number}) — ${input.reason}`,
            entryDate: `${input.year}-12-31`,
            sourceType: FISCAL_CLOSE_REVERSAL_SOURCE,
            sourceId: fy.closing_entry_id,
            isSystem: true,
            isReversal: true,
            lines: orig.map((l) => ({
              account_code: l.account_code,
              debit: Number(l.credit ?? 0),
              credit: Number(l.debit ?? 0),
              memo: `عكس إقفال ${input.year}`,
            })),
          });
          await this.accountingRepo.markReversed(tx, fy.closing_entry_id, rev.entryId);
          reversalId = rev.entryId;
          reversalNumber = rev.entryNumber;
        }
      }

      await tx.query(
        `UPDATE public.fiscal_years
            SET status = 'OPEN', closing_entry_id = NULL, closing_entry_number = NULL,
                revenue_total = 0, expense_total = 0, net_result = 0, drawings_total = 0,
                drawings_target_code = NULL, closed_at = NULL, closed_by = NULL,
                reopened_at = now(), reopened_by = $2::uuid, reopen_reason = $3,
                reopen_count = reopen_count + 1, updated_at = now()
          WHERE fiscal_year = $1`,
        [input.year, session.userId, input.reason],
      );
      await this.logEvent(tx, session, {
        year: input.year,
        action: "YEAR_REOPENED",
        entryId: reversalId,
        entryNumber: reversalNumber,
        reason: input.reason,
      });
      await this.accountingRepo.insertAudit(
        tx,
        "fiscal_year.reopened",
        "fiscal_year",
        reversalId ?? session.userId,
        session.userId,
        {
          year: input.year,
          reversal_entry_number: reversalNumber,
          reason: input.reason,
        },
      );
      return { year: input.year, reversalEntryNumber: reversalNumber };
    });
  }

  // ─── فتح/إقفال فترة شهرية ───────────────────────────────────────────────
  async setPeriodStatus(
    session: ServerSession,
    input: { periodId?: string; status?: "OPEN" | "CLOSED" },
  ) {
    if (!input.periodId || (input.status !== "OPEN" && input.status !== "CLOSED")) {
      throw new ValidationError("معرف الفترة والحالة مطلوبان");
    }
    const periodId = input.periodId;
    const status = input.status;
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertFinanceRole(tx, session);
      const { rows } = await tx.query(
        `SELECT p.id::text, p.code, p.fiscal_year, p.status, coalesce(fy.status, 'OPEN') AS year_status
           FROM public.fiscal_periods p
           LEFT JOIN public.fiscal_years fy ON fy.fiscal_year = p.fiscal_year
          WHERE p.id = $1::uuid
          FOR UPDATE OF p`,
        [periodId],
      );
      const period = rows[0];
      if (!period) throw new NotFoundError("fiscal period", periodId);
      if (period.status === status) return { changed: false };
      if (period.year_status === "CLOSED") {
        throw new BusinessRuleError(
          `السنة ${period.fiscal_year} مقفلة رسميًا. لا تُفتح فتراتها إلا بإعادة فتح السنة (للمالك فقط).`,
        );
      }
      await tx.query(
        `UPDATE public.fiscal_periods
            SET status = $2,
                closed_at = CASE WHEN $2 = 'CLOSED' THEN now() ELSE NULL END,
                closed_by = CASE WHEN $2 = 'CLOSED' THEN $3::uuid ELSE NULL END
          WHERE id = $1::uuid`,
        [periodId, status, session.userId],
      );
      await this.logEvent(tx, session, {
        year: Number(period.fiscal_year),
        action: status === "CLOSED" ? "PERIOD_CLOSED" : "PERIOD_OPENED",
        periodCode: period.code,
      });
      await this.accountingRepo.insertAudit(
        tx,
        "accounting.period.status_changed",
        "fiscal_period",
        periodId,
        session.userId,
        {
          code: period.code,
          old_status: period.status,
          new_status: status,
        },
      );
      return { changed: true };
    });
  }
}
