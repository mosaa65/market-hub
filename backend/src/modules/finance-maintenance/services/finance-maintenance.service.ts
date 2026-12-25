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
  accountCode: string;
  currencyCode: string | null;
  exchangeRate: number | null;
  originalDebit: number | null;
  originalCredit: number | null;
  debit: number;
  credit: number;
}

/**
 * M8 — التصحيح التاريخي (D4: قيود تصحيح في الفترة المفتوحة الحالية).
 * لا يعدّل القيود المرحّلة — يُرحّل قيد تصحيح معاكس لكل سطر فيه
 * original × rate ≠ base على قيد بيع نشط، ويعيد تشغيل منطق الوسم الصحيح.
 */
@Injectable()
export class FinanceMaintenanceService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly accountingService: AccountingService,
  ) { }

  /** معاينة السطور المتأثرة — لا كتابة. */
  async previewC2Inconsistencies(session: ServerSession): Promise<CorrectionPreviewLine[]> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertAccountant(session, tx);
      const { rows } = await tx.query<{
        entry_id: string;
        entry_number: string;
        entry_date: string;
        account_code: string;
        currency_code: string | null;
        exchange_rate: string | null;
        original_debit: string | null;
        original_credit: string | null;
        debit: string;
        credit: string;
      }>(
        `SELECT je.id::text AS entry_id, je.entry_number, je.entry_date::text AS entry_date,
                jl.account_code, jl.currency_code::text AS currency_code,
                jl.exchange_rate::text AS exchange_rate,
                jl.original_debit::text AS original_debit, jl.original_credit::text AS original_credit,
                jl.debit::text AS debit, jl.credit::text AS credit
           FROM public.journal_lines jl
           JOIN public.journal_entries je ON je.id = jl.entry_id
          WHERE je.source_type = 'sales_invoice'
            AND je.reversal_of_id IS NULL
            AND jl.exchange_rate IS NOT NULL
            AND (abs(coalesce(jl.original_debit, 0) * jl.exchange_rate - jl.debit) > 0.01
              OR abs(coalesce(jl.original_credit, 0) * jl.exchange_rate - jl.credit) > 0.01)
          ORDER BY je.entry_date, je.entry_number`,
      );
      return rows.map((r) => ({
        entryId: r.entry_id,
        entryNumber: r.entry_number,
        entryDate: r.entry_date,
        accountCode: r.account_code,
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
   * ترحيل قيود تصحيح للسطور المتأثرة. لكل قيد بيع نشط فيه خلل، يُرحَّل قيد
   * عكسي جزئي بالفروق فقط: نعيد وسم كل سطر خلل بقيد تصحيح يعيد المبالغ
   * الأساسية إلى الحقيقة (أصل × سعر صحيح − ما رُحِّل).
   */
  async postC2Corrections(session: ServerSession, entryIds: string[]): Promise<{ corrected: number }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertAccountant(session, tx);
      if (entryIds.length === 0) return { corrected: 0 };

      let corrected = 0;
      for (const entryId of entryIds) {
        const { rows: lines } = await tx.query<{
          account_code: string;
          currency_code: string | null;
          exchange_rate: string | null;
          original_debit: string | null;
          original_credit: string | null;
          debit: string;
          credit: string;
        }>(
          `SELECT jl.account_code, jl.currency_code::text AS currency_code,
                  jl.exchange_rate::text AS exchange_rate,
                  jl.original_debit::text AS original_debit, jl.original_credit::text AS original_credit,
                  jl.debit::text AS debit, jl.credit::text AS credit
             FROM public.journal_lines jl
            WHERE jl.entry_id = $1::uuid
              AND jl.exchange_rate IS NOT NULL
              AND (abs(coalesce(jl.original_debit, 0) * jl.exchange_rate - jl.debit) > 0.01
                OR abs(coalesce(jl.original_credit, 0) * jl.exchange_rate - jl.credit) > 0.01)`,
          [entryId],
        );
        if (lines.length === 0) continue;

        const jLines: Array<{ account_code: string; debit?: number; credit?: number; memo?: string }> = [];
        for (const l of lines) {
          const rate = Number(l.exchange_rate ?? 1);
          // الصحيح: الأصل × السعر؛ الرحّل الحالي يخالفه — الفرق يُعكس.
          const correctDebit = l.original_debit != null ? Number(l.original_debit) * rate : Number(l.debit);
          const correctCredit = l.original_credit != null ? Number(l.original_credit) * rate : Number(l.credit);
          const gapDebit = Math.round((correctDebit - Number(l.debit)) * 100) / 100;
          const gapCredit = Math.round((correctCredit - Number(l.credit)) * 100) / 100;
          if (Math.abs(gapDebit) >= 0.01) {
            if (gapDebit > 0) {
              jLines.push({ account_code: l.account_code, debit: gapDebit, memo: "تصحيح C2 — فرق مدين" });
            } else {
              jLines.push({ account_code: l.account_code, credit: -gapDebit, memo: "تصحيح C2 — فرق مدين معاكس" });
            }
          }
          if (Math.abs(gapCredit) >= 0.01) {
            if (gapCredit > 0) {
              jLines.push({ account_code: l.account_code, credit: gapCredit, memo: "تصحيح C2 — فرق دائن" });
            } else {
              jLines.push({ account_code: l.account_code, debit: -gapCredit, memo: "تصحيح C2 — فرق دائن معاكس" });
            }
          }
        }
        if (jLines.length < 2) continue;

        await this.accountingService.createJournalEntryInner(tx, session, {
          memo: "تصحيح تاريخي C2 — سطور بيع متأثرة",
          entryDate: null, // الفترة المفتوحة الحالية (D4)
          sourceType: "c2_correction",
          sourceId: entryId,
          isSystem: true,
          lines: jLines,
        });
        corrected += 1;
      }
      return { corrected };
    });
  }

  private async assertAccountant(session: ServerSession, tx: PoolClient): Promise<void> {
    for (const role of ["owner", "manager", "accountant"]) {
      if (await this.identityRepoHasRole(tx, session.userId, role)) return;
    }
    throw new AuthorizationError("التصحيح التاريخي للمالك/المدير/المحاسب فقط");
  }

  private async identityRepoHasRole(tx: PoolClient, userId: string, role: string): Promise<boolean> {
    // يستخدم SQL مباشرة لتجنب حقن IdentityModule كاملاً في هذه الوحدة الصغيرة
    const { rows } = await tx.query<{ ok: boolean }>(
      "SELECT public.has_role($1::uuid, $2::public.app_role) AS ok",
      [userId, role],
    );
    return Boolean(rows[0]?.ok);
  }
}
