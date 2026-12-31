import { Injectable, Logger } from "@nestjs/common";
import type { PoolClient } from "pg";
import { TransactionRunner } from "../../../core/database/transaction-runner";
import { businessTodayKey } from "../../../core/database/business-time";
import { ServerSession, resolveCompanyContext } from "../../../core/auth/session-context";
import {
  AuthorizationError,
  BusinessRuleError,
  ConflictError,
  NotFoundError,
} from "../../../core/errors/domain-error";
import { readBaseCurrency } from "../../../common/money/money";
import { IdentityRepository } from "../../identity/infrastructure/identity.repository";
import { AccountingService } from "../../accounting/services/accounting.service";
import { CurrencyService } from "./currency.service";
import { computeRealizedFx, computeUnrealizedFx, normalizeRate, round2 } from "./fx-calculator";

/** أكواد حسابات فروقات العملة (Seed: 4913 أرباح، 5711 خسائر — موجود). */
export const FX_GAIN_ACCOUNT_CODE = "4913";
export const FX_LOSS_ACCOUNT_CODE = "5711";

/**
 * اتجاه إعادة التقييم المحاسبي حسب طبيعة الحساب (من account_type في دليل الحسابات).
 * - ASSET: صعود السعر = ربح (زيادة قيمة الأصل)، هبوط = خسارة.
 * - LIABILITY: صعود السعر = خسارة (زيادة الالتزام)، هبوط = ربح.
 */
export type RevaluationSide = "ASSET" | "LIABILITY";

export interface RealizedFxResult {
  settledBase: number;
  invoicedBase: number;
  gainLoss: number;
  /** كود حساب الطرف المقابل: ربح 4913 أو خسارة 5711 (null إن لا فرق). */
  accountCode: string | null;
}

interface RevaluationBalanceRow {
  account_code: string;
  account_name: string | null;
  account_type: string | null;
  partner_type: string | null;
  partner_id: string | null;
  currency_code: string;
  foreign_balance: string;
  base_balance: string;
}

function balanceKey(
  accountCode: string,
  partnerType: string | null | undefined,
  partnerId: string | null | undefined,
  currencyCode: string,
): string {
  return `${accountCode}|${partnerType ?? ""}|${partnerId ?? ""}|${currencyCode.trim().toUpperCase()}`;
}

@Injectable()
export class FxService {
  private readonly logger = new Logger(FxService.name);

  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly currencyService: CurrencyService,
    private readonly accountingService: AccountingService,
    private readonly identityRepo: IdentityRepository,
  ) {}

  /** حساب الفرق المحقق (نقي) وتحديد حساب الطرف المقابل. */
  computeRealized(input: {
    settledForeign: number;
    invoiceRate: number;
    settlementRate: number;
  }): RealizedFxResult {
    const { settledBase, invoicedBase, gainLoss } = computeRealizedFx(input);
    return {
      settledBase,
      invoicedBase,
      gainLoss,
      accountCode: gainLoss > 0 ? FX_GAIN_ACCOUNT_CODE : gainLoss < 0 ? FX_LOSS_ACCOUNT_CODE : null,
    };
  }

  /**
   * يُنشئ سطر فرق العملة (إن وُجد فرق) ضمن قيد قائم يُبنى في نفس المعاملة.
   * يعيد سطر قيد جاهزاً للدمج مع بقية السطور، أو null إن لا فرق.
   */
  buildRealizedFxLine(input: {
    settledForeign: number;
    invoiceRate: number;
    settlementRate: number;
    memo?: string;
    partnerType?: string | null;
    partnerId?: string | null;
  }): {
    account_code: string;
    debit: number;
    credit: number;
    memo?: string;
  } | null {
    const r = this.computeRealized(input);
    if (!r.accountCode || r.gainLoss === 0) return null;
    const amount = Math.abs(r.gainLoss);
    return r.gainLoss > 0
      ? { account_code: FX_GAIN_ACCOUNT_CODE, debit: 0, credit: amount, memo: input.memo }
      : { account_code: FX_LOSS_ACCOUNT_CODE, debit: amount, credit: 0, memo: input.memo };
  }

  /**
   * سعر فعّال داخل معاملة (يُستخدم من خدمات المبيعات/المشتريات/الخزينة).
   */
  async resolveRateInner(
    tx: PoolClient,
    from: string,
    to: string,
    date: string,
    companyId?: string | null,
  ): Promise<number> {
    const resolved = await this.currencyService.resolveRateInner(tx, from, to, date, companyId);
    return resolved.rate;
  }

  /**
   * جانب إعادة التقييم من نوع الحساب في دليل الحسابات (المصدر الوحيد للتصنيف).
   */
  static resolveRevaluationSide(accountType: string | null | undefined): {
    side: RevaluationSide;
    unclassified: boolean;
  } {
    const t = (accountType ?? "").trim().toUpperCase();
    if (t === "ASSET") return { side: "ASSET", unclassified: false };
    if (t === "LIABILITY") return { side: "LIABILITY", unclassified: false };
    return { side: "ASSET", unclassified: true };
  }

  /**
   * يحدد الإشارة المحاسبية النهائية للفرق غير المحقق:
   *   موجب = ربح غير محقق، سالب = خسارة غير محققة.
   */
  static accountingGainLoss(rawGainLoss: number, side: RevaluationSide): number {
    return side === "LIABILITY" ? -rawGainLoss : rawGainLoss;
  }

  private async assertRevaluationRole(tx: PoolClient, session: ServerSession): Promise<void> {
    const isOwner = await this.identityRepo.hasRole(tx, session.userId, "owner");
    const isManager = await this.identityRepo.hasRole(tx, session.userId, "manager");
    const isAccountant = await this.identityRepo.hasRole(tx, session.userId, "accountant");
    if (!isOwner && !isManager && !isAccountant) {
      throw new AuthorizationError("إعادة تقييم فروق العملة متاحة للمالك/المدير/المحاسب فقط");
    }
  }

  /**
   * يستعلم الأرصدة الأجنبية لكل (حساب، طرف، عملة) شاملةً تسويات إعادة التقييم السابقة
   * (عبر reval_currency_code) في القيمة الأساسية فقط دون تضخيم الرصيد الأجنبي.
   */
  private async queryForeignBalances(
    tx: PoolClient,
    date: string,
    baseCurrency: string,
  ): Promise<RevaluationBalanceRow[]> {
    const { rows } = await tx.query<RevaluationBalanceRow>(
      `SELECT a.code AS account_code,
              a.name_ar AS account_name,
              a.account_type::text AS account_type,
              jl.partner_type,
              jl.partner_id::text AS partner_id,
              coalesce(jl.reval_currency_code, jl.currency_code)::text AS currency_code,
              round(
                coalesce(
                  sum(CASE WHEN jl.reval_currency_code IS NULL THEN jl.original_debit - jl.original_credit ELSE 0 END),
                  0
                ),
                2
              )::text AS foreign_balance,
              round(coalesce(sum(jl.debit - jl.credit), 0), 2)::text AS base_balance
         FROM public.journal_lines jl
         JOIN public.journal_entries je ON je.id = jl.entry_id
         JOIN public.accounts a ON a.id = jl.account_id
        WHERE je.status IN ('POSTED', 'REVERSED')
          AND je.entry_date <= $1::date
          AND (
            (jl.reval_currency_code IS NULL AND jl.currency_code <> $2::char(3))
            OR jl.reval_currency_code IS NOT NULL
          )
          AND a.code NOT IN ('4913', '5711')
        GROUP BY a.code, a.name_ar, a.account_type, jl.partner_type, jl.partner_id, coalesce(jl.reval_currency_code, jl.currency_code)
       HAVING round(
                coalesce(
                  sum(CASE WHEN jl.reval_currency_code IS NULL THEN jl.original_debit - jl.original_credit ELSE 0 END),
                  0
                ),
                2
              ) <> 0
        ORDER BY a.code, coalesce(jl.reval_currency_code, jl.currency_code)`,
      [date, baseCurrency],
    );
    return rows;
  }

  /**
   * معاينة إعادة التقييم (قراءة فقط): تحسب الأرصدة بعملة أجنبية شاملةً
   * أثر إعادات التقييم السابقة، وتُعيد تحذيراً بالعملات التي ينقصها سعر صرف.
   */
  async previewRevaluation(
    session: ServerSession,
    input: { revaluationDate?: string },
  ): Promise<{
    revaluationDate: string;
    baseCurrency: string;
    items: Array<{
      account_code: string;
      account_name: string;
      account_type: string | null;
      side: RevaluationSide;
      unclassified: boolean;
      partner_type: string | null;
      partner_id: string | null;
      currency_code: string;
      foreign_balance: number;
      old_rate: number;
      new_rate: number;
      base_before: number;
      base_after: number;
      gain_loss: number;
    }>;
    totalGain: number;
    totalLoss: number;
    net: number;
    missingRateCurrencies: string[];
  }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertRevaluationRole(tx, session);
      const date = input.revaluationDate ?? businessTodayKey();
      const baseCurrency = await readBaseCurrency(tx);
      const balances = await this.queryForeignBalances(tx, date, baseCurrency);

      const items: Array<{
        account_code: string;
        account_name: string;
        account_type: string | null;
        side: RevaluationSide;
        unclassified: boolean;
        partner_type: string | null;
        partner_id: string | null;
        currency_code: string;
        foreign_balance: number;
        old_rate: number;
        new_rate: number;
        base_before: number;
        base_after: number;
        gain_loss: number;
      }> = [];
      const missingRateSet = new Set<string>();

      for (const b of balances) {
        const foreignBalance = round2(Math.abs(Number(b.foreign_balance)));
        const baseBalance = round2(Math.abs(Number(b.base_balance)));
        if (foreignBalance === 0) continue;
        // الحفاظ على دقة السعر القديم (حتى 10 منازل عشرية) لتفادي فروق تقريب وهمية.
        const oldRate = normalizeRate(baseBalance / foreignBalance) || 1;
        let newRate = 0;
        try {
          const r = await this.currencyService.resolveRateInner(
            tx,
            b.currency_code,
            baseCurrency,
            date,
            resolveCompanyContext(session).companyId,
          );
          newRate = r.rate;
        } catch {
          missingRateSet.add(b.currency_code.trim().toUpperCase());
          continue;
        }
        if (!(newRate > 0)) {
          missingRateSet.add(b.currency_code.trim().toUpperCase());
          continue;
        }
        const {
          baseBefore,
          baseAfter,
          gainLoss: rawGain,
        } = computeUnrealizedFx({
          foreignBalance,
          oldRate,
          newRate,
        });
        const { side, unclassified } = FxService.resolveRevaluationSide(b.account_type);
        const gainLoss = FxService.accountingGainLoss(rawGain, side);
        items.push({
          account_code: b.account_code,
          account_name: b.account_name ?? b.account_code,
          account_type: b.account_type,
          side,
          unclassified,
          partner_type: b.partner_type,
          partner_id: b.partner_id,
          currency_code: b.currency_code,
          foreign_balance: foreignBalance,
          old_rate: oldRate,
          new_rate: newRate,
          base_before: baseBefore,
          base_after: baseAfter,
          gain_loss: gainLoss,
        });
      }

      const totalGain = round2(
        items.filter((i) => i.gain_loss > 0).reduce((s, i) => s + i.gain_loss, 0),
      );
      const totalLoss = round2(
        items.filter((i) => i.gain_loss < 0).reduce((s, i) => s - i.gain_loss, 0),
      );
      return {
        revaluationDate: date,
        baseCurrency,
        items,
        totalGain,
        totalLoss,
        net: round2(totalGain - totalLoss),
        missingRateCurrencies: Array.from(missingRateSet),
      };
    });
  }

  /**
   * ترحيل إعادة تقييم الأرصدة بعملة أجنبية (Unrealized FX).
   * - يمنع تكرار إعادة التقييم النشطة لنفس التاريخ والشركة.
   * - يعيد احتساب الأرصدة وأسعار الصرف من الخادم (لا يثق بقيم الواجهة).
   * - يوسم سطور التعديل بـ reval_currency_code لاحتسابها في المعاينات اللاحقة.
   */
  async postRevaluation(
    session: ServerSession,
    input: {
      revaluationDate?: string;
      items: Array<{
        account_code: string;
        partner_type?: string | null;
        partner_id?: string | null;
        currency_code: string;
        foreign_balance?: number;
        old_rate?: number;
        new_rate?: number;
      }>;
      notes?: string;
    },
  ): Promise<{
    revaluationId: string;
    journalEntryId: string;
    totalGain: number;
    totalLoss: number;
    unclassifiedAccounts: string[];
  }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertRevaluationRole(tx, session);
      if (!input.items || input.items.length === 0) {
        throw new BusinessRuleError("لا توجد بنود لإعادة التقييم");
      }
      const date = input.revaluationDate ?? businessTodayKey();
      const companyId = resolveCompanyContext(session).companyId;
      const baseCurrency = await readBaseCurrency(tx);

      // منع ترحيل أكثر من إعادة تقييم نشطة لنفس التاريخ والشركة.
      const { rows: dupRows } = await tx.query<{ id: string }>(
        `SELECT id::text AS id
           FROM public.fx_revaluations
          WHERE revaluation_date = $1::date
            AND status IN ('DRAFT', 'POSTED')
            AND company_id IS NOT DISTINCT FROM $2::uuid
          LIMIT 1`,
        [date, companyId],
      );
      if (dupRows.length > 0) {
        throw new ConflictError(
          `توجد إعادة تقييم نشطة مسبقاً بتاريخ ${date} — اعكسها أولاً قبل إعادة التقييم`,
        );
      }

      // إعادة احتساب الأرصدة من الدفتر مباشرةً لمنع التلاعب بالرصيد أو السعر من العميل.
      const dbBalances = await this.queryForeignBalances(tx, date, baseCurrency);
      const balanceMap = new Map<string, RevaluationBalanceRow>();
      for (const row of dbBalances) {
        balanceMap.set(
          balanceKey(row.account_code, row.partner_type, row.partner_id, row.currency_code),
          row,
        );
      }

      const accountsByCode = new Map<string, { id: string; account_type: string | null }>();
      for (const code of new Set(input.items.map((it) => it.account_code))) {
        const { rows: accRows } = await tx.query<{ id: string; account_type: string | null }>(
          "SELECT id::text AS id, account_type::text AS account_type FROM public.accounts WHERE code = $1",
          [code],
        );
        if (!accRows[0]) throw new NotFoundError("account", code);
        accountsByCode.set(code, accRows[0]);
      }

      const rateCache = new Map<string, number>();
      const resolveNewRate = async (currencyCode: string): Promise<number> => {
        const ccy = currencyCode.trim().toUpperCase();
        const cached = rateCache.get(ccy);
        if (cached !== undefined) return cached;
        const resolved = await this.currencyService.resolveRateInner(
          tx,
          ccy,
          baseCurrency,
          date,
          companyId,
        );
        if (!(resolved.rate > 0)) {
          throw new BusinessRuleError(`لا يوجد سعر صرف صالح للعملة ${ccy} بتاريخ ${date}`);
        }
        rateCache.set(ccy, resolved.rate);
        return resolved.rate;
      };

      const seenKeys = new Set<string>();
      const computed = [];
      for (const it of input.items) {
        const ccy = it.currency_code.trim().toUpperCase();
        const key = balanceKey(it.account_code, it.partner_type, it.partner_id, ccy);
        if (seenKeys.has(key)) {
          throw new BusinessRuleError(`تم تكرار البند (${it.account_code} / ${ccy}) في نفس الطلب`);
        }
        seenKeys.add(key);

        const dbRow = balanceMap.get(key);
        if (!dbRow) {
          throw new BusinessRuleError(
            `الرصيد الأجنبي للحساب ${it.account_code} (${ccy}) غير موجود أو تغيّر حتى تاريخ ${date} — أعد المعاينة`,
          );
        }
        const foreignBalance = round2(Math.abs(Number(dbRow.foreign_balance)));
        const baseBalance = round2(Math.abs(Number(dbRow.base_balance)));
        if (foreignBalance === 0) continue;

        const oldRate = normalizeRate(baseBalance / foreignBalance) || 1;
        const newRate = await resolveNewRate(ccy);
        const raw = computeUnrealizedFx({
          foreignBalance,
          oldRate,
          newRate,
        });
        const account = accountsByCode.get(it.account_code)!;
        const { side, unclassified } = FxService.resolveRevaluationSide(
          account.account_type ?? dbRow.account_type,
        );
        if (unclassified) {
          this.logger.warn(
            `حساب ${it.account_code} بلا نوع (${account.account_type ?? "null"}) — عُومل كأصل افتراضيًا ويحتاج تصنيفًا في دليل الحسابات`,
          );
        }
        const gainLoss = FxService.accountingGainLoss(raw.gainLoss, side);
        computed.push({
          account_code: it.account_code,
          partner_type: it.partner_type ?? null,
          partner_id: it.partner_id ?? null,
          currency_code: ccy,
          foreign_balance: foreignBalance,
          old_rate: oldRate,
          new_rate: newRate,
          ...raw,
          gainLoss,
          side,
          unclassified,
          accountId: account.id,
        });
      }

      const totalGain = round2(
        computed.filter((c) => c.gainLoss > 0).reduce((s, c) => s + c.gainLoss, 0),
      );
      const totalLoss = round2(
        computed.filter((c) => c.gainLoss < 0).reduce((s, c) => s - c.gainLoss, 0),
      );

      let revaluationId: string;
      try {
        const { rows: rvRows } = await tx.query<{ id: string }>(
          `INSERT INTO public.fx_revaluations
             (revaluation_date, status, total_gain, total_loss, notes, created_by, company_id)
           VALUES ($1::date, 'DRAFT', $2, $3, $4, $5::uuid, $6::uuid)
           RETURNING id::text AS id`,
          [date, totalGain, totalLoss, input.notes ?? null, session.userId, companyId],
        );
        revaluationId = rvRows[0].id;
      } catch (err) {
        if ((err as { code?: string }).code === "23505") {
          throw new ConflictError(
            `توجد إعادة تقييم نشطة مسبقاً بتاريخ ${date} — اعكسها أولاً قبل إعادة التقييم`,
          );
        }
        throw err;
      }

      for (const c of computed) {
        await tx.query(
          `INSERT INTO public.fx_revaluation_lines
             (revaluation_id, account_id, partner_type, partner_id, currency_code,
              foreign_balance, old_rate, new_rate, base_before, base_after, gain_loss)
           VALUES ($1::uuid, $2::uuid, $3, $4::uuid, $5::char(3), $6, $7, $8, $9, $10, $11)`,
          [
            revaluationId,
            c.accountId,
            c.partner_type,
            c.partner_id,
            c.currency_code,
            c.foreign_balance,
            c.old_rate,
            c.new_rate,
            c.baseBefore,
            c.baseAfter,
            c.gainLoss,
          ],
        );
      }

      const lines: Array<{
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
        reval_currency_code?: string | null;
      }> = [];
      for (const c of computed) {
        if (c.gainLoss === 0) continue;
        const amount = Math.abs(c.gainLoss);
        if (c.gainLoss > 0) {
          lines.push({
            account_code: c.account_code,
            debit: amount,
            memo: `إعادة تقييم ${c.currency_code}`,
            partner_type: c.partner_type,
            partner_id: c.partner_id,
            currency_code: baseCurrency,
            exchange_rate: 1,
            original_debit: 0,
            original_credit: 0,
            reval_currency_code: c.currency_code,
          });
          lines.push({
            account_code: FX_GAIN_ACCOUNT_CODE,
            credit: amount,
            memo: `ربح فرق عملة غير محقق ${c.currency_code}`,
            currency_code: baseCurrency,
            exchange_rate: 1,
            original_debit: 0,
            original_credit: amount,
          });
        } else {
          lines.push({
            account_code: FX_LOSS_ACCOUNT_CODE,
            debit: amount,
            memo: `خسارة فرق عملة غير محققة ${c.currency_code}`,
            currency_code: baseCurrency,
            exchange_rate: 1,
            original_debit: amount,
            original_credit: 0,
          });
          lines.push({
            account_code: c.account_code,
            credit: amount,
            memo: `إعادة تقييم ${c.currency_code}`,
            partner_type: c.partner_type,
            partner_id: c.partner_id,
            currency_code: baseCurrency,
            exchange_rate: 1,
            original_debit: 0,
            original_credit: 0,
            reval_currency_code: c.currency_code,
          });
        }
      }

      if (lines.length === 0) {
        throw new BusinessRuleError("لا توجد فروقات لإعادة التقييم (كل الفروقات صفر)");
      }

      const { entryId } = await this.accountingService.createJournalEntryInner(tx, session, {
        memo: input.notes?.trim()
          ? `إعادة تقييم فروق العملة — ${input.notes.trim()}`
          : "إعادة تقييم فروق العملة",
        entryDate: date,
        sourceType: "fx_revaluation",
        sourceId: revaluationId,
        isSystem: true,
        currencyCode: baseCurrency,
        exchangeRate: 1,
        lines,
      });

      await tx.query(
        `UPDATE public.fx_revaluations SET status = 'POSTED', journal_entry_id = $2::uuid WHERE id = $1::uuid`,
        [revaluationId, entryId],
      );

      const unclassifiedAccounts = Array.from(
        new Set(computed.filter((c) => c.unclassified).map((c) => c.account_code)),
      );
      return {
        revaluationId,
        journalEntryId: entryId,
        totalGain,
        totalLoss,
        unclassifiedAccounts,
      };
    });
  }

  /**
   * عكس إعادة تقييم مرحّلة (C-3): يعكس قيد اليومية عبر AccountingService
   * ويحدّث حالة إعادة التقييم إلى REVERSED لإتاحة إعادة التقييم لنفس التاريخ.
   */
  async reverseRevaluation(
    session: ServerSession,
    input: { revaluationId: string; reason: string; reversalDate?: string },
  ): Promise<{ revaluationId: string; reversalEntryId: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertRevaluationRole(tx, session);
      const { rows } = await tx.query<{
        id: string;
        status: string;
        journal_entry_id: string | null;
        revaluation_date: string;
      }>(
        `SELECT id::text AS id, status, journal_entry_id::text AS journal_entry_id,
                revaluation_date::text AS revaluation_date
           FROM public.fx_revaluations
          WHERE id = $1::uuid
          FOR UPDATE`,
        [input.revaluationId],
      );
      const rv = rows[0];
      if (!rv) throw new NotFoundError("fx_revaluation", input.revaluationId);
      if (rv.status === "REVERSED") {
        throw new BusinessRuleError("تم عكس إعادة التقييم هذه مسبقاً");
      }
      if (rv.status !== "POSTED" || !rv.journal_entry_id) {
        throw new BusinessRuleError("لا يمكن عكس إعادة تقييم غير مرحّلة");
      }

      const rev = await this.accountingService.reverseJournalEntryInner(tx, session, {
        entryId: rv.journal_entry_id,
        reason: `عكس إعادة تقييم فروق العملة (${rv.revaluation_date}): ${input.reason.trim()}`,
        reversalDate: input.reversalDate ?? businessTodayKey(),
      });

      await tx.query(
        `UPDATE public.fx_revaluations
            SET status = 'REVERSED',
                reversed_at = now(),
                reversal_entry_id = $2::uuid,
                reversed_by = $3::uuid
          WHERE id = $1::uuid`,
        [rv.id, rev.reversalId, session.userId],
      );

      return { revaluationId: rv.id, reversalEntryId: rev.reversalId };
    });
  }
}
