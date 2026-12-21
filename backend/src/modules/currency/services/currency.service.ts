import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { TransactionRunner } from "../../../core/database/transaction-runner";
import { businessTodayKey } from "../../../core/database/business-time";
import { ServerSession } from "../../../core/auth/session-context";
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
      const currencies = await this.currencyRepo.listCurrencies(tx, base);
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
      await this.currencyRepo.insertAudit(
        tx,
        "currency.updated",
        "currency",
        input.code,
        session.userId,
        { ...input },
      );
      return updated!;
    });
  }

  /* ───── أسعار الصرف ───── */

  async listRates(
    session: ServerSession,
    filter: { from?: string; to?: string; limit?: number },
  ): Promise<ExchangeRateRow[]> {
    return this.txRunner.withTransaction(async (tx) => {
      return this.currencyRepo.listRates(tx, filter);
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
      const rate = normalizeRate(Number(input.rate));
      if (!Number.isFinite(rate) || rate <= 0) {
        throw new ValidationError("سعر الصرف يجب أن يكون رقماً موجباً");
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
  ): Promise<ResolvedRate> {
    if (from === to) return { rate: 1, via: "DIRECT" };

    const direct = await this.currencyRepo.findDirectRate(tx, from, to, date);
    if (direct != null && direct > 0) {
      return { rate: normalizeRate(direct), via: "DIRECT" };
    }

    const inverse = await this.currencyRepo.findDirectRate(tx, to, from, date);
    if (inverse != null && inverse > 0) {
      return { rate: normalizeRate(1 / inverse), via: "INVERSE" };
    }

    // cross عبر العملة الأساسية
    const base = await this.currencyRepo.getBaseCurrency(tx);
    if (base !== from && base !== to) {
      const fromToBase =
        (await this.currencyRepo.findDirectRate(tx, from, base, date)) ??
        (await this.inverseRate(tx, base, from, date));
      const toToBase =
        (await this.currencyRepo.findDirectRate(tx, to, base, date)) ??
        (await this.inverseRate(tx, base, to, date));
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
  ): Promise<number | null> {
    const inv = await this.currencyRepo.findDirectRate(tx, base, currency, date);
    return inv != null && inv > 0 ? 1 / inv : null;
  }

  async getEffectiveRate(
    session: ServerSession,
    query: EffectiveRateQueryDto,
  ): Promise<{ from: string; to: string; date: string; rate: number; via: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      const date = query.date ?? businessTodayKey();
      const resolved = await this.resolveRateInner(tx, query.from, query.to, date);
      return { from: query.from, to: query.to, date, rate: resolved.rate, via: resolved.via };
    });
  }
}
