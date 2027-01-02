import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { BusinessRuleError, AuthorizationError } from "../../../core/errors/domain-error";
import type { ServerSession } from "../../../core/auth/session-context";
import { TransactionRunner } from "../../../core/database/transaction-runner";
import { AccountingService } from "../../accounting/services/accounting.service";

export interface CorrectionPreviewLine {
  entryId: string;
  entryNumber: string;
  entryDate: string;
  sourceType: string;
  accountCode: string;
  partnerType: string | null;
  partnerId: string | null;
  currencyCode: string | null;
  exchangeRate: number | null;
  originalDebit: number | null;
  originalCredit: number | null;
  debit: number;
  credit: number;
}

const C2_SCOPE_SOURCE_TYPES = [
  "sales_invoice",
  "sales_return",
  "purchase_invoice",
  "purchase_return",
  "customer_payment",
  "supplier_payment",
] as const;

/**
 * M8 — التصحيح التاريخي (D4: قيود تصحيح في الفترة المفتوحة الحالية).
 * لا يعدّل القيود المرحّلة — يُرحّل قيد تصحيح معاكس لكل سطر فيه
 * original × rate ≠ base على قيد نشط، مع الحفاظ على الطرف والعملة ومنع التكرار.
 */
@Injectable()
export class FinanceMaintenanceService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly accountingService: AccountingService,
  ) {}

  /** معاينة السطور المتأثرة — لا كتابة. */
  async previewC2Inconsistencies(session: ServerSession): Promise<CorrectionPreviewLine[]> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertAccountant(session, tx);
      const { rows } = await tx.query<{
        entry_id: string;
        entry_number: string;
        entry_date: string;
        source_type: string;
        account_code: string;
        partner_type: string | null;
        partner_id: string | null;
        currency_code: string | null;
        exchange_rate: string | null;
        original_debit: string | null;
        original_credit: string | null;
        debit: string;
        credit: string;
      }>(
        `SELECT je.id::text AS entry_id, je.entry_number, je.entry_date::text AS entry_date,
                je.source_type,
                a.code AS account_code,
                jl.partner_type,
                jl.partner_id::text AS partner_id,
                jl.currency_code::text AS currency_code,
                jl.exchange_rate::text AS exchange_rate,
                jl.original_debit::text AS original_debit,
                jl.original_credit::text AS original_credit,
                jl.debit::text AS debit, jl.credit::text AS credit
           FROM public.journal_lines jl
           JOIN public.journal_entries je ON je.id = jl.entry_id
           JOIN public.accounts a ON a.id = jl.account_id
          WHERE je.source_type = ANY($1::text[])
            AND je.status = 'POSTED'
            AND je.reversal_of_id IS NULL
            AND jl.reval_currency_code IS NULL
            AND jl.exchange_rate IS NOT NULL
            AND (abs(coalesce(jl.original_debit, 0) * jl.exchange_rate - jl.debit) > 0.01
              OR abs(coalesce(jl.original_credit, 0) * jl.exchange_rate - jl.credit) > 0.01)
            AND NOT EXISTS (
              SELECT 1 FROM public.journal_entries c
               WHERE c.source_type = 'c2_correction'
                 AND c.source_id = je.id
                 AND c.status IN ('DRAFT', 'POSTED')
            )
          ORDER BY je.entry_date, je.entry_number`,
        [C2_SCOPE_SOURCE_TYPES],
      );
      return rows.map((r) => ({
        entryId: r.entry_id,
        entryNumber: r.entry_number,
        entryDate: r.entry_date,
        sourceType: r.source_type,
        accountCode: r.account_code,
        partnerType: r.partner_type,
        partnerId: r.partner_id,
        currencyCode: r.currency_code,
        exchangeRate: r.exchange_rate != null ? Number(r.exchange_rate) : null,
        originalDebit: r.original_debit != null ? Number(r.original_debit) : null,
        originalCredit: r.original_credit != null ? Number(r.original_credit) : null,
        debit: Number(r.debit),
        credit: Number(r.credit),
      }));
    });
  }

  /**
   * ترحيل قيود تصحيح للسطور المتأثرة. لكل قيد نشط فيه خلل ولم يُصحَّح مسبقاً،
   * يُرحَّل قيد عكسي جزئي بالفروق فقط بعد التحقق من توازن القيد.
   */
  async postC2Corrections(
    session: ServerSession,
    entryIds: string[],
  ): Promise<{ corrected: number; skipped: Array<{ entryId: string; reason: string }> }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertAccountant(session, tx);
      if (entryIds.length === 0) return { corrected: 0, skipped: [] };

      let corrected = 0;
      const skipped: Array<{ entryId: string; reason: string }> = [];
      for (const entryId of Array.from(new Set(entryIds))) {
        const { rows: existing } = await tx.query<{ id: string }>(
          `SELECT id::text AS id
             FROM public.journal_entries
            WHERE source_type = 'c2_correction'
              AND source_id = $1::uuid
              AND status IN ('DRAFT', 'POSTED')
            LIMIT 1`,
          [entryId],
        );
        if (existing.length > 0) {
          skipped.push({ entryId, reason: "تم ترحيل قيد تصحيح C2 لهذا القيد مسبقاً" });
          continue;
        }

        const { rows: headerRows } = await tx.query<{
          status: string;
          reversal_of_id: string | null;
          source_type: string;
        }>(
          `SELECT status, reversal_of_id::text AS reversal_of_id, source_type
             FROM public.journal_entries
            WHERE id = $1::uuid`,
          [entryId],
        );
        const header = headerRows[0];
        if (!header || header.status !== "POSTED" || header.reversal_of_id != null) {
          skipped.push({ entryId, reason: "القيد غير نشط أو معكوس" });
          continue;
        }

        const { rows: lines } = await tx.query<{
          account_code: string;
          partner_type: string | null;
          partner_id: string | null;
          currency_code: string | null;
          exchange_rate: string | null;
          original_debit: string | null;
          original_credit: string | null;
          debit: string;
          credit: string;
        }>(
          `SELECT a.code AS account_code,
                  jl.partner_type,
                  jl.partner_id::text AS partner_id,
                  jl.currency_code::text AS currency_code,
                  jl.exchange_rate::text AS exchange_rate,
                  jl.original_debit::text AS original_debit,
                  jl.original_credit::text AS original_credit,
                  jl.debit::text AS debit, jl.credit::text AS credit
             FROM public.journal_lines jl
             JOIN public.accounts a ON a.id = jl.account_id
            WHERE jl.entry_id = $1::uuid
              AND jl.reval_currency_code IS NULL
              AND jl.exchange_rate IS NOT NULL
              AND (abs(coalesce(jl.original_debit, 0) * jl.exchange_rate - jl.debit) > 0.01
                OR abs(coalesce(jl.original_credit, 0) * jl.exchange_rate - jl.credit) > 0.01)`,
          [entryId],
        );
        if (lines.length === 0) {
          skipped.push({ entryId, reason: "لا توجد سطور متأثرة" });
          continue;
        }

        const jLines: Array<{
          account_code: string;
          debit?: number;
          credit?: number;
          memo?: string;
          partner_type?: string | null;
          partner_id?: string | null;
          currency_code?: string | null;
          exchange_rate?: number | null;
          original_debit?: number | null;
          original_credit?: number | null;
        }> = [];
        for (const l of lines) {
          const rate = Number(l.exchange_rate ?? 1);
          // الصحيح: الأصل × السعر؛ الرحّل الحالي يخالفه — الفرق يُعكس.
          const correctDebit =
            l.original_debit != null ? Number(l.original_debit) * rate : Number(l.debit);
          const correctCredit =
            l.original_credit != null ? Number(l.original_credit) * rate : Number(l.credit);
          const gapDebit = Math.round((correctDebit - Number(l.debit)) * 100) / 100;
          const gapCredit = Math.round((correctCredit - Number(l.credit)) * 100) / 100;
          const meta = {
            partner_type: l.partner_type ?? null,
            partner_id: l.partner_id ?? null,
            currency_code: l.currency_code ?? null,
            exchange_rate: l.exchange_rate != null ? Number(l.exchange_rate) : null,
            original_debit: 0,
            original_credit: 0,
          };
          if (Math.abs(gapDebit) >= 0.01) {
            if (gapDebit > 0) {
              jLines.push({
                account_code: l.account_code,
                debit: gapDebit,
                memo: "تصحيح C2 — فرق مدين",
                ...meta,
              });
            } else {
              jLines.push({
                account_code: l.account_code,
                credit: -gapDebit,
                memo: "تصحيح C2 — فرق مدين معاكس",
                ...meta,
              });
            }
          }
          if (Math.abs(gapCredit) >= 0.01) {
            if (gapCredit > 0) {
              jLines.push({
                account_code: l.account_code,
                credit: gapCredit,
                memo: "تصحيح C2 — فرق دائن",
                ...meta,
              });
            } else {
              jLines.push({
                account_code: l.account_code,
                debit: -gapCredit,
                memo: "تصحيح C2 — فرق دائن معاكس",
                ...meta,
              });
            }
          }
        }
        if (jLines.length < 2) {
          skipped.push({ entryId, reason: "عدد سطور التصحيح غير كافٍ لإنشاء قيد متوازن" });
          continue;
        }

        const totalDebit = Math.round(jLines.reduce((s, l) => s + (l.debit ?? 0), 0) * 100) / 100;
        const totalCredit = Math.round(jLines.reduce((s, l) => s + (l.credit ?? 0), 0) * 100) / 100;
        if (Math.abs(totalDebit - totalCredit) > 0.01) {
          skipped.push({
            entryId,
            reason: `قيد التصحيح غير متوازن (مدين ${totalDebit} ≠ دائن ${totalCredit}) — يحتاج مراجعة محاسبية يدوية`,
          });
          continue;
        }

        await this.accountingService.createJournalEntryInner(tx, session, {
          memo: `تصحيح تاريخي C2 — ${header.source_type}`,
          entryDate: null, // الفترة المفتوحة الحالية (D4)
          sourceType: "c2_correction",
          sourceId: entryId,
          isSystem: true,
          lines: jLines,
        });
        corrected += 1;
      }
      return { corrected, skipped };
    });
  }

  private async assertAccountant(session: ServerSession, tx: PoolClient): Promise<void> {
    for (const role of ["owner", "manager", "accountant"]) {
      if (await this.identityRepoHasRole(tx, session.userId, role)) return;
    }
    throw new AuthorizationError("التصحيح التاريخي للمالك/المدير/المحاسب فقط");
  }

  private async identityRepoHasRole(
    tx: PoolClient,
    userId: string,
    role: string,
  ): Promise<boolean> {
    // يستخدم SQL مباشرة لتجنب حقن IdentityModule كاملاً في هذه الوحدة الصغيرة
    const { rows } = await tx.query<{ ok: boolean }>(
      "SELECT public.has_role($1::uuid, $2::public.app_role) AS ok",
      [userId, role],
    );
    return Boolean(rows[0]?.ok);
  }
}
