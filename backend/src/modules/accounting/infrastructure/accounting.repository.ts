import { Injectable } from "@nestjs/common";
import { readBaseCurrency } from "../../../common/money";
import type { PoolClient } from "pg";
import { businessTodayKey } from "../../../core/database/business-time";
import { BusinessRuleError } from "../../../core/errors/domain-error";

export interface JournalLineInput {
  account_code: string;
  debit?: number;
  credit?: number;
  partner_type?: string | null;
  partner_id?: string | null;
  memo?: string | null;
  /**
   * بُعد مركز التكلفة — اختياري. يُستخدم للتوزيع الإداري (رواتب، مصروفات)
   * ويبقى NULL في كل المسارات الأخرى. أُضيف في المرحلة 6 دون تغيير سلوك
   * أي مستدعٍ قائم.
   */
  cost_center_id?: string | null;
  /** بُعد المشروع — اختياري، نفس المنطق. */
  project_id?: string | null;
  /** عملة السطر (ISO 4217). إن غابت يُستخدم عملة القيد ثم العملة الأساسية. */
  currency_code?: string | null;
  /** سعر الصرف المجمّد للسطر: 1 وحدة من currency_code = exchange_rate من الأساسي. */
  exchange_rate?: number | null;
  /** المبلغ المدين بالعملة الأصلية (اختياري — يُشتق من debit/rate إن غاب). */
  original_debit?: number | null;
  /** المبلغ الدائن بالعملة الأصلية (اختياري — يُشتق من credit/rate إن غاب). */
  original_credit?: number | null;
  /** يُملأ فقط على سطور قيود إعادة التقييم لربط التعديل الأساسي بالعملة الأجنبية دون تشويه رصيدها الأصلي. */
  reval_currency_code?: string | null;
}

export function roundN(value: number, digits: number): number {
  const f = Math.pow(10, digits);
  const r = Math.round((Math.abs(value) + Number.EPSILON) * f) / f;
  return value < 0 ? -r : r;
}

@Injectable()
export class AccountingRepository {
  async assertPeriodOpen(tx: PoolClient, date: string | null): Promise<void> {
    // التاريخ الفارغ يعني تاريخ التشغيل الحالي، ولا يجوز تجاوز فحص الفترة بسببه.
    const effectiveDate = date?.trim() || businessTodayKey();
    const { rows } = await tx.query<{ status: string | null }>(
      `SELECT status::text FROM public.fiscal_periods
        WHERE $1::date BETWEEN start_date AND end_date LIMIT 1`,
      [effectiveDate],
    );
    if (!rows[0]) {
      throw new BusinessRuleError(`لا توجد فترة مالية تغطي التاريخ ${effectiveDate}.`);
    }
    const status = rows[0]?.status ?? null;
    if (status === "CLOSED") {
      throw new BusinessRuleError(
        `الفترة المالية المحتوية على ${effectiveDate} مقفلة. لا يمكن الترحيل بتاريخ مقفول.`,
      );
    }
  }

  async nextJournalNumber(tx: PoolClient, date: string): Promise<string> {
    const { rows } = await tx.query<{ n: string }>(
      "SELECT public.next_journal_number($1::date) AS n",
      [date],
    );
    return rows[0].n;
  }

  async insertJournalEntry(
    tx: PoolClient,
    args: {
      entryNumber: string;
      entryDate: string;
      memo: string;
      sourceType: string | null;
      sourceId: string | null;
      isSystem: boolean;
      createdBy: string;
      /** عملة القيد (ISO 4217). افتراضي العملة الأساسية. */
      currencyCode?: string | null;
      /** سعر الصرف المجمّد للقيد. افتراضي 1. */
      exchangeRate?: number | null;
      /** عملة الأساس وقت إنشاء القيد (Snapshot). افتراضي العملة الأساسية. */
      baseCurrencyCode?: string | null;
      /** معرّف الشركة (المرحلة 10) — NULL = المنشأة الحالية الأحادية (مشترك). */
      companyId?: string | null;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.journal_entries
         (entry_number, entry_date, memo, source_type, source_id, is_system, created_by,
          currency_code, exchange_rate, base_currency_code, company_id)
       VALUES ($1, $2::date, $3, $4, $5::uuid, $6, $7::uuid,
               $8::char(3), $9::numeric, $10::char(3), $11::uuid)
       RETURNING id::text AS id`,
      [
        args.entryNumber,
        args.entryDate,
        args.memo,
        args.sourceType,
        args.sourceId,
        args.isSystem,
        args.createdBy,
        args.currencyCode ?? null,
        args.exchangeRate ?? 1,
        args.baseCurrencyCode ?? null,
        args.companyId ?? null,
      ],
    );
    return rows[0].id;
  }

  /**
   * العملة الأساسية للمنشأة من company_settings.currency.
   * Y5: إعداد مفقود/تالف يُرفض صراحةً بدل افتراض YER صامت.
   */
  async getBaseCurrency(tx: PoolClient): Promise<string> {
    return readBaseCurrency(tx as any);
  }

  async insertJournalLines(
    tx: PoolClient,
    entryId: string,
    lines: JournalLineInput[],
  ): Promise<number> {
    const { rowCount } = await tx.query(
      `INSERT INTO public.journal_lines
         (entry_id, account_id, debit, credit, memo, partner_type, partner_id,
          cost_center_id, project_id, currency_code, exchange_rate, original_debit, original_credit,
          reval_currency_code)
       SELECT $1::uuid, a.id,
              coalesce(l.debit, 0)::numeric,
              coalesce(l.credit, 0)::numeric,
              nullif(btrim(coalesce(l.memo, '')), ''),
              nullif(btrim(coalesce(l.partner_type, '')), ''),
              l.partner_id::uuid,
              l.cost_center_id::uuid,
              l.project_id::uuid,
              coalesce(l.currency_code, (SELECT je.base_currency_code FROM public.journal_entries je WHERE je.id = $1::uuid))::char(3),
              coalesce(l.exchange_rate, 1)::numeric,
              coalesce(l.original_debit, l.debit, 0)::numeric,
              coalesce(l.original_credit, l.credit, 0)::numeric,
              nullif(upper(btrim(coalesce(l.reval_currency_code, ''))), '')::char(3)
         FROM jsonb_to_recordset($2::jsonb) AS l(account_code text, debit numeric, credit numeric, memo text, partner_type text, partner_id uuid, cost_center_id uuid, project_id uuid, currency_code text, exchange_rate numeric, original_debit numeric, original_credit numeric, reval_currency_code text)
         JOIN public.accounts a ON a.code = l.account_code AND a.is_active AND a.is_postable
        WHERE l.debit IS DISTINCT FROM 0 OR l.credit IS DISTINCT FROM 0`,
      [entryId, JSON.stringify(lines)],
    );
    return rowCount ?? 0;
  }

  async finalizeEntry(
    tx: PoolClient,
    entryId: string,
    totalDebit: number,
    totalCredit: number,
  ): Promise<void> {
    await tx.query(
      `UPDATE public.journal_entries
          SET total_debit = $2::numeric, total_credit = $3::numeric, status = 'POSTED'
        WHERE id = $1::uuid`,
      [entryId, totalDebit, totalCredit],
    );
  }

  async lockEntry(
    tx: PoolClient,
    entryId: string,
  ): Promise<{
    id: string;
    entry_number: string;
    entry_date: string;
    status: string;
    memo: string;
    is_system: boolean;
    source_type: string | null;
    currency_code: string | null;
    exchange_rate: string | null;
  } | null> {
    const { rows } = await tx.query<{
      id: string;
      entry_number: string;
      entry_date: string;
      status: string;
      memo: string;
      is_system: boolean;
      source_type: string | null;
      currency_code: string | null;
      exchange_rate: string | null;
    }>(
      `SELECT id::text, entry_number, entry_date::text, status::text, memo, is_system, source_type,
              currency_code::text AS currency_code, exchange_rate::text AS exchange_rate
         FROM public.journal_entries WHERE id = $1::uuid FOR UPDATE`,
      [entryId],
    );
    return rows[0] ?? null;
  }

  async markReversed(tx: PoolClient, entryId: string, reversalId: string): Promise<void> {
    await tx.query(
      `UPDATE public.journal_entries
          SET status = 'REVERSED', reverses_id = $2::uuid
        WHERE id = $1::uuid`,
      [entryId, reversalId],
    );
  }

  async entryLines(tx: PoolClient, entryId: string): Promise<JournalLineInput[]> {
    const { rows } = await tx.query<{
      account_code: string;
      debit: string;
      credit: string;
      memo: string | null;
      partner_type: string | null;
      partner_id: string | null;
      cost_center_id: string | null;
      project_id: string | null;
      currency_code: string | null;
      exchange_rate: string | null;
      original_debit: string | null;
      original_credit: string | null;
      reval_currency_code: string | null;
    }>(
      `SELECT a.code AS account_code, jl.debit::text, jl.credit::text,
              jl.memo, jl.partner_type::text, jl.partner_id::text,
              jl.cost_center_id::text, jl.project_id::text,
              jl.currency_code::text AS currency_code, jl.exchange_rate::text AS exchange_rate,
              jl.original_debit::text AS original_debit, jl.original_credit::text AS original_credit,
              jl.reval_currency_code::text AS reval_currency_code
         FROM public.journal_lines jl
         JOIN public.accounts a ON a.id = jl.account_id
        WHERE jl.entry_id = $1::uuid
        ORDER BY jl.created_at ASC, jl.id ASC`,
      [entryId],
    );
    return rows.map((r) => ({
      account_code: r.account_code,
      debit: Number(r.debit),
      credit: Number(r.credit),
      memo: r.memo,
      partner_type: r.partner_type,
      partner_id: r.partner_id,
      cost_center_id: r.cost_center_id,
      project_id: r.project_id,
      currency_code: r.currency_code ?? null,
      exchange_rate: r.exchange_rate != null ? Number(r.exchange_rate) : null,
      original_debit: r.original_debit != null ? Number(r.original_debit) : null,
      original_credit: r.original_credit != null ? Number(r.original_credit) : null,
      // وسم إعادة التقييم يُقرأ ليُنقل إلى القيد العكسي (A5).
      reval_currency_code: r.reval_currency_code?.trim() || null,
    }));
  }

  async lockFiscalPeriod(tx: PoolClient, periodId: string) {
    const { rows } = await tx.query<{ id: string; name: string; status: string }>(
      "SELECT id::text, code AS name, status::text FROM public.fiscal_periods WHERE id = $1::uuid FOR UPDATE",
      [periodId],
    );
    return rows[0] ?? null;
  }

  async updateFiscalPeriodStatus(
    tx: PoolClient,
    periodId: string,
    status: "OPEN" | "CLOSED",
    closedBy: string | null,
  ): Promise<void> {
    await tx.query(
      `UPDATE public.fiscal_periods
          SET status = $2::text,
              closed_at = CASE WHEN $2 = 'CLOSED' THEN now() ELSE NULL END,
              closed_by = CASE WHEN $2 = 'CLOSED' THEN $3::uuid ELSE NULL END
        WHERE id = $1::uuid`,
      [periodId, status, closedBy],
    );
  }

  async insertAudit(
    tx: PoolClient,
    action: string,
    entityType: string,
    entityId: string,
    actorId: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    await tx.query(
      `INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, payload)
       VALUES ($1, $2, $3::uuid, $4::uuid, $5::jsonb)`,
      [action, entityType, entityId, actorId, JSON.stringify(payload)],
    );
  }
}
