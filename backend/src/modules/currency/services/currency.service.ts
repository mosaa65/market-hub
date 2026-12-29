import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { TransactionRunner } from "../../../core/database/transaction-runner";
import { businessTodayKey } from "../../../core/database/business-time";
import { ServerSession, resolveCompanyContext } from "../../../core/auth/session-context";
import { isFxRateIsolated } from "../../../core/company/company-policy";
import {
  AuthorizationError,
  BusinessRuleError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from "../../../core/errors/domain-error";
import { IdentityRepository } from "../../identity/infrastructure/identity.repository";
import {
  CurrencyRepository,
  type CurrencyRow,
  type ExchangeRateRow,
} from "../infrastructure/currency.repository";
import { crossRate, normalizeRate } from "./fx-calculator";
import {
  CreateExchangeRateDto,
  CreateCurrencyDto,
  EffectiveRateQueryDto,
  UpdateCurrencyDto,
} from "../dto/currency.dto";

export interface ResolvedRate {
  rate: number;
  via: "DIRECT" | "INVERSE" | "CROSS";
}

@Injectable()
export class CurrencyService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly currencyRepo: CurrencyRepository,
    private readonly identityRepo: IdentityRepository,
  ) {}

  private async assertAdmin(tx: PoolClient, session: ServerSession): Promise<void> {
    const isOwner = await this.identityRepo.hasRole(tx, session.userId, "owner");
    const isManager = await this.identityRepo.hasRole(tx, session.userId, "manager");
    if (!isOwner && !isManager) {
      throw new AuthorizationError("إدارة العملات وأسعار الصرف متاحة للمالك أو المدير فقط");
    }
  }

  private async assertAccountantOrAdmin(tx: PoolClient, session: ServerSession): Promise<void> {
    const isOwner = await this.identityRepo.hasRole(tx, session.userId, "owner");
    const isManager = await this.identityRepo.hasRole(tx, session.userId, "manager");
    const isAccountant = await this.identityRepo.hasRole(tx, session.userId, "accountant");
    if (!isOwner && !isManager && !isAccountant) {
      throw new AuthorizationError("إضافة أسعار الصرف متاحة للمالك أو المدير أو المحاسب فقط");
    }
  }

  /* ───── العملات ───── */

  async listCurrencies(
    session: ServerSession,
  ): Promise<{ baseCurrency: string; currencies: CurrencyRow[] }> {
    return this.txRunner.withTransaction(async (tx) => {
      const base = await this.currencyRepo.getBaseCurrency(tx);
      const company = resolveCompanyContext(session);
      const isolated = await isFxRateIsolated(tx);
      const currencies = await this.currencyRepo.listCurrencies(
        tx,
        base,
        company.companyId,
        isolated,
      );
      return { baseCurrency: base, currencies };
    });
  }

  async updateCurrency(session: ServerSession, input: UpdateCurrencyDto): Promise<CurrencyRow> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertAdmin(tx, session);
      const existing = await this.currencyRepo.findCurrency(tx, input.code);
      if (!existing) throw new NotFoundError("currency", input.code);
      const updated = await this.currencyRepo.updateCurrency(tx, input.code, {
        name_ar: input.name_ar,
        name_en: input.name_en,
        symbol: input.symbol,
        decimal_places: input.decimal_places,
        is_active: input.is_active,
      });
      const nextSymbol = input.symbol?.trim();
      if (nextSymbol && nextSymbol !== existing.symbol) {
        await this.currencyRepo.syncBaseCurrencySymbol(tx, input.code, nextSymbol);
      }
      await this.currencyRepo.insertAudit(
        tx,
        "currency.updated",
        "currency",
        null,
        session.userId,
        { code: input.code, ...input },
      );
      return updated!;
    });
  }

  async createCurrency(session: ServerSession, input: CreateCurrencyDto): Promise<CurrencyRow> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertAdmin(tx, session);
      if (await this.currencyRepo.findCurrency(tx, input.code)) {
        throw new ConflictError(`العملة ${input.code} موجودة مسبقًا`);
      }
      const currency = await this.currencyRepo.createCurrency(tx, {
        code: input.code,
        name_ar: input.name_ar,
        name_en: input.name_en,
        symbol: input.symbol,
        decimal_places: input.decimal_places ?? 2,
      });
      await this.currencyRepo.insertAudit(
        tx,
        "currency.created",
        "currency",
        null,
        session.userId,
        { ...input },
      );
      return currency;
    });
  }

  async setBaseCurrency(session: ServerSession, code: string): Promise<{ baseCurrency: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertAdmin(tx, session);
      const currency = await this.currencyRepo.findCurrency(tx, code);
      if (!currency) throw new NotFoundError("currency", code);
      if (!currency.is_active)
        throw new BusinessRuleError("لا يمكن تحديد عملة غير نشطة كعملة أساسية");
      const previous = await this.currencyRepo.getBaseCurrency(tx);
      if (previous !== code) {
        const { rows } = await tx.query<{ count: string }>(
          `SELECT count(*)::text AS count
             FROM public.journal_entries
            WHERE status IN ('POSTED', 'REVERSED')`,
        );
        if (Number(rows[0]?.count ?? 0) > 0) {
          throw new BusinessRuleError(
            "لا يمكن تغيير العملة الأساسية بعد ترحيل قيود مالية؛ يلزم تحويل محاسبي معتمد ومتكامل",
          );
        }
      }
      await this.currencyRepo.setBaseCurrency(tx, code);
      await this.currencyRepo.insertAudit(
        tx,
        "currency.base_changed",
        "company_settings",
        null,
        session.userId,
        {
          previous,
          next: code,
        },
      );
      return { baseCurrency: code };
    });
  }

  async listAudit(session: ServerSession, limit?: number) {
    return this.txRunner.withTransaction(async (tx) => {
      const safeLimit = Math.min(Math.max(limit ?? 100, 1), 500);
      const { rows } = await tx.query(
        `SELECT a.id::text AS id, a.action, a.entity_type, a.entity_id::text AS entity_id,
                a.payload, a.created_at::text AS created_at,
                coalesce(nullif(trim(p.full_name), ''), a.actor_id::text) AS actor_name
           FROM public.audit_logs a
           LEFT JOIN public.profiles p ON p.id = a.actor_id
          WHERE a.action LIKE 'currency.%'
          ORDER BY a.created_at DESC
          LIMIT $1`,
        [safeLimit],
      );
      return rows;
    });
  }

  /* ───── أسعار الصرف ───── */

  async listRates(
    session: ServerSession,
    filter: { from?: string; to?: string; limit?: number },
  ): Promise<ExchangeRateRow[]> {
    return this.txRunner.withTransaction(async (tx) => {
      // عزل الشركات (المرحلة 10): تُعرض أسعار الشركة + المشتركة، أو الخاصة فقط عند ISOLATED.
      const company = resolveCompanyContext(session);
      const isolated = await isFxRateIsolated(tx);
      return this.currencyRepo.listRates(tx, {
        ...filter,
        companyId: company.companyId,
        isolated,
      });
    });
  }

  /**
   * إضافة سعر صرف جديد (Append-only). لا يُعدَّل/يُحذف القديم.
   * تحقق: العملتان موجودتان ونشطتان ومختلفتان، والسعر > 0، والتاريخ ليس في المستقبل؟
   * (نسمح بالتاريخ الحالي/الماضي؛ يُمنع تكرار نفس الزوج/التاريخ.)
   */
  async createRate(session: ServerSession, input: CreateExchangeRateDto): Promise<ExchangeRateRow> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertAccountantOrAdmin(tx, session);

      if (input.from_currency === input.to_currency) {
        throw new ValidationError("لا يمكن تعريف سعر صرف لعملة مقابل نفسها");
      }
      if (input.effective_date > businessTodayKey()) {
        throw new BusinessRuleError(
          `لا يمكن تسجيل سعر صرف بتاريخ مستقبلي (${input.effective_date})`,
        );
      }
      const rate = normalizeRate(Number(input.rate));
      if (!Number.isFinite(rate) || rate <= 0) {
        throw new ValidationError("سعر الصرف يجب أن يكون رقماً موجباً");
      }

      // سياسة العزل (المرحلة 10): في وضع ISOLATED يلزم سياق شركة لإضافة سعر خاص بها
      // حتى لا يُنشأ سعر «مشترك» يخلط الشركات.
      const company = resolveCompanyContext(session);
      if ((await isFxRateIsolated(tx)) && !company.companyId) {
        throw new BusinessRuleError(
          "سياسة الشركة تعزل أسعار الصرف (ISOLATED)؛ إضافة السعر تتطلب سياق شركة (company_id)",
        );
      }

      const from = await this.currencyRepo.findCurrency(tx, input.from_currency);
      const to = await this.currencyRepo.findCurrency(tx, input.to_currency);
      if (!from || !to) {
        throw new NotFoundError("currency", !from ? input.from_currency : input.to_currency);
      }
      if (!from.is_active || !to.is_active) {
        throw new BusinessRuleError("لا يمكن إضافة سعر صرف لعملة غير نشطة");
      }

      try {
        const inserted = await this.currencyRepo.insertRate(tx, {
          from: input.from_currency,
          to: input.to_currency,
          rate,
          effectiveDate: input.effective_date,
          source: input.source ?? "MANUAL",
          createdBy: session.userId,
          // استعداد لتعدد الشركات: سعر خاص بالشركة إن وُجد companyId في الجلسة، وإلا مشترك (NULL).
          companyId: company.companyId,
        });
        await this.currencyRepo.insertAudit(
          tx,
          "currency.rate_created",
          "exchange_rate",
          inserted.id,
          session.userId,
          {
            from: input.from_currency,
            to: input.to_currency,
            rate,
            effective_date: input.effective_date,
          },
        );
        return inserted;
      } catch (err) {
        const code = (err as { code?: string }).code;
        if (code === "23505") {
          throw new ConflictError(
            `يوجد سعر صرف بالفعل للزوج ${input.from_currency}→${input.to_currency} بتاريخ ${input.effective_date}`,
          );
        }
        throw err;
      }
    });
  }

  /**
   * يحل سعر الصرف الفعّال: 1 وحدة من from = rate وحدة من to بتاريخ date.
   * - الزوج المباشر (from→to).
   * - المعكوس (to→from) ثم 1/rate.
   * - عبر العملة الأساسية (cross) إن لم يوجد أي منهما.
   * يرمي BusinessRuleError إن لم يوجد أي مسار.
   */
  async resolveRateInner(
    tx: PoolClient,
    from: string,
    to: string,
    date: string,
    companyId?: string | null,
  ): Promise<ResolvedRate> {
    if (from === to) return { rate: 1, via: "DIRECT" };

    // سياسة العزل (المرحلة 10): لا تُقرأ إلا عند وجود سياق شركة حتى لا تُضيف
    // استعلاماً إضافياً في المسار الأحادي الحالي (companyId = null).
    let isolatedPromise: Promise<boolean> | null = null;
    const isolated = () => (isolatedPromise ??= isFxRateIsolated(tx));

    const direct = await this.currencyRepo.findDirectRate(
      tx,
      from,
      to,
      date,
      companyId,
      companyId ? await isolated() : false,
    );
    if (direct != null && direct > 0) {
      return { rate: normalizeRate(direct), via: "DIRECT" };
    }

    const inverse = await this.currencyRepo.findDirectRate(
      tx,
      to,
      from,
      date,
      companyId,
      companyId ? await isolated() : false,
    );
    if (inverse != null && inverse > 0) {
      return { rate: normalizeRate(1 / inverse), via: "INVERSE" };
    }

    // cross عبر العملة الأساسية — يحترم سياسة العزل (ISOLATED) بصرامة عند وجود سياق شركة.
    const crossIsolated = companyId ? await isolated() : false;
    const base = await this.currencyRepo.getBaseCurrency(tx);
    if (base !== from && base !== to) {
      const fromToBase =
        (await this.currencyRepo.findDirectRate(tx, from, base, date, companyId, crossIsolated)) ??
        (await this.inverseRate(tx, base, from, date, companyId, crossIsolated));
      const toToBase =
        (await this.currencyRepo.findDirectRate(tx, to, base, date, companyId, crossIsolated)) ??
        (await this.inverseRate(tx, base, to, date, companyId, crossIsolated));
      if (fromToBase && toToBase) {
        const cross = crossRate(fromToBase, toToBase);
        if (Number.isFinite(cross) && cross > 0) {
          return { rate: normalizeRate(cross), via: "CROSS" };
        }
      }
    }

    throw new BusinessRuleError(
      `لا يوجد سعر صرف فعّال من ${from} إلى ${to} بتاريخ ${date}. أضف سعراً من شاشة أسعار الصرف.`,
    );
  }

  private async inverseRate(
    tx: PoolClient,
    base: string,
    currency: string,
    date: string,
    companyId?: string | null,
    isolated = false,
  ): Promise<number | null> {
    const inv = await this.currencyRepo.findDirectRate(
      tx,
      base,
      currency,
      date,
      companyId,
      isolated,
    );
    return inv != null && inv > 0 ? 1 / inv : null;
  }

  /**
   * سعر فعّال داخل معاملة مع سياق الجلسة (يربط `resolveRateInner` بـ `company_id`
   * من الجلسة + سياسة العزل) — يُستخدم من المبيعات والمشتريات والخزينة.
   * البديل الثابت `resolveRateInner(tx, from, to, date, companyId)` يبقى متاحاً للاختبارات.
   */
  async resolveSessionRateInner(
    tx: PoolClient,
    session: ServerSession,
    from: string,
    to: string,
    date: string,
  ): Promise<ResolvedRate> {
    return this.resolveRateInner(tx, from, to, date, resolveCompanyContext(session).companyId);
  }

  async getEffectiveRate(
    session: ServerSession,
    query: EffectiveRateQueryDto,
  ): Promise<{ from: string; to: string; date: string; rate: number; via: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      const date = query.date ?? businessTodayKey();
      const resolved = await this.resolveRateInner(
        tx,
        query.from,
        query.to,
        date,
        resolveCompanyContext(session).companyId,
      );
      return { from: query.from, to: query.to, date, rate: resolved.rate, via: resolved.via };
    });
  }
}
