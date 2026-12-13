import { Injectable } from "@nestjs/common";
import { TransactionRunner } from "../../../core/database/transaction-runner";
import { PgService } from "../../../core/database/pg.service";
import { CacheService } from "../../../core/cache/cache.service";
import { ServerSession } from "../../../core/auth/session-context";
import {
  AuthorizationError,
  BusinessRuleError,
  NotFoundError,
} from "../../../core/errors/domain-error";
import { IdentityRepository } from "../../identity/infrastructure/identity.repository";
import {
  SetDocumentNumberingDto,
  documentNumberingRowSchema,
} from "../dto/set-document-numbering.dto";
import { z } from "zod";

export type DocumentNumberingRow = z.infer<typeof documentNumberingRowSchema>;

const MAX_SQL_BY_TYPE: Record<string, string> = {
  sales_invoice:
    "SELECT COALESCE(MAX(NULLIF(regexp_replace(invoice_number, '\\D', '', 'g'), '')::bigint), 0) AS m FROM public.sales_invoices",
  purchase_invoice:
    "SELECT COALESCE(MAX(NULLIF(regexp_replace(invoice_number, '\\D', '', 'g'), '')::bigint), 0) AS m FROM public.purchase_invoices",
  sales_return:
    "SELECT COALESCE(MAX(NULLIF(regexp_replace(return_number, '\\D', '', 'g'), '')::bigint), 0) AS m FROM public.sales_returns",
  purchase_return:
    "SELECT COALESCE(MAX(NULLIF(regexp_replace(return_number, '\\D', '', 'g'), '')::bigint), 0) AS m FROM public.purchase_returns",
  stock_transfer:
    "SELECT COALESCE(MAX(NULLIF(regexp_replace(transfer_number, '\\D', '', 'g'), '')::bigint), 0) AS m FROM public.stock_transfers",
  treasury_receipt_voucher:
    "SELECT COALESCE(MAX(NULLIF(regexp_replace(voucher_number, '\\D', '', 'g'), '')::bigint), 0) AS m FROM public.treasury_vouchers WHERE voucher_type = 'RECEIPT'",
  treasury_payment_voucher:
    "SELECT COALESCE(MAX(NULLIF(regexp_replace(voucher_number, '\\D', '', 'g'), '')::bigint), 0) AS m FROM public.treasury_vouchers WHERE voucher_type = 'PAYMENT'",
  opening_balance:
    "SELECT COALESCE(MAX(NULLIF(regexp_replace(document_number, '\\D', '', 'g'), '')::bigint), 0) AS m FROM public.opening_balance_documents",
};

@Injectable()
export class CatalogService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly pgService: PgService,
    private readonly identityRepo: IdentityRepository,
    private readonly cacheService: CacheService,
  ) {}

  async getProducts() {
    return this.cacheService.getOrSet(
      "catalog:products",
      async () => {
        const pool = this.pgService.getPool();
        const { rows } = await pool.query(
          `SELECT id, name, name_ar, sku, barcode, cost_price, sale_price,
                  tax_rate, is_active, item_nature, base_uom_id
             FROM public.products
            WHERE is_active = true
            ORDER BY name ASC`,
        );
        return rows;
      },
      3 * 60 * 1000,
    );
  }

  async getCustomers() {
    return this.cacheService.getOrSet(
      "catalog:customers",
      async () => {
        const pool = this.pgService.getPool();
        const { rows } = await pool.query(
          `SELECT id, name, phone, email, credit_limit, balance, is_active, loyalty_points
           FROM public.customers
          WHERE is_active = true
          ORDER BY name ASC`,
        );
        return rows;
      },
      2 * 60 * 1000,
    );
  }

  async getSuppliers() {
    return this.cacheService.getOrSet(
      "catalog:suppliers",
      async () => {
        const pool = this.pgService.getPool();
        const { rows } = await pool.query(
          `SELECT id, name, phone, email, address, balance as current_balance, is_active
             FROM public.suppliers
            WHERE is_active = true
            ORDER BY name ASC`,
        );
        return rows;
      },
      2 * 60 * 1000,
    );
  }

  async getWarehouses() {
    return this.cacheService.getOrSet(
      "catalog:warehouses",
      async () => {
        const pool = this.pgService.getPool();
        const { rows } = await pool.query(
          `SELECT id, name, name_ar, code, is_default, is_active
           FROM public.warehouses
          WHERE is_active = true
          ORDER BY is_default DESC, name ASC`,
        );
        return rows;
      },
      5 * 60 * 1000,
    );
  }

  async setDocumentNumbering(
    session: ServerSession,
    input: SetDocumentNumberingDto,
  ): Promise<DocumentNumberingRow> {
    return this.txRunner.withTransaction(async (tx) => {
      const isOwner = await this.identityRepo.hasRole(tx, session.userId, "owner");
      const isManager = await this.identityRepo.hasRole(tx, session.userId, "manager");
      if (!isOwner && !isManager) throw new AuthorizationError("Forbidden");

      const { rows: seqRows } = await tx.query<{ sequence_name: string | null }>(
        "SELECT public.fn_document_numbering_sequence_name($1) AS sequence_name",
        [input.documentType],
      );
      const seqName = seqRows[0]?.sequence_name;
      if (!seqName) {
        throw new BusinessRuleError(`Unknown document type: ${input.documentType}`);
      }

      const { rows: cfgRows } = await tx.query<DocumentNumberingRow>(
        "SELECT * FROM public.document_numbering WHERE document_type = $1 AND scope = 'global' FOR UPDATE",
        [input.documentType],
      );
      const row = cfgRows[0];
      if (!row) {
        throw new NotFoundError("numbering configuration", input.documentType);
      }

      if (input.nextValue !== undefined && input.nextValue !== null) {
        if (input.nextValue < 0) {
          throw new BusinessRuleError("Starting number cannot be negative");
        }
        const maxSql = MAX_SQL_BY_TYPE[input.documentType];
        if (maxSql) {
          const { rows: maxRows } = await tx.query<{ m: string }>(maxSql);
          const max = Number(maxRows[0]?.m ?? 0);
          if (input.nextValue <= max) {
            throw new BusinessRuleError(
              `Starting number ${input.nextValue} is not greater than an existing number (${max}). Choose a value above ${max}.`,
            );
          }
        }
        await tx.query(
          `SELECT setval('${seqName.replace(/'/g, "''")}', ${Math.trunc(input.nextValue)}, false)`,
        );
      }

      const { rows: updated } = await tx.query<DocumentNumberingRow>(
        `UPDATE public.document_numbering SET
            prefix        = COALESCE($2, prefix),
            format_tokens = COALESCE($3, format_tokens),
            padding       = COALESCE($4, padding),
            date_part     = COALESCE($5, date_part),
            separator     = COALESCE($6, separator),
            reset_policy  = COALESCE($7, reset_policy),
            current_value = CASE WHEN $8::bigint IS NOT NULL THEN $8::bigint - 1 ELSE current_value END,
            updated_at    = now()
          WHERE id = $1
         RETURNING *`,
        [
          row.id,
          input.prefix ?? null,
          input.formatTokens ?? null,
          input.padding ?? null,
          input.datePart ?? null,
          input.separator ?? null,
          input.resetPolicy ?? null,
          input.nextValue ?? null,
        ],
      );

      // سجل تدقيق مستقل عن سجل النسخ الاحتياطي؛ backup_logs مخصص لملفات النسخ
      // ويفرض storage_type وfile_name وأنواع عمليات محددة.
      try {
        await tx.query(
          `INSERT INTO public.audit_logs
             (actor_id, action, entity_type, payload)
           VALUES ($1::uuid, 'document_numbering.updated', 'document_numbering', $2::jsonb)`,
          [
            session.userId,
            JSON.stringify({
              message: `Document numbering updated: ${input.documentType}`,
              document_type: input.documentType,
              next_value: input.nextValue ?? null,
              prefix: updated[0].prefix,
              format_tokens: updated[0].format_tokens,
              padding: updated[0].padding,
              date_part: updated[0].date_part,
              actor: session.userId,
            }),
          ],
        );
      } catch (err) {
        const code = (err as { code?: string }).code;
        if (code !== "42P01" && code !== "42703") {
          throw err;
        }
      }

      return updated[0];
    });
  }

  async setMillingMode(
    session: ServerSession,
    mode: "none" | "simplified",
  ): Promise<"none" | "simplified"> {
    return this.txRunner.withTransaction(async (tx) => {
      const isSuperadmin = await this.identityRepo.isPlatformSuperadmin(tx, session.userId);
      if (!isSuperadmin) {
        throw new AuthorizationError(
          "تغيير نمط نشاط المنشأة وإدارة المطحنة متاح حصرياً لمدير النظام (Super Admin)",
        );
      }

      const { rows } = await tx.query<{ id: number }>(
        `UPDATE public.company_settings
            SET catalog_modules = jsonb_set(
              COALESCE(catalog_modules, '{}'::jsonb),
              '{millingMode}',
              to_jsonb($1::text),
              true
            )
          WHERE id = 1
          RETURNING id`,
        [mode],
      );

      if (rows.length === 0) {
        await tx.query(
          `INSERT INTO public.company_settings (id, catalog_modules)
           VALUES (1, jsonb_build_object('millingMode', $1::text))
           ON CONFLICT (id) DO UPDATE
             SET catalog_modules = jsonb_set(
               COALESCE(public.company_settings.catalog_modules, '{}'::jsonb),
               '{millingMode}',
               to_jsonb($1::text),
               true
             )`,
          [mode],
        );
      }

      // سجل تدقيق مستقل عن سجل النسخ الاحتياطي. لا يجوز استخدام backup_logs
      // لتسجيل تغييرات الإعدادات لأنه يفرض storage_type وfile_name ويقبل
      // أنواع عمليات النسخ فقط.
      try {
        await tx.query(
          `INSERT INTO public.audit_logs
             (actor_id, action, entity_type, payload)
           VALUES ($1::uuid, 'company.milling_mode.updated', 'company_settings', $2::jsonb)`,
          [
            session.userId,
            JSON.stringify({
              message: `Facility milling mode updated to: ${mode}`,
              milling_mode: mode,
              actor: session.userId,
            }),
          ],
        );
      } catch (err) {
        const code = (err as { code?: string }).code;
        if (code !== "42P01" && code !== "42703") {
          throw err;
        }
      }

      return mode;
    });
  }
}
