/**
 * Use Cases: الضرائب والإقفال السنوي — المرحلة 13.2 (جزء 2-ب / 9b).
 * نقل حرفي لدوال 011: generate_tax_declaration، settle_tax_period،
 * pay_tax_settlement، open_fiscal_year، close_fiscal_year.
 *
 * القيود عبر محرك المرحلة 9. إقفال السنة يُعتبر قيدًا نظاميًا داخل فترة مقفلة
 * (isReversal=true يمنع فحص T-19 كما كان `p_allow_closed_period = true` في الأصل).
 */
import type { PoolClient } from "pg";
import { AuthorizationError, BusinessRuleError } from "@/server/shared/errors/domain-error";
import type { ServerSession } from "@/server/shared/auth/session";
import { withTransaction } from "@/server/shared/db/transaction";
import { assertPeriodOpen, hasRole, insertAudit } from "../infrastructure/accounting.repository";
import { createJournalEntryInner } from "./accounting.usecases";

async function assertAccountingRole(tx: PoolClient, session: ServerSession, action: string) {
  for (const r of ["owner", "manager", "accountant"]) {
    if (await hasRole(tx, session.userId, r)) return;
  }
  throw new AuthorizationError(`Only an owner, manager or accountant may ${action}`);
}

/* ────────────────────────── tax declaration ────────────────────────── */

export interface TaxDeclaration {
  start_date: string;
  end_date: string;
  taxable_sales: number;
  output_tax: number;
  taxable_purchases: number;
  input_tax: number;
  net_tax_payable: number;
}

export async function generateTaxDeclarationInner(
  tx: PoolClient,
  session: ServerSession,
  startDate: string,
  endDate: string,
): Promise<TaxDeclaration> {
  if (!session.userId) throw new AuthorizationError("Not authenticated");
  if (!startDate || !endDate) {
    throw Object.assign(new Error("Tax declaration needs both start_date and end_date"), {
      code: "22023",
    });
  }
  if (endDate < startDate) {
    throw Object.assign(
      new Error(`Tax declaration end_date (${endDate}) is before start_date (${startDate})`),
      { code: "22023" },
    );
  }

  const { rows: outRows } = await tx.query<{ v: string }>(
    `SELECT coalesce(sum(jl.credit - jl.debit), 0)::text AS v
       FROM public.journal_lines jl
       JOIN public.journal_entries je ON je.id = jl.entry_id
       JOIN public.accounts a ON a.id = jl.account_id
      WHERE a.code = '2311'
        AND je.status = 'POSTED'
        AND je.source_type <> 'tax_settlement'
        AND je.entry_date BETWEEN $1::date AND $2::date`,
    [startDate, endDate],
  );
  const { rows: inRows } = await tx.query<{ v: string }>(
    `SELECT coalesce(sum(jl.debit - jl.credit), 0)::text AS v
       FROM public.journal_lines jl
       JOIN public.journal_entries je ON je.id = jl.entry_id
       JOIN public.accounts a ON a.id = jl.account_id
      WHERE a.code = '1316'
        AND je.status = 'POSTED'
        AND je.source_type <> 'tax_settlement'
        AND je.entry_date BETWEEN $1::date AND $2::date`,
    [startDate, endDate],
  );
  // sales_invoices لا تحمل invoice_date؛ التاريخ التشغيلي هو created_at (نصف مفتوح).
  const { rows: salesRows } = await tx.query<{ v: string }>(
    `SELECT coalesce(sum(subtotal), 0)::text AS v
       FROM public.sales_invoices
      WHERE status = 'confirmed'
        AND created_at >= $1::date::timestamptz
        AND created_at <  ($2::date + 1)::timestamptz`,
    [startDate, endDate],
  );
  const { rows: purchRows } = await tx.query<{ v: string }>(
    `SELECT coalesce(sum(subtotal), 0)::text AS v
       FROM public.purchase_invoices
      WHERE status = 'confirmed'
        AND created_at >= $1::date::timestamptz
        AND created_at <  ($2::date + 1)::timestamptz`,
    [startDate, endDate],
  );

  const outputTax = Number(outRows[0]?.v ?? 0);
  const inputTax = Number(inRows[0]?.v ?? 0);

  return {
    start_date: startDate,
    end_date: endDate,
    taxable_sales: Number(salesRows[0]?.v ?? 0),
    output_tax: outputTax,
    taxable_purchases: Number(purchRows[0]?.v ?? 0),
    input_tax: inputTax,
    net_tax_payable: outputTax - inputTax,
  };
}

export function generateTaxDeclaration(
  session: ServerSession,
  startDate: string,
  endDate: string,
): Promise<TaxDeclaration> {
  return withTransaction((tx) => generateTaxDeclarationInner(tx, session, startDate, endDate));
}

/* ─────────────────────────── tax settlement ────────────────────────── */

export async function settleTaxPeriodInner(
  tx: PoolClient,
  session: ServerSession,
  args: {
    startDate: string;
    endDate: string;
    periodNumber: string;
    settlementDate: string;
  },
): Promise<string> {
  if (!session.userId) throw new AuthorizationError("Not authenticated");
  if (!args.startDate || !args.endDate || !args.periodNumber?.trim()) {
    throw new BusinessRuleError("Tax settlement requires start_date, end_date and period_number");
  }
  if (args.endDate < args.startDate) {
    throw new BusinessRuleError(
      `Tax settlement end_date (${args.endDate}) is before start_date (${args.startDate})`,
    );
  }
  await assertAccountingRole(tx, session, "settle taxes");
  await assertPeriodOpen(tx, args.settlementDate);

  const { rows: existing } = await tx.query<{ id: string }>(
    "SELECT id::text AS id FROM public.tax_settlement_periods WHERE period_number = $1",
    [args.periodNumber],
  );
  if (existing[0]) {
    throw new BusinessRuleError(`Tax period ${args.periodNumber} already exists or settled`);
  }

  const decl = await generateTaxDeclarationInner(tx, session, args.startDate, args.endDate);

  if (decl.output_tax === 0 && decl.input_tax === 0) {
    throw new BusinessRuleError("لا توجد حركات ضريبية مرحّلة للفترة المحددة لتسويتها");
  }

  const lines: Array<{ account_code: string; debit?: number; credit?: number; memo: string }> = [];
  if (decl.output_tax > 0) {
    lines.push({
      account_code: "2311",
      debit: decl.output_tax,
      memo: `تسوية ضريبة المخرجات للفترة ${args.periodNumber}`,
    });
  }
  if (decl.input_tax > 0) {
    lines.push({
      account_code: "1316",
      credit: decl.input_tax,
      memo: `تسوية ضريبة المدخلات للفترة ${args.periodNumber}`,
    });
  }
  if (decl.net_tax_payable > 0) {
    lines.push({
      account_code: "2321",
      credit: decl.net_tax_payable,
      memo: `صافي ضريبة القيمة المضافة المستحقة للدفع — ${args.periodNumber}`,
    });
  } else if (decl.net_tax_payable < 0) {
    lines.push({
      account_code: "2321",
      debit: -decl.net_tax_payable,
      memo: `رصيد ضريبة مدخلات فائض مسترد/مرحل — ${args.periodNumber}`,
    });
  }

  const memo = `قيد التسوية والإقرار الضريبي للفترة ${args.periodNumber} (${args.startDate} إلى ${args.endDate})`;

  const entryId = await createJournalEntryInner(tx, session, {
    memo,
    entryDate: args.settlementDate,
    sourceType: "tax_settlement",
    isSystem: true,
    lines,
  });

  const { rows } = await tx.query<{ id: string }>(
    `INSERT INTO public.tax_settlement_periods (
       period_number, start_date, end_date, total_taxable_sales,
       output_tax_amount, total_taxable_purchases, input_tax_amount,
       net_tax_payable, status, journal_entry_id, settled_at, settled_by
     ) VALUES (
       $1, $2::date, $3::date, $4, $5, $6, $7, $8, 'SETTLED', $9::uuid, now(), $10::uuid
     ) RETURNING id::text AS id`,
    [
      args.periodNumber.trim(),
      args.startDate,
      args.endDate,
      decl.taxable_sales,
      decl.output_tax,
      decl.taxable_purchases,
      decl.input_tax,
      decl.net_tax_payable,
      entryId,
      session.userId,
    ],
  );

  await insertAudit(tx, {
    actorId: session.userId,
    action: "tax.settled",
    entityType: "tax_settlement",
    entityId: rows[0].id,
    payload: {
      period_number: args.periodNumber,
      net_tax: decl.net_tax_payable,
      entry_id: entryId,
    },
  });

  return rows[0].id;
}

export function settleTaxPeriod(
  session: ServerSession,
  args: { startDate: string; endDate: string; periodNumber: string; settlementDate: string },
): Promise<{ settlementId: string }> {
  return withTransaction(async (tx) => ({
    settlementId: await settleTaxPeriodInner(tx, session, args),
  }));
}

export async function payTaxSettlementInner(
  tx: PoolClient,
  session: ServerSession,
  args: { settlementId: string; paymentDate: string; paymentAccount?: string | null },
): Promise<string> {
  if (!session.userId) throw new AuthorizationError("Not authenticated");
  await assertAccountingRole(tx, session, "pay tax settlements");
  await assertPeriodOpen(tx, args.paymentDate);

  const { rows } = await tx.query<{
    period_number: string;
    status: string;
    net_tax_payable: string;
  }>(
    `SELECT period_number, status, net_tax_payable::text AS net_tax_payable
       FROM public.tax_settlement_periods WHERE id = $1::uuid FOR UPDATE`,
    [args.settlementId],
  );
  const settle = rows[0];
  if (!settle) throw new BusinessRuleError("Tax settlement not found");
  if (settle.status !== "SETTLED") {
    throw new BusinessRuleError(
      `Settlement ${settle.period_number} is not in SETTLED status (current: ${settle.status})`,
    );
  }
  const net = Number(settle.net_tax_payable);
  if (net <= 0) {
    throw new BusinessRuleError(`لا يوجد التزام ضريبي واجب السداد (الصافي ${net})`);
  }

  const paymentAccountCode = (args.paymentAccount ?? "1101").trim() || "1101";
  const { rows: acctRows } = await tx.query<{ code: string }>(
    `SELECT code
       FROM public.accounts
      WHERE code = $1
        AND account_type::text = 'ASSET'
        AND is_active = true
        AND is_postable = true
      LIMIT 1`,
    [paymentAccountCode],
  );
  if (!acctRows[0]) {
    throw new BusinessRuleError(
      `حساب السداد الضريبي (${paymentAccountCode}) غير موجود أو غير نشط أو غير قابل للترحيل`,
    );
  }

  const memo = `سداد ضريبة القيمة المضافة لهيئة الضرائب عن الفترة ${settle.period_number}`;
  const entryId = await createJournalEntryInner(tx, session, {
    memo,
    entryDate: args.paymentDate,
    sourceType: "tax_payment",
    sourceId: args.settlementId,
    isSystem: true,
    lines: [
      {
        account_code: "2321",
        debit: net,
        memo: `سداد الالتزام الضريبي — ${settle.period_number}`,
      },
      {
        account_code: paymentAccountCode,
        credit: net,
        memo: "دفع الضريبة المستحقة",
      },
    ],
  });

  await tx.query(
    `UPDATE public.tax_settlement_periods
        SET status = 'PAID', paid_at = now(), payment_journal_entry_id = $2::uuid
      WHERE id = $1::uuid`,
    [args.settlementId, entryId],
  );

  await insertAudit(tx, {
    actorId: session.userId,
    action: "tax.paid",
    entityType: "tax_settlement",
    entityId: args.settlementId,
    payload: { period_number: settle.period_number, amount: net, entry_id: entryId },
  });

  return entryId;
}

export function payTaxSettlement(
  session: ServerSession,
  args: { settlementId: string; paymentDate: string; paymentAccount?: string | null },
): Promise<{ entryId: string }> {
  return withTransaction(async (tx) => ({
    entryId: await payTaxSettlementInner(tx, session, args),
  }));
}

/* ─────────────────────────── fiscal year open ──────────────────────── */

export async function openFiscalYearInner(
  tx: PoolClient,
  session: ServerSession,
  year: number,
): Promise<number> {
  await assertAccountingRole(tx, session, "open a fiscal year");

  const { rows: overlap } = await tx.query<{ id: string }>(
    `SELECT 1::text AS id FROM public.fiscal_periods
      WHERE daterange(start_date, end_date, '[]') &&
            daterange(make_date($1, 1, 1), make_date($1, 12, 31), '[]')
      LIMIT 1`,
    [year],
  );
  if (overlap[0]) {
    throw new BusinessRuleError(`السنة ${year} متداخلة مع فترات مالية قائمة.`);
  }

  const result = await tx.query(
    `INSERT INTO public.fiscal_periods (code, fiscal_year, period_no, start_date, end_date, status)
     SELECT to_char(g.d, 'YYYY-MM'),
            $1,
            EXTRACT(MONTH FROM g.d)::integer,
            g.d,
            (date_trunc('month', g.d) + interval '1 month - 1 day')::date,
            'OPEN'
       FROM generate_series(make_date($1, 1, 1), make_date($1, 12, 31), interval '1 month') AS g(d)
     ON CONFLICT (code) DO NOTHING`,
    [year],
  );
  const created = result.rowCount ?? 0;

  await insertAudit(tx, {
    actorId: session.userId,
    action: "fiscal_year.opened",
    entityType: "fiscal_year",
    entityId: null,
    payload: { year, periods_created: created },
  });

  return created;
}

export function openFiscalYear(session: ServerSession, year: number): Promise<{ created: number }> {
  return withTransaction(async (tx) => ({
    created: await openFiscalYearInner(tx, session, year),
  }));
}

/* ─────────────────────────── fiscal year close ─────────────────────── */

export async function closeFiscalYearInner(
  tx: PoolClient,
  session: ServerSession,
  year: number,
): Promise<string> {
  await assertAccountingRole(tx, session, "close a fiscal year");

  const closeDate = `${year}-12-31`;

  // فترة الإقفال يجب أن تكون مفتوحة (الإقفال يكتب قيدًا داخلها).
  const { rows: periodRows } = await tx.query<{ code: string; status: string }>(
    `SELECT code, status FROM public.fiscal_periods
      WHERE $1::date BETWEEN start_date AND end_date LIMIT 1`,
    [closeDate],
  );
  const period = periodRows[0];
  if (period && period.status === "CLOSED") {
    throw new BusinessRuleError(
      `فترة ${period.code} مقفلة. لا يمكن إقفال سنة مقفلة بالفعل، أو فتح السنة قبل إقفالها.`,
    );
  }

  const { rows: existing } = await tx.query<{ id: string }>(
    `SELECT id::text AS id FROM public.journal_entries
      WHERE source_type = 'fiscal_year_close'
        AND source_id IS NULL
        AND memo LIKE '%' || $1::text || '%'
        AND status = 'POSTED'
      LIMIT 1`,
    [String(year)],
  );
  if (existing[0]) {
    throw new BusinessRuleError(`السنة ${year} أُقفلت بالفعل (قيد ${existing[0].id}).`);
  }

  const { rows: lineRows } = await tx.query<{
    account_code: string;
    debit: string;
    credit: string;
    memo: string;
    bal: string;
  }>(
    `SELECT a.code AS account_code,
            CASE WHEN a.account_type = 'REVENUE' THEN t.bal ELSE 0 END  AS debit,
            CASE WHEN a.account_type = 'EXPENSE' THEN -t.bal ELSE 0 END AS credit,
            'إقفال سنة ' || $1::text || ' — ' || a.name_ar                  AS memo,
            t.bal
       FROM (
         SELECT jl.account_id, sum(jl.debit - jl.credit) AS bal
           FROM public.journal_lines jl
           JOIN public.journal_entries je ON je.id = jl.entry_id AND je.status = 'POSTED'
          WHERE je.entry_date BETWEEN make_date($1, 1, 1) AND make_date($1, 12, 31)
          GROUP BY jl.account_id
         HAVING sum(jl.debit - jl.credit) <> 0
       ) AS t
       JOIN public.accounts a ON a.id = t.account_id
      WHERE a.account_type IN ('REVENUE', 'EXPENSE')`,
    [year],
  );

  if (lineRows.length === 0) {
    throw new BusinessRuleError(`لا توجد أرصدة إيراد أو مصروف لسنة ${year} لإقفالها.`);
  }

  const net = lineRows.reduce((s, r) => s - Number(r.bal), 0);

  const lines = lineRows.map((r) => ({
    account_code: r.account_code,
    debit: Number(r.debit),
    credit: Number(r.credit),
    memo: r.memo,
  }));
  lines.push({
    account_code: "3911",
    debit: net < 0 ? -net : 0,
    credit: net > 0 ? net : 0,
    memo: `أرباح محتجزة — نتيجة سنة ${year}`,
  });

  const entryId = await createJournalEntryInner(tx, session, {
    memo: `إقفال السنة المالية ${year} — ترحيل الإيرادات والمصروفات إلى الأرباح المحتجزة`,
    entryDate: closeDate,
    sourceType: "fiscal_year_close",
    isSystem: true,
    isReversal: true, // يُسمح داخل فترة مقفلة كما في الأصل
    lines,
  });

  await insertAudit(tx, {
    actorId: session.userId,
    action: "fiscal_year.closed",
    entityType: "fiscal_year",
    entityId: entryId,
    payload: { year, net_result: net, entry_id: entryId },
  });

  return entryId;
}

export function closeFiscalYear(
  session: ServerSession,
  year: number,
): Promise<{ entryId: string }> {
  return withTransaction(async (tx) => ({
    entryId: await closeFiscalYearInner(tx, session, year),
  }));
}
