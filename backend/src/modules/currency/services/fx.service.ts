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
import { computeRealizedFx, computeRevaluationDelta, round2 } from "./fx-calculator";

/** أكواد حسابات فروقات العملة (Seed: 4913 أرباح، 5711 خسائر — موجود). */
export const FX_GAIN_ACCOUNT_CODE = "4913";
export const FX_LOSS_ACCOUNT_CODE = "5711";

/**
 * طبيعة الحساب (من account_type في دليل الحسابات) — وصفية للعرض.
 * الربح/الخسارة يُحددان من إشارة الرصيد: Δ = الأجنبي الموقّع × السعر الجديد − الأساسي الموقّع.
 */
export type RevaluationSide = "ASSET" | "LIABILITY";

export interface RealizedFxResult {
  settledBase: number;
  invoicedBase: number;
  gainLoss: number;
  /** كود حساب الطرف المقابل: ربح 4913 أو خسارة 5711 (null إن لا فرق). */
  accountCode: string | null;
}

export interface RevaluationLineRow {
  account_code: string;
  account_name: string | null;
  partner_type: string | null;
  partner_id: string | null;
  partner_name?: string | null;
  currency_code: string;
  foreign_balance: number;
  old_rate: number;
  new_rate: number;
  base_before: number;
  base_after: number;
  gain_loss: number;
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

/** بند إعادة تقييم محسوب؛ المبالغ موقّعة (مدين − دائن) وgain_loss موجب = ربح. */
export interface RevaluationItem {
  account_code: string;
  account_name: string;
  account_type: string | null;
  side: RevaluationSide;
  unclassified: boolean;
  partner_type: string | null;
  partner_id: string | null;
  /** اسم العميل/المورد للعرض (U3)؛ null إن لم يوجد طرف أو لم يُعثر عليه. */
  partner_name?: string | null;
  currency_code: string;
  foreign_balance: number;
  old_rate: number;
  new_rate: number;
  base_before: number;
  base_after: number;
  gain_loss: number;
  /** رصيد أساسي متبقٍ بلا رصيد أجنبي (A2) — يُصفّى بالكامل. */
  residual_only: boolean;
}

function balanceKey(
  accountCode: string,
  partnerType: string | null | undefined,
  partnerId: string | null | undefined,
  currencyCode: string,
): string {
  return `${accountCode}|${partnerType ?? ""}|${partnerId ?? ""}|${currencyCode.trim().toUpperCase()}`;
}

export interface RevaluationHistoryRow {
  id: string;
  revaluation_date: string;
  status: string;
  total_gain: number;
  total_loss: number;
  notes: string | null;
  auto_reversal_date: string | null;
  entry_number: string | null;
  auto_reversal_entry_number: string | null;
  reversed_at: string | null;
  created_at: string;
  line_count: number;
}

/** التاريخ التالي لمفتاح تاريخ YYYY-MM-DD (تقويمي، بدون منطقة زمنية). */
export function nextDateKey(date: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.trim());
  if (!m) throw new BusinessRuleError(`تاريخ غير صالح: ${date}`);
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + 1));
  return d.toISOString().slice(0, 10);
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
   * طبيعة الحساب من دليل الحسابات — للعرض والتحذير فقط.
   * الإشارة المحاسبية للفرق تُؤخذ من إشارة الرصيد الفعلي (computeRevaluationDelta) لا من هنا.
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
   * يُعيد أيضاً الأرصدة الأساسية المتبقية التي صار رصيدها الأجنبي صفراً (A2) لتُصفّى.
   * يقتصر على الحسابات المؤهلة حسب accounts.fx_revaluation_policy (A3).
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
          -- A3: البنود النقدية فقط (IAS 21)؛ الإيرادات والمصروفات والمخزون والدفعات المقدمة تبقى بسعرها التاريخي.
          AND public.fx_account_is_revaluable(a.fx_revaluation_policy, a.account_type::text, a.code)
        GROUP BY a.code, a.name_ar, a.account_type, jl.partner_type, jl.partner_id, coalesce(jl.reval_currency_code, jl.currency_code)
       HAVING round(
                coalesce(
                  sum(CASE WHEN jl.reval_currency_code IS NULL THEN jl.original_debit - jl.original_credit ELSE 0 END),
                  0
                ),
                2
              ) <> 0
           OR round(coalesce(sum(jl.debit - jl.credit), 0), 2) <> 0
        ORDER BY a.code, coalesce(jl.reval_currency_code, jl.currency_code)`,
      [date, baseCurrency],
    );
    return rows;
  }

  /**
   * دالة الحساب الموحّدة (L3) التي تستدعيها المعاينة والترحيل معاً، فلا يختلفان أبداً.
   * الإشارة مأخوذة من الرصيد الفعلي وليس من نوع الحساب (A4).
   */
  private async computeRevaluation(
    tx: PoolClient,
    date: string,
    baseCurrency: string,
    companyId: string | null,
  ): Promise<{ items: RevaluationItem[]; missingRateCurrencies: string[] }> {
    const balances = await this.queryForeignBalances(tx, date, baseCurrency);
    const items: RevaluationItem[] = [];
    const missingRateSet = new Set<string>();
    const rateCache = new Map<string, number | null>();

    for (const b of balances) {
      const ccy = b.currency_code.trim().toUpperCase();
      const foreignSigned = round2(Number(b.foreign_balance));
      const baseSigned = round2(Number(b.base_balance));
      if (foreignSigned === 0 && baseSigned === 0) continue;

      let newRate = rateCache.get(ccy);
      if (newRate === undefined) {
        try {
          const r = await this.currencyService.resolveRateInner(
            tx,
            ccy,
            baseCurrency,
            date,
            companyId,
          );
          newRate = r.rate > 0 ? r.rate : null;
        } catch {
          newRate = null;
        }
        rateCache.set(ccy, newRate);
      }
      if (newRate === null) {
        missingRateSet.add(ccy);
        continue;
      }

      const { baseBefore, baseAfter, delta, oldRate } = computeRevaluationDelta({
        foreignSigned,
        baseSigned,
        newRate,
      });
      const { side, unclassified } = FxService.resolveRevaluationSide(b.account_type);
      items.push({
        account_code: b.account_code,
        account_name: b.account_name ?? b.account_code,
        account_type: b.account_type,
        side,
        unclassified,
        partner_type: b.partner_type,
        partner_id: b.partner_id,
        currency_code: ccy,
        foreign_balance: foreignSigned,
        old_rate: oldRate,
        new_rate: newRate,
        base_before: baseBefore,
        base_after: baseAfter,
        gain_loss: delta,
        residual_only: foreignSigned === 0,
      });
    }
    return { items, missingRateCurrencies: Array.from(missingRateSet) };
  }

  private static totals(items: Array<{ gain_loss: number }>): {
    totalGain: number;
    totalLoss: number;
    net: number;
  } {
    const totalGain = round2(
      items.filter((i) => i.gain_loss > 0).reduce((s, i) => s + i.gain_loss, 0),
    );
    const totalLoss = round2(
      items.filter((i) => i.gain_loss < 0).reduce((s, i) => s - i.gain_loss, 0),
    );
    return { totalGain, totalLoss, net: round2(totalGain - totalLoss) };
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
    items: RevaluationItem[];
    totalGain: number;
    totalLoss: number;
    net: number;
    missingRateCurrencies: string[];
  }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertRevaluationRole(tx, session);
      const date = input.revaluationDate ?? businessTodayKey();
      const baseCurrency = await readBaseCurrency(tx);
      const { items, missingRateCurrencies } = await this.computeRevaluation(
        tx,
        date,
        baseCurrency,
        resolveCompanyContext(session).companyId,
      );
      const nonZero = items.filter((i) => i.gain_loss !== 0);
      await FxService.attachPartnerNames(tx, nonZero);
      return {
        revaluationDate: date,
        baseCurrency,
        items: nonZero,
        ...FxService.totals(nonZero),
        missingRateCurrencies,
      };
    });
  }

  /**
   * ترحيل إعادة تقييم الأرصدة بعملة أجنبية (Unrealized FX).
   * - يمنع تكرار إعادة التقييم النشطة لنفس التاريخ والشركة.
   * - يعيد احتساب الأرصدة وأسعار الصرف من الخادم بنفس دالة المعاينة (لا يثق بقيم الواجهة).
   * - قفل استشاري على مستوى الشركة يمنع ترحيلين متزامنين (L2).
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
    autoReversalEntryId: string;
    autoReversalDate: string;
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

      // L2: ترحيل واحد لكل شركة في اللحظة نفسها.
      await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
        `fx_revaluation:${companyId ?? "default"}`,
      ]);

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

      // A6: لا تُرحَّل إعادة تقييم بتاريخ أقدم من آخر إعادة تقييم مرحّلة للشركة.
      const { rows: laterRows } = await tx.query<{ revaluation_date: string }>(
        `SELECT revaluation_date::text AS revaluation_date
           FROM public.fx_revaluations
          WHERE revaluation_date > $1::date
            AND status = 'POSTED'
            AND company_id IS NOT DISTINCT FROM $2::uuid
          ORDER BY revaluation_date DESC
          LIMIT 1`,
        [date, companyId],
      );
      if (laterRows.length > 0) {
        throw new BusinessRuleError(
          `توجد إعادة تقييم مرحّلة بتاريخ لاحق (${laterRows[0].revaluation_date}) — لا يمكن التقييم بتاريخ أقدم ${date}`,
        );
      }

      // A1: العكس التلقائي بتاريخ اليوم التالي يتطلب فترة مالية مفتوحة لذلك التاريخ.
      const autoReversalDate = nextDateKey(date);
      await this.assertOpenForRevaluation(tx, date);
      await this.assertOpenForRevaluation(tx, autoReversalDate);

      // إعادة احتساب الأرصدة من الدفتر مباشرةً بنفس دالة المعاينة.
      const { items: serverItems, missingRateCurrencies } = await this.computeRevaluation(
        tx,
        date,
        baseCurrency,
        companyId,
      );
      const serverMap = new Map<string, RevaluationItem>();
      for (const it of serverItems) {
        serverMap.set(
          balanceKey(it.account_code, it.partner_type, it.partner_id, it.currency_code),
          it,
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

      const seenKeys = new Set<string>();
      const computed: Array<RevaluationItem & { accountId: string }> = [];
      for (const it of input.items) {
        const ccy = it.currency_code.trim().toUpperCase();
        const key = balanceKey(it.account_code, it.partner_type, it.partner_id, ccy);
        if (seenKeys.has(key)) {
          throw new BusinessRuleError(`تم تكرار البند (${it.account_code} / ${ccy}) في نفس الطلب`);
        }
        seenKeys.add(key);
        if (missingRateCurrencies.includes(ccy)) {
          throw new BusinessRuleError(`لا يوجد سعر صرف صالح للعملة ${ccy} بتاريخ ${date}`);
        }
        const serverItem = serverMap.get(key);
        if (!serverItem) {
          throw new BusinessRuleError(
            `الرصيد الأجنبي للحساب ${it.account_code} (${ccy}) غير موجود أو تغيّر حتى تاريخ ${date} — أعد المعاينة`,
          );
        }
        const account = accountsByCode.get(it.account_code)!;
        if (serverItem.unclassified) {
          this.logger.warn(
            `حساب ${it.account_code} بلا نوع (${account.account_type ?? "null"}) — يحتاج تصنيفًا في دليل الحسابات`,
          );
        }
        computed.push({ ...serverItem, accountId: account.id });
      }

      const { totalGain, totalLoss } = FxService.totals(computed);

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
            c.base_before,
            c.base_after,
            c.gain_loss,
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
        if (c.gain_loss === 0) continue;
        const amount = Math.abs(c.gain_loss);
        if (c.gain_loss > 0) {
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

      // A1: عكس تلقائي في اليوم التالي — يبقى الفرق غير المحقق في قوائم تاريخ T فقط،
      // ويُحسب المحقق عند السداد من سعر المستند الأصلي دون ازدواج ولا رصيد معلّق.
      const autoReversal = await this.accountingService.reverseJournalEntryInner(tx, session, {
        entryId,
        reason: `عكس تلقائي لإعادة تقييم فروق العملة بتاريخ ${date}`,
        reversalDate: autoReversalDate,
      });

      await tx.query(
        `UPDATE public.fx_revaluations
            SET status = 'POSTED',
                journal_entry_id = $2::uuid,
                auto_reversal_entry_id = $3::uuid,
                auto_reversal_date = $4::date
          WHERE id = $1::uuid`,
        [revaluationId, entryId, autoReversal.reversalId, autoReversalDate],
      );

      await this.audit(tx, session, "fx.revaluation.posted", revaluationId, {
        revaluation_date: date,
        journal_entry_id: entryId,
        auto_reversal_entry_id: autoReversal.reversalId,
        auto_reversal_date: autoReversalDate,
        total_gain: totalGain,
        total_loss: totalLoss,
        items: computed.length,
      });

      const unclassifiedAccounts = Array.from(
        new Set(computed.filter((c) => c.unclassified).map((c) => c.account_code)),
      );
      return {
        revaluationId,
        journalEntryId: entryId,
        autoReversalEntryId: autoReversal.reversalId,
        autoReversalDate,
        totalGain,
        totalLoss,
        unclassifiedAccounts,
      };
    });
  }

  /**
   * إلغاء إعادة تقييم مرحّلة (C-3 / A6).
   * - الجديدة (لها عكس تلقائي بتاريخ T+1): يُنشأ قيد إلغاء بتاريخ T يعاكس قيد التقييم،
   *   ويُعكس قيد العكس التلقائي بتاريخه T+1، فيصبح الأثر صفراً في كل تاريخ.
   * - القديمة (بلا عكس تلقائي): يُعكس قيد التقييم بتاريخ الطلب، والافتراضي اليوم التالي
   *   لتاريخ التقييم وليس تاريخ اليوم.
   * في الحالتين تصبح الحالة REVERSED ويُتاح التقييم مجدداً لنفس التاريخ.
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
        auto_reversal_entry_id: string | null;
        auto_reversal_date: string | null;
        revaluation_date: string;
        company_id: string | null;
      }>(
        `SELECT id::text AS id, status, journal_entry_id::text AS journal_entry_id,
                auto_reversal_entry_id::text AS auto_reversal_entry_id,
                auto_reversal_date::text AS auto_reversal_date,
                revaluation_date::text AS revaluation_date,
                company_id::text AS company_id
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
      const reason = input.reason?.trim() || "بدون سبب";

      // A6: الإلغاء يتم بترتيب زمني عكسي — لا تُلغى إعادة تقييم تليها أخرى مرحّلة.
      const { rows: laterRows } = await tx.query<{ revaluation_date: string }>(
        `SELECT revaluation_date::text AS revaluation_date
           FROM public.fx_revaluations
          WHERE revaluation_date > $1::date
            AND status = 'POSTED'
            AND company_id IS NOT DISTINCT FROM $2::uuid
          LIMIT 1`,
        [rv.revaluation_date, rv.company_id],
      );
      if (laterRows.length > 0) {
        throw new BusinessRuleError(
          `ألغِ إعادة التقييم اللاحقة (${laterRows[0].revaluation_date}) أولاً قبل إلغاء تقييم ${rv.revaluation_date}`,
        );
      }

      let reversalEntryId: string;
      if (rv.auto_reversal_entry_id && rv.auto_reversal_date) {
        if (input.reversalDate && input.reversalDate !== rv.revaluation_date) {
          throw new BusinessRuleError(
            `إلغاء إعادة تقييم ذات عكس تلقائي يتم بتاريخها ${rv.revaluation_date} فقط`,
          );
        }
        await this.assertOpenForRevaluation(tx, rv.revaluation_date);
        await this.assertOpenForRevaluation(tx, rv.auto_reversal_date);
        const cancel = await this.postCancellationEntry(tx, session, {
          entryId: rv.journal_entry_id,
          revaluationId: rv.id,
          date: rv.revaluation_date,
          reason,
        });
        await this.accountingService.reverseJournalEntryInner(tx, session, {
          entryId: rv.auto_reversal_entry_id,
          reason: `إلغاء إعادة تقييم فروق العملة (${rv.revaluation_date}): ${reason}`,
          reversalDate: rv.auto_reversal_date,
        });
        reversalEntryId = cancel;
      } else {
        const reversalDate = input.reversalDate ?? nextDateKey(rv.revaluation_date);
        await this.assertOpenForRevaluation(tx, reversalDate);
        const rev = await this.accountingService.reverseJournalEntryInner(tx, session, {
          entryId: rv.journal_entry_id,
          reason: `عكس إعادة تقييم فروق العملة (${rv.revaluation_date}): ${reason}`,
          reversalDate,
        });
        reversalEntryId = rev.reversalId;
      }

      await tx.query(
        `UPDATE public.fx_revaluations
            SET status = 'REVERSED',
                reversed_at = now(),
                reversal_entry_id = $2::uuid,
                reversed_by = $3::uuid
          WHERE id = $1::uuid`,
        [rv.id, reversalEntryId, session.userId],
      );

      await this.audit(tx, session, "fx.revaluation.reversed", rv.id, {
        revaluation_date: rv.revaluation_date,
        reversal_entry_id: reversalEntryId,
        mode: rv.auto_reversal_entry_id ? "cancel_with_auto_reversal" : "legacy_reversal",
        reason,
      });

      return { revaluationId: rv.id, reversalEntryId };
    });
  }

  /** قيد إلغاء بتاريخ التقييم نفسه يعاكس سطور قيد التقييم (قيد التقييم معكوس تلقائياً مسبقاً). */
  private async postCancellationEntry(
    tx: PoolClient,
    session: ServerSession,
    args: { entryId: string; revaluationId: string; date: string; reason: string },
  ): Promise<string> {
    const { rows } = await tx.query<{
      account_code: string;
      debit: string;
      credit: string;
      partner_type: string | null;
      partner_id: string | null;
      currency_code: string | null;
      exchange_rate: string | null;
      original_debit: string | null;
      original_credit: string | null;
      reval_currency_code: string | null;
    }>(
      `SELECT a.code AS account_code, jl.debit::text AS debit, jl.credit::text AS credit,
              jl.partner_type::text AS partner_type, jl.partner_id::text AS partner_id,
              jl.currency_code::text AS currency_code, jl.exchange_rate::text AS exchange_rate,
              jl.original_debit::text AS original_debit, jl.original_credit::text AS original_credit,
              jl.reval_currency_code::text AS reval_currency_code
         FROM public.journal_lines jl
         JOIN public.accounts a ON a.id = jl.account_id
        WHERE jl.entry_id = $1::uuid
        ORDER BY jl.created_at, jl.id`,
      [args.entryId],
    );
    if (rows.length === 0) {
      throw new BusinessRuleError("قيد إعادة التقييم بلا سطور — لا يمكن إلغاؤه");
    }
    const num = (v: string | null) => (v == null ? null : Number(v));
    const { entryId } = await this.accountingService.createJournalEntryInner(tx, session, {
      memo: `إلغاء إعادة تقييم فروق العملة (${args.date}) — ${args.reason}`,
      entryDate: args.date,
      sourceType: "fx_revaluation_cancel",
      sourceId: args.revaluationId,
      isSystem: true,
      currencyCode: rows[0].currency_code ?? undefined,
      exchangeRate: 1,
      lines: rows.map((l) => ({
        account_code: l.account_code,
        debit: Number(l.credit),
        credit: Number(l.debit),
        partner_type: l.partner_type,
        partner_id: l.partner_id,
        memo: `إلغاء: ${args.reason}`,
        currency_code: l.currency_code,
        exchange_rate: num(l.exchange_rate),
        original_debit: num(l.original_credit),
        original_credit: num(l.original_debit),
        reval_currency_code: l.reval_currency_code,
      })),
    });
    return entryId;
  }

  /** سجل إعادات التقييم (الأحدث أولاً) لشاشة الإدارة. */
  async listRevaluations(
    session: ServerSession,
    input: { limit?: number } = {},
  ): Promise<{ items: RevaluationHistoryRow[] }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertRevaluationRole(tx, session);
      const companyId = resolveCompanyContext(session).companyId;
      const limit = Math.min(Math.max(Math.trunc(input.limit ?? 50), 1), 200);
      const { rows } = await tx.query<RevaluationHistoryRow>(
        `SELECT r.id::text AS id,
                r.revaluation_date::text AS revaluation_date,
                r.status,
                r.total_gain::float8 AS total_gain,
                r.total_loss::float8 AS total_loss,
                r.notes,
                r.auto_reversal_date::text AS auto_reversal_date,
                je.entry_number AS entry_number,
                ar.entry_number AS auto_reversal_entry_number,
                r.reversed_at::text AS reversed_at,
                r.created_at::text AS created_at,
                (SELECT count(*)::int FROM public.fx_revaluation_lines l WHERE l.revaluation_id = r.id) AS line_count
           FROM public.fx_revaluations r
           LEFT JOIN public.journal_entries je ON je.id = r.journal_entry_id
           LEFT JOIN public.journal_entries ar ON ar.id = r.auto_reversal_entry_id
          WHERE r.status IN ('POSTED', 'REVERSED')
            AND ($1::uuid IS NULL OR r.company_id IS NOT DISTINCT FROM $1::uuid)
          ORDER BY r.revaluation_date DESC, r.created_at DESC
          LIMIT $2`,
        [companyId, limit],
      );
      return { items: rows };
    });
  }

  /** يضيف أسماء العملاء والموردين للعرض فقط (U3)؛ لا يؤثر في الحساب أو مفتاح الرصيد. */
  private static async attachPartnerNames(
    tx: PoolClient,
    items: Array<{
      partner_type: string | null;
      partner_id: string | null;
      partner_name?: string | null;
    }>,
  ): Promise<void> {
    const ids = (type: string) =>
      Array.from(
        new Set(
          items
            .filter((i) => i.partner_id && (i.partner_type ?? "").toLowerCase() === type)
            .map((i) => i.partner_id as string),
        ),
      );
    const customers = ids("customer");
    const suppliers = ids("supplier");
    const names = new Map<string, string>();
    if (customers.length > 0 || suppliers.length > 0) {
      const { rows } = await tx.query<{ kind: string; id: string; name: string }>(
        `SELECT 'customer' AS kind, id::text AS id, name FROM public.customers WHERE id = ANY($1::uuid[])
         UNION ALL
         SELECT 'supplier' AS kind, id::text AS id, name FROM public.suppliers WHERE id = ANY($2::uuid[])`,
        [customers, suppliers],
      );
      for (const r of rows) names.set(`${r.kind}|${r.id}`, r.name);
    }
    for (const i of items) {
      i.partner_name = i.partner_id
        ? (names.get(`${(i.partner_type ?? "").toLowerCase()}|${i.partner_id}`) ?? null)
        : null;
    }
  }

  /** سطور عملية إعادة تقييم واحدة لعرض تفاصيلها في السجل. */
  async getRevaluationLines(
    session: ServerSession,
    revaluationId: string,
  ): Promise<{ items: RevaluationLineRow[] }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertRevaluationRole(tx, session);
      const companyId = resolveCompanyContext(session).companyId;
      const { rows } = await tx.query<RevaluationLineRow>(
        `SELECT a.code AS account_code, a.name_ar AS account_name,
                l.partner_type, l.partner_id::text AS partner_id,
                l.currency_code::text AS currency_code,
                l.foreign_balance::float8 AS foreign_balance,
                l.old_rate::float8 AS old_rate, l.new_rate::float8 AS new_rate,
                l.base_before::float8 AS base_before, l.base_after::float8 AS base_after,
                l.gain_loss::float8 AS gain_loss
           FROM public.fx_revaluation_lines l
           JOIN public.fx_revaluations r ON r.id = l.revaluation_id
           JOIN public.accounts a ON a.id = l.account_id
          WHERE l.revaluation_id = $1::uuid
            AND ($2::uuid IS NULL OR r.company_id IS NOT DISTINCT FROM $2::uuid)
          ORDER BY l.currency_code, a.code, l.id`,
        [revaluationId, companyId],
      );
      await FxService.attachPartnerNames(tx, rows);
      return { items: rows };
    });
  }

  private async audit(
    tx: PoolClient,
    session: ServerSession,
    action: string,
    revaluationId: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    await tx.query(
      `INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, payload)
       VALUES ($1, 'fx_revaluation', $2::uuid, $3::uuid, $4::jsonb)`,
      [action, revaluationId, session.userId, JSON.stringify(payload)],
    );
  }

  private async assertOpenForRevaluation(tx: PoolClient, date: string): Promise<void> {
    const { rows } = await tx.query<{ status: string | null }>(
      `SELECT status::text AS status FROM public.fiscal_periods
        WHERE $1::date BETWEEN start_date AND end_date LIMIT 1`,
      [date],
    );
    if (rows.length > 0 && rows[0].status === "CLOSED") {
      throw new BusinessRuleError(
        `الفترة المالية المحتوية على ${date} مقفلة — إعادة التقييم وعكسها التلقائي يتطلبان فترتين مفتوحتين`,
      );
    }
    await this.accountingService.assertPeriodOpen(tx, date);
  }
}
