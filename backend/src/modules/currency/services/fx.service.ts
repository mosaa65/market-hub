import { Injectable, Logger } from "@nestjs/common";
import type { PoolClient } from "pg";
import { TransactionRunner } from "../../../core/database/transaction-runner";
import { businessTodayKey } from "../../../core/database/business-time";
import { ServerSession, resolveCompanyContext } from "../../../core/auth/session-context";
import {
  AuthorizationError,
  BusinessRuleError,
  NotFoundError,
} from "../../../core/errors/domain-error";
import { IdentityRepository } from "../../identity/infrastructure/identity.repository";
import { AccountingService } from "../../accounting/services/accounting.service";
import { CurrencyService } from "./currency.service";
import { computeRealizedFx, computeUnrealizedFx, round2 } from "./fx-calculator";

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
   *
   * الاستخدام من خدمة السداد:
   *   const fxLine = fxService.buildRealizedFxLine({...});
   *   lines.push(...(fxLine ? [fxLine] : []));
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
    // ربح = دائن 4913، خسارة = مدين 5711.
    return r.gainLoss > 0
      ? { account_code: FX_GAIN_ACCOUNT_CODE, debit: 0, credit: amount, memo: input.memo }
      : { account_code: FX_LOSS_ACCOUNT_CODE, debit: amount, credit: 0, memo: input.memo };
  }

  /**
   * سعر فعّال داخل معاملة (يُستخدم من خدمات المبيعات/المشتريات/الخزينة).
   * يُعيد سعر 1 إن كانت العملة = العملة الأساسية.
   * `companyId` (اختياري — المرحلة 10): يُستخدم لعزل أسعار الشركة عن غيرها.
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
   * ASSET ⇒ "ASSET"، LIABILITY ⇒ "LIABILITY"، وأي نوع آخر أو فارغ ⇒ "ASSET" (افتراضي)
   * مع إعلام `unclassified=true` ليُسجَّل تحذير.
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
   * - الأصل: الإشارة كما هي من computeUnrealizedFx (صعود السعر = ربح).
   * - الالتزام: تُقلب الإشارة (صعود السعر = خسارة).
   */
  static accountingGainLoss(rawGainLoss: number, side: RevaluationSide): number {
    return side === "LIABILITY" ? -rawGainLoss : rawGainLoss;
  }

  /**
   * معاينة إعادة التقييم (قراءة فقط): تحسب الأرصدة بعملة أجنبية لكل (حساب، طرف، عملة)
   * من سطور القيود المرحّلة حتى تاريخ المعاينة، وتُعيد السعر القديم (المجمّد/المتوسط)
   * والسعر الجديد (السعر الفعّال لتاريخ المعاينة) والفرق المتوقع لكل بند (بالإشارة المحاسبية).
   * لا تُنشئ أي قيد — للمعاينة والاعتماد لاحقاً عبر postRevaluation.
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
  }> {
    return this.txRunner.withTransaction(async (tx) => {
      const isOwner = await this.identityRepo.hasRole(tx, session.userId, "owner");
      const isManager = await this.identityRepo.hasRole(tx, session.userId, "manager");
      const isAccountant = await this.identityRepo.hasRole(tx, session.userId, "accountant");
      if (!isOwner && !isManager && !isAccountant) {
        throw new AuthorizationError("إعادة تقييم فروق العملة متاحة للمالك/المدير/المحاسب فقط");
      }
      const date = input.revaluationDate ?? businessTodayKey();
      const { rows: settings } = await tx.query<{ currency: string | null }>(
        "SELECT currency FROM public.company_settings WHERE id = 1",
      );
      const rawBase = (settings?.[0]?.currency ?? "").trim().toUpperCase();
      const baseCurrency = /^[A-Z]{3}$/.test(rawBase) ? rawBase : "YER";

      // الأرصدة الأجنبية (أصلية) لكل (حساب، طرف، عملة) من القيود المرحّلة حتى التاريخ.
      // نستبعد سطور فروق العملة نفسها (4913/5711) وحسابات الحد/حقوق الملكية.
      const { rows: balances } = await tx.query<{
        account_code: string;
        account_name: string | null;
        account_type: string | null;
        partner_type: string | null;
        partner_id: string | null;
        currency_code: string;
        foreign_balance: string;
        base_balance: string;
      }>(
        `SELECT a.code AS account_code,
                a.name_ar AS account_name,
                a.account_type::text AS account_type,
                jl.partner_type,
                jl.partner_id::text AS partner_id,
                jl.currency_code::text AS currency_code,
                round(coalesce(sum(jl.original_debit - jl.original_credit), 0), 2)::text AS foreign_balance,
                round(coalesce(sum(jl.debit - jl.credit), 0), 2)::text AS base_balance
           FROM public.journal_lines jl
           JOIN public.journal_entries je ON je.id = jl.entry_id
           JOIN public.accounts a ON a.id = jl.account_id
          WHERE je.status IN ('POSTED', 'REVERSED')
            AND je.entry_date <= $1::date
            AND jl.currency_code <> $2::char(3)
            AND a.code NOT IN ('4913', '5711')
          GROUP BY a.code, a.name_ar, a.account_type, jl.partner_type, jl.partner_id, jl.currency_code
         HAVING round(coalesce(sum(jl.original_debit - jl.original_credit), 0), 2) <> 0
          ORDER BY a.code, jl.currency_code`,
        [date, baseCurrency],
      );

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

      for (const b of balances) {
        // المقدار المطلق للرصيد (اتجاه المدين/الدائن يحدده side من نوع الحساب،
        // كما في postRevaluation: الرصيد موجب والجهة تقلب الإشارة للالتزام).
        const foreignBalance = round2(Math.abs(Number(b.foreign_balance)));
        const baseBalance = round2(Math.abs(Number(b.base_balance)));
        if (foreignBalance === 0) continue;
        // السعر القديم = متوسط السعر الفعّال على الرصيد (القيمة الأساسية ÷ الرصيد الأجنبي).
        const oldRate = round2(baseBalance / foreignBalance) || 1;
        // السعر الجديد = السعر الفعّال للعملة مقابل الأساسية في تاريخ المعاينة.
        let newRate = 1;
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
          continue;
        }
        if (!(newRate > 0)) continue;
        const { baseBefore, baseAfter, gainLoss: rawGain } = computeUnrealizedFx({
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
      };
    });
  }

  /**
   * إعادة تقييم الأرصدة بعملة أجنبية (Unrealized) — المرحلة 3: نجهّز الآلية
   * وتُستدعى فعلياً في المرحلة 8 (التقارير/نهاية الفترة). تُنشئ رأساً وسطوراً
   * وقيداً عند POST.
   *
   * حالياً: تحسب الفرق لكل (حساب، طرف، عملة) وارد في `items` وتُرحّل قيداً
   * موازناً: خسارة/ربح مقابل الحساب الأصلي.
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
        foreign_balance: number;
        old_rate: number;
        new_rate: number;
      }>;
      notes?: string;
    },
  ): Promise<{
    revaluationId: string;
    journalEntryId: string;
    totalGain: number;
    totalLoss: number;
    /** حسابات عُوملت كأصل افتراضيًا لعدم وجود نوع ASSET/LIABILITY لها في دليل الحسابات. */
    unclassifiedAccounts: string[];
  }> {
    return this.txRunner.withTransaction(async (tx) => {
      const isOwner = await this.identityRepo.hasRole(tx, session.userId, "owner");
      const isManager = await this.identityRepo.hasRole(tx, session.userId, "manager");
      const isAccountant = await this.identityRepo.hasRole(tx, session.userId, "accountant");
      if (!isOwner && !isManager && !isAccountant) {
        throw new AuthorizationError("إعادة تقييم فروق العملة متاحة للمالك/المدير/المحاسب فقط");
      }
      if (!input.items || input.items.length === 0) {
        throw new BusinessRuleError("لا توجد بنود لإعادة التقييم");
      }
      const date = input.revaluationDate ?? businessTodayKey();

      // نوع كل حساب من دليل الحسابات (المصدر الوحيد لاتجاه التقييم) قبل حساب الإجماليات.
      const accountsByCode = new Map<string, { id: string; account_type: string | null }>();
      for (const code of new Set(input.items.map((it) => it.account_code))) {
        const { rows: accRows } = await tx.query<{ id: string; account_type: string | null }>(
          "SELECT id::text AS id, account_type::text AS account_type FROM public.accounts WHERE code = $1",
          [code],
        );
        if (!accRows[0]) throw new NotFoundError("account", code);
        accountsByCode.set(code, accRows[0]);
      }

      const computed = input.items.map((it) => {
        const raw = computeUnrealizedFx({
          foreignBalance: it.foreign_balance,
          oldRate: it.old_rate,
          newRate: it.new_rate,
        });
        const account = accountsByCode.get(it.account_code)!;
        const { side, unclassified } = FxService.resolveRevaluationSide(account.account_type);
        if (unclassified) {
          this.logger.warn(
            `حساب ${it.account_code} بلا نوع (${account.account_type ?? "null"}) — عُومل كأصل افتراضيًا ويحتاج تصنيفًا في دليل الحسابات`,
          );
        }
        // الإشارة المحاسبية النهائية: موجب=ربح غير محقق، سالب=خسارة غير محققة.
        const gainLoss = FxService.accountingGainLoss(raw.gainLoss, side);
        return { ...it, ...raw, gainLoss, side, unclassified, accountId: account.id };
      });

      const totalGain = round2(
        computed.filter((c) => c.gainLoss > 0).reduce((s, c) => s + c.gainLoss, 0),
      );
      const totalLoss = round2(
        computed.filter((c) => c.gainLoss < 0).reduce((s, c) => s - c.gainLoss, 0),
      );

      // سياق الشركة (المرحلة 10): الرأس يُوسم بمعرّف شركة الجلسة إن وُجد (NULL = المنشأة الحالية).
      const companyId = resolveCompanyContext(session).companyId;
      const { rows: rvRows } = await tx.query<{ id: string }>(
        `INSERT INTO public.fx_revaluations
           (revaluation_date, status, total_gain, total_loss, notes, created_by, company_id)
         VALUES ($1::date, 'DRAFT', $2, $3, $4, $5::uuid, $6::uuid)
         RETURNING id::text AS id`,
        [date, totalGain, totalLoss, input.notes ?? null, session.userId, companyId],
      );
      const revaluationId = rvRows[0].id;

      for (const c of computed) {
        await tx.query(
          `INSERT INTO public.fx_revaluation_lines
             (revaluation_id, account_id, partner_type, partner_id, currency_code,
              foreign_balance, old_rate, new_rate, base_before, base_after, gain_loss)
           VALUES ($1::uuid, $2::uuid, $3, $4::uuid, $5::char(3), $6, $7, $8, $9, $10, $11)`,
          [
            revaluationId,
            c.accountId,
            c.partner_type ?? null,
            c.partner_id ?? null,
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

      // قيد إعادة التقييم: لكل فرق ربح → دائن 4913، خسارة → مدين 5711،
      // والطرف المقابل على الحساب الأصلي (بأثر معاكس) للحفاظ على التوازن.
      const lines: Array<{
        account_code: string;
        debit?: number;
        credit?: number;
        memo?: string;
        partner_type?: string | null;
        partner_id?: string | null;
      }> = [];
      for (const c of computed) {
        if (c.gainLoss === 0) continue;
        const amount = Math.abs(c.gainLoss);
        // الحساب市内/دائنًا حسب طبيعة الحساب واتجاه الفرق (موجب=ربح):
        //   ربح: الحساب مدين (زيادة أصل أو تخفيض التزام) / دائن 4913.
        //   خسارة: مدين 5711 / الحساب دائن (خفض أصل أو زيادة التزام).
        if (c.gainLoss > 0) {
          lines.push({
            account_code: c.account_code,
            debit: amount,
            memo: `إعادة تقييم ${c.currency_code}`,
            partner_type: c.partner_type ?? null,
            partner_id: c.partner_id ?? null,
          });
          lines.push({
            account_code: FX_GAIN_ACCOUNT_CODE,
            credit: amount,
            memo: `ربح فرق عملة غير محقق ${c.currency_code}`,
          });
        } else {
          lines.push({
            account_code: FX_LOSS_ACCOUNT_CODE,
            debit: amount,
            memo: `خسارة فرق عملة غير محققة ${c.currency_code}`,
          });
          lines.push({
            account_code: c.account_code,
            credit: amount,
            memo: `إعادة تقييم ${c.currency_code}`,
            partner_type: c.partner_type ?? null,
            partner_id: c.partner_id ?? null,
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
        lines,
      });

      await tx.query(
        `UPDATE public.fx_revaluations SET status = 'POSTED', journal_entry_id = $2::uuid WHERE id = $1::uuid`,
        [revaluationId, entryId],
      );

      // الحسابات غير المصنفة (بلا ASSET/LIABILITY) لا تُنتج سلوكًا صامتًا.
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
}
