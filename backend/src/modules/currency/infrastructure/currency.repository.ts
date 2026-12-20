import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";

export interface CurrencyRow {
  code: string;
  name_ar: string;
  name_en: string;
  symbol: string;
  decimal_places: number;
  is_active: boolean;
  is_system: boolean;
  sort_order: number;
  /** آخر سعر صرف مقابل العملة الأساسية (للعرض في الشاشة) — قد يكون null. */
  last_rate?: number | null;
  last_rate_date?: string | null;
}

export interface ExchangeRateRow {
  id: string;
  from_currency: string;
  to_currency: string;
  rate: number;
  effective_date: string;
  source: string | null;
  created_at: string;
}

@Injectable()
export class CurrencyRepository {
  /**
   * العملة الأساسية للمنشأة من company_settings.currency (نص قديم قد لا يكون ISO).
   * إن لم تكن 3 أحرف لاتينية ناعيد 'YER' كما يفعل التطبيق (useCompanyCurrency).
   */
  async getBaseCurrency(tx: PoolClient): Promise<string> {
    const { rows } = await tx.query<{ currency: string | null }>(
      "SELECT currency FROM public.company_settings WHERE id = 1",
    );
    const raw = (rows[0]?.currency ?? "").trim().toUpperCase();
    return /^[A-Z]{3}$/.test(raw) ? raw : "YER";
  }

  async listCurrencies(tx: PoolClient, baseCurrency: string): Promise<CurrencyRow[]> {
    const { rows } = await tx.query<CurrencyRow>(
      `SELECT c.code::text AS code, c.name_ar, c.name_en, c.symbol,
              c.decimal_places, c.is_active, c.is_system, c.sort_order,
              lr.rate AS last_rate, lr.effective_date::text AS last_rate_date
         FROM public.currencies c
         LEFT JOIN LATERAL (
           SELECT er.rate, er.effective_date
             FROM public.exchange_rates er
            WHERE er.from_currency = c.code
              AND er.to_currency = $1
            ORDER BY er.effective_date DESC, er.created_at DESC
            LIMIT 1
         ) lr ON true
        ORDER BY c.sort_order ASC, c.code ASC`,
      [baseCurrency],
    );
    return rows;
  }

  async findCurrency(tx: PoolClient, code: string): Promise<CurrencyRow | null> {
    const { rows } = await tx.query<CurrencyRow>(
      `SELECT code::text AS code, name_ar, name_en, symbol, decimal_places,
              is_active, is_system, sort_order
         FROM public.currencies WHERE code = $1`,
      [code],
    );
    return rows[0] ?? null;
  }

  async updateCurrency(
    tx: PoolClient,
    code: string,
    patch: {
      name_ar?: string;
      name_en?: string;
      symbol?: string;
      decimal_places?: number;
      is_active?: boolean;
    },
  ): Promise<CurrencyRow | null> {
    const { rows } = await tx.query<CurrencyRow>(
      `UPDATE public.currencies
          SET name_ar = coalesce($2, name_ar),
              name_en = coalesce($3, name_en),
              symbol = coalesce($4, symbol),
              decimal_places = coalesce($5, decimal_places),
              is_active = coalesce($6, is_active),
              updated_at = now()
        WHERE code = $1
       RETURNING code::text AS code, name_ar, name_en, symbol, decimal_places,
                 is_active, is_system, sort_order`,
      [
        code,
        patch.name_ar ?? null,
        patch.name_en ?? null,
        patch.symbol ?? null,
        patch.decimal_places ?? null,
        patch.is_active ?? null,
      ],
    );
    return rows[0] ?? null;
  }

  async listRates(
    tx: PoolClient,
    filter: { from?: string; to?: string; limit?: number } = {},
  ): Promise<ExchangeRateRow[]> {
    const limit = Math.min(Math.max(filter.limit ?? 200, 1), 1000);
    const { rows } = await tx.query<ExchangeRateRow>(
      `SELECT id::text AS id, from_currency::text AS from_currency,
              to_currency::text AS to_currency, rate::float8 AS rate,
              effective_date::text AS effective_date, source, created_at::text AS created_at
         FROM public.exchange_rates
        WHERE ($1::char(3) IS NULL OR from_currency = $1::char(3))
          AND ($2::char(3) IS NULL OR to_currency = $2::char(3))
        ORDER BY effective_date DESC, created_at DESC
        LIMIT $3`,
      [filter.from ?? null, filter.to ?? null, limit],
    );
    return rows;
  }

  /** أحدث سعر مباشر للزوج بتاريخ <= date. يُرجع null إن لم يوجد. */
  async findDirectRate(
    tx: PoolClient,
    from: string,
    to: string,
    date: string,
  ): Promise<number | null> {
    const { rows } = await tx.query<{ rate: string }>(
      `SELECT rate::text AS rate
         FROM public.exchange_rates
        WHERE from_currency = $1::char(3)
          AND to_currency = $2::char(3)
          AND effective_date <= $3::date
        ORDER BY effective_date DESC, created_at DESC
        LIMIT 1`,
      [from, to, date],
    );
    return rows[0] ? Number(rows[0].rate) : null;
  }

  /**
   * يضيف سعر صرف جديداً (Append-only). عند تكرار نفس (الزوج، التاريخ) يرمي
   * خطأ تفرد MySQL/Postgres — نُعيده كـ ConflictError في الخدمة.
   */
  async insertRate(
    tx: PoolClient,
    args: {
      from: string;
      to: string;
      rate: number;
      effectiveDate: string;
      source: string | null;
      createdBy: string;
    },
  ): Promise<ExchangeRateRow> {
    const { rows } = await tx.query<ExchangeRateRow>(
      `INSERT INTO public.exchange_rates
         (from_currency, to_currency, rate, effective_date, source, created_by)
       VALUES ($1::char(3), $2::char(3), $3::numeric, $4::date, $5, $6::uuid)
       RETURNING id::text AS id, from_currency::text AS from_currency,
                 to_currency::text AS to_currency, rate::float8 AS rate,
                 effective_date::text AS effective_date, source, created_at::text AS created_at`,
      [args.from, args.to, args.rate, args.effectiveDate, args.source, args.createdBy],
    );
    return rows[0];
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
       VALUES ($1, $2, $3::text, $4::uuid, $5::jsonb)`,
      [action, entityType, entityId, actorId, JSON.stringify(payload)],
    );
  }
}
