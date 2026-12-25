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
  created_by?: string | null;
  created_by_name?: string | null;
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

  async listCurrencies(
    tx: PoolClient,
    baseCurrency: string,
    companyId?: string | null,
    isolated = false,
  ): Promise<CurrencyRow[]> {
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
               AND er.effective_date <= CURRENT_DATE
               AND ($2::uuid IS NULL OR er.company_id = $2::uuid OR ($3::boolean = false AND er.company_id IS NULL))
             ORDER BY CASE WHEN $2::uuid IS NOT NULL AND er.company_id = $2::uuid THEN 0 ELSE 1 END,
                      er.effective_date DESC, er.created_at DESC
            LIMIT 1
         ) lr ON true
        ORDER BY c.sort_order ASC, c.code ASC`,
      [baseCurrency, companyId ?? null, isolated],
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

  async createCurrency(
    tx: PoolClient,
    input: {
      code: string;
      name_ar: string;
      name_en: string;
      symbol: string;
      decimal_places: number;
    },
  ): Promise<CurrencyRow> {
    const { rows } = await tx.query<CurrencyRow>(
      `INSERT INTO public.currencies (code, name_ar, name_en, symbol, decimal_places, is_active, is_system)
       VALUES ($1::char(3), $2, $3, $4, $5, true, false)
       RETURNING code::text AS code, name_ar, name_en, symbol, decimal_places,
                 is_active, is_system, sort_order`,
      [input.code, input.name_ar, input.name_en, input.symbol, input.decimal_places],
    );
    return rows[0];
  }

  /**
   * يعتمد العملة الأساسية ويزامن رمز العرض المستخدم في الطباعة والشاشات
   * (`company_settings.currency_symbol`) مع رمز العملة في الكتالوج، حتى لا تبقى
   * المبالغ تُعرض برمز العملة السابقة.
   */
  async setBaseCurrency(tx: PoolClient, code: string): Promise<void> {
    await tx.query(
      `UPDATE public.company_settings cs
          SET currency = $1,
              currency_symbol = COALESCE(
                (SELECT nullif(trim(c.symbol), '') FROM public.currencies c WHERE c.code = $1),
                cs.currency_symbol
              )
        WHERE cs.id = 1`,
      [code],
    );
  }

  /** عند تعديل رمز العملة الأساسية في الكتالوج يتحدث رمز العرض في إعدادات المنشأة. */
  async syncBaseCurrencySymbol(tx: PoolClient, code: string, symbol: string): Promise<void> {
    await tx.query(
      `UPDATE public.company_settings SET currency_symbol = $2 WHERE id = 1 AND currency = $1`,
      [code, symbol],
    );
  }

  async listRates(
    tx: PoolClient,
    filter: {
      from?: string;
      to?: string;
      limit?: number;
      /** عزل الشركة (المرحلة 10): إن مُرّر معرّف شركة تُعرض أسعارها + المشتركة (أو الخاصة فقط عند العزل). */
      companyId?: string | null;
      isolated?: boolean;
    } = {},
  ): Promise<ExchangeRateRow[]> {
    const limit = Math.min(Math.max(filter.limit ?? 200, 1), 1000);
    const { rows } = await tx.query<ExchangeRateRow>(
      `SELECT er.id::text AS id, er.from_currency::text AS from_currency,
              to_currency::text AS to_currency, rate::float8 AS rate,
              effective_date::text AS effective_date, source, er.created_at::text AS created_at,
              er.created_by::text AS created_by, p.full_name AS created_by_name
         FROM public.exchange_rates er
         LEFT JOIN public.profiles p ON p.id = er.created_by
        WHERE ($1::char(3) IS NULL OR er.from_currency = $1::char(3))
          AND ($2::char(3) IS NULL OR er.to_currency = $2::char(3))
          AND ($4::uuid IS NULL OR er.company_id = $4::uuid OR ($5::boolean = false AND er.company_id IS NULL))
        ORDER BY er.effective_date DESC, er.created_at DESC
        LIMIT $3`,
      [
        filter.from ?? null,
        filter.to ?? null,
        limit,
        filter.companyId ?? null,
        filter.isolated ?? false,
      ],
    );
    return rows;
  }

  /**
   * أحدث سعر مباشر للزوج بتاريخ <= date. يُرجع null إن لم يوجد.
   *
   * تعدد الشركات (المرحلة 10):
   *   - إن مُرّر companyId فتُفضّل الأسعار الخاصة بالشركة (company_id = معرف الشركة)
   *     ثم تُستعمل الأسعار المشتركة (company_id IS NULL) كاحتياط.
   *   - `isolated = true` (سياسة ISOLATED): تُستخدم أسعار الشركة فقط (لا مشتركة).
   *   - بلا companyId (الوضع الأحادي الحالي) تُستخدم كل الأسعار متساوًة كما قبل.
   */
  async findDirectRate(
    tx: PoolClient,
    from: string,
    to: string,
    date: string,
    companyId?: string | null,
    isolated = false,
  ): Promise<number | null> {
    const { rows } = await tx.query<{ rate: string }>(
      `SELECT rate::text AS rate
         FROM public.exchange_rates
        WHERE from_currency = $1::char(3)
          AND to_currency = $2::char(3)
          AND effective_date <= $3::date
          AND ($4::uuid IS NULL OR company_id = $4::uuid OR ($5::boolean = false AND company_id IS NULL))
        ORDER BY
          CASE WHEN $4::uuid IS NOT NULL AND company_id = $4::uuid THEN 0 ELSE 1 END,
          effective_date DESC,
          created_at DESC
        LIMIT 1`,
      [from, to, date, companyId ?? null, isolated],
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
      /** معرف الشركة (اختياري) — NULL يعني سعراً مشتركاً بين الشركات. */
      companyId?: string | null;
    },
  ): Promise<ExchangeRateRow> {
    const { rows } = await tx.query<ExchangeRateRow>(
      `INSERT INTO public.exchange_rates
         (from_currency, to_currency, rate, effective_date, source, created_by, company_id)
       VALUES ($1::char(3), $2::char(3), $3::numeric, $4::date, $5, $6::uuid, $7::uuid)
       RETURNING id::text AS id, from_currency::text AS from_currency,
                 to_currency::text AS to_currency, rate::float8 AS rate,
                 effective_date::text AS effective_date, source, created_at::text AS created_at`,
      [
        args.from,
        args.to,
        args.rate,
        args.effectiveDate,
        args.source,
        args.createdBy,
        args.companyId ?? null,
      ],
    );
    return rows[0];
  }

  async insertAudit(
    tx: PoolClient,
    action: string,
    entityType: string,
    entityId: string | null,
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
