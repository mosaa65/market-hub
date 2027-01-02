/**
 * Y10 + Y11 — إدارة الأوعية المالية وأرصدتها من دفتر الأستاذ (خطة 2026-12-24 — يونس).
 *
 * Y10: كل كتابة على cashboxes / company_bank_accounts تمر من الخادم (ADR-002):
 *   - حساب أستاذ مستقل لكل وعاء جديد (fn_ensure_vessel_ledger_account — M6) بدل 1101 المشترك.
 *   - عملة البنك/المحفظة إلزامية، ولا تتغير هي ولا account_id بعد أول حركة.
 *   - تبديل الافتراضي ذري في معاملة واحدة (لا لحظة بلا افتراضي ولا افتراضيان).
 *   - لا حذف: تعطيل فقط، ويُرفض تعطيل وعاء رصيده غير صفري.
 *
 * Y11 (قرار D3): الرصيد الرسمي لكل (وعاء، عملة) من journal_lines:
 *   الرصيد الأصلي، القيمة الدفترية بالأساسي، والقيمة بسعر اليوم وفرقها غير المحقق.
 */
import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { TransactionRunner } from "../../../core/database/transaction-runner";
import { ServerSession, resolveCompanyContext } from "../../../core/auth/session-context";
import {
  AuthorizationError,
  BusinessRuleError,
  NotFoundError,
} from "../../../core/errors/domain-error";
import { businessTodayKey } from "../../../core/database/business-time";
import { CacheService } from "../../../core/cache/cache.service";
import { IdentityRepository } from "../../identity/infrastructure/identity.repository";
import { CurrencyService } from "../../currency/services/currency.service";
import { readBaseCurrency, roundMoney } from "../../../common/money";
import type {
  CreateBankAccountDto,
  CreateCashboxDto,
  SetVesselActiveDto,
  UpdateBankAccountDto,
  UpdateCashboxDto,
  VesselBalancesDto,
  VesselRefDto,
} from "../dto/treasury-vessels.dto";

export type VesselType = "cashbox" | "bank_account";

export interface VesselCurrencyBalance {
  vesselType: VesselType;
  vesselId: string;
  vesselName: string;
  kind: string;
  branchId: string | null;
  isActive: boolean;
  isDefault: boolean;
  accountCode: string;
  accountName: string | null;
  /** الحساب مشترك مع وعاء آخر ⇒ الرصيد رصيد الحساب لا الوعاء وحده. */
  sharedAccount: boolean;
  currencyCode: string;
  /** الرصيد بعملته الأصلية. */
  originalBalance: number;
  /** القيمة الدفترية بالأساسي (بالأسعار التاريخية). */
  bookValueBase: number;
  /** سعر اليوم مقابل الأساسي (null إن لم يتوفر سعر). */
  currentRate: number | null;
  /** القيمة بسعر اليوم بالأساسي. */
  currentValueBase: number | null;
  /** فرق غير محقق = القيمة بسعر اليوم − الدفترية. */
  unrealizedFx: number | null;
}

const WRITE_ROLES = ["owner", "manager", "accountant"];
const READ_ROLES = ["owner", "manager", "accountant", "cashier"];

/** جداول الحركات التي تمنع تغيير الحساب/العملة (مطابقة لـ tg_vessels_immutable_currency_account). */
const CASHBOX_MOVES = [
  "customer_payments",
  "supplier_payments",
  "customer_payment_splits",
  "payment_splits",
  "treasury_vouchers",
  "expense_payments",
  "sales_invoices",
  "purchase_invoices",
  "sales_returns",
  "purchase_returns",
  "hr_payroll_payments",
  "owner_drawings",
  "landed_cost_items",
  "cashier_sessions",
];
const BANK_MOVES = [
  "customer_payments",
  "supplier_payments",
  "customer_payment_splits",
  "payment_splits",
  "expense_payments",
  "sales_invoices",
  "purchase_invoices",
  "landed_cost_items",
  "owner_drawings",
];

@Injectable()
export class TreasuryVesselsService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly identityRepo: IdentityRepository,
    private readonly cacheService: CacheService,
    private readonly currencyService?: CurrencyService,
  ) {}

  private async assertRole(tx: PoolClient, session: ServerSession, roles: string[]): Promise<void> {
    for (const r of roles) {
      if (await this.identityRepo.hasRole(tx, session.userId, r)) return;
    }
    throw new AuthorizationError(
      roles === WRITE_ROLES
        ? "إدارة الصناديق والحسابات البنكية متاحة للمالك والمدير والمحاسب فقط"
        : "غير مصرح لك بعرض أرصدة الخزينة",
    );
  }

  private invalidate(): void {
    this.cacheService.delete("treasury:cashboxes");
    this.cacheService.delete("treasury:bank_accounts");
  }

  private clean(v: string | null | undefined): string | null {
    const t = (v ?? "").trim();
    return t ? t : null;
  }

  /** عدد الحركات المسجلة على وعاء (نفس قائمة trigger الحماية). */
  async countMovements(tx: PoolClient, type: VesselType, id: string): Promise<number> {
    const col = type === "cashbox" ? "cashbox_id" : "bank_account_id";
    const tables = type === "cashbox" ? CASHBOX_MOVES : BANK_MOVES;
    const parts = tables.map((t) => `SELECT 1 FROM public.${t} WHERE ${col} = $1::uuid`);
    const transfer =
      type === "cashbox"
        ? "SELECT 1 FROM public.treasury_transfers WHERE from_cashbox_id = $1::uuid OR to_cashbox_id = $1::uuid"
        : "SELECT 1 FROM public.treasury_transfers WHERE from_bank_account_id = $1::uuid OR to_bank_account_id = $1::uuid";
    const { rows } = await tx.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM (${[...parts, transfer].join(" UNION ALL ")}) m`,
      [id],
    );
    return Number(rows[0]?.n ?? 0);
  }

  /** يتحقق أن الحساب أصل نشط قابل للترحيل ويرجع كوده. */
  private async assertVesselAccount(tx: PoolClient, accountId: string): Promise<string> {
    const { rows } = await tx.query<{
      code: string;
      account_type: string;
      is_postable: boolean;
      is_active: boolean;
    }>(
      `SELECT code, account_type::text AS account_type, is_postable, is_active
         FROM public.accounts WHERE id = $1::uuid`,
      [accountId],
    );
    const a = rows[0];
    if (!a) throw new NotFoundError("account", accountId);
    if (a.account_type !== "ASSET" || !a.is_postable || !a.is_active) {
      throw new BusinessRuleError(`الحساب ${a.code} يجب أن يكون حساب أصل نشطاً وقابلاً للترحيل`);
    }
    return a.code;
  }

  /** حساب فرعي مستقل تحت الأب (M6) ويرجع معرفه. */
  private async ensureDedicatedAccount(
    tx: PoolClient,
    name: string,
    parentCode: string,
  ): Promise<string> {
    const { rows } = await tx.query<{ code: string }>(
      "SELECT public.fn_ensure_vessel_ledger_account($1, $2) AS code",
      [name, parentCode],
    );
    const code = rows[0]?.code;
    const { rows: acc } = await tx.query<{ id: string }>(
      "SELECT id::text AS id FROM public.accounts WHERE code = $1",
      [code],
    );
    if (!acc[0]) throw new BusinessRuleError("تعذّر إنشاء حساب الأستاذ المستقل للوعاء");
    return acc[0].id;
  }

  private async assertActiveCurrency(tx: PoolClient, code: string): Promise<void> {
    const { rows } = await tx.query<{ ok: boolean }>(
      "SELECT is_active AS ok FROM public.currencies WHERE code = $1",
      [code],
    );
    if (!rows[0]) throw new BusinessRuleError(`العملة ${code} غير معرّفة في كتالوج العملات`);
    if (rows[0].ok === false) throw new BusinessRuleError(`العملة ${code} غير نشطة`);
  }

  /** يحوّل خطأ trigger الحماية إلى رسالة عمل واضحة. */
  private mapDbError(e: any): never {
    if (e?.code === "23514" || e?.code === "23505") {
      throw new BusinessRuleError(String(e.message ?? e));
    }
    throw e;
  }

  /* ───────────── القراءة ───────────── */

  async listCashboxes(
    session: ServerSession,
    includeInactive = false,
    branchId: string | null = null,
  ) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertRole(tx, session, READ_ROLES);
      const { rows } = await tx.query(
        `SELECT c.id, c.name_ar, c.name_en, c.code, c.currency_code::text AS currency_code,
                c.account_id, c.warehouse_id, c.branch_id,
                c.is_default, c.is_active, c.notes,
                json_build_object('id', a.id, 'code', a.code, 'name_ar', a.name_ar) AS account
           FROM public.cashboxes c
           LEFT JOIN public.accounts a ON a.id = c.account_id
          WHERE ($1::boolean OR c.is_active)
            AND ($2::uuid IS NULL OR c.branch_id IS NULL OR c.branch_id = $2::uuid)
          ORDER BY c.is_default DESC, c.name_ar ASC`,
        [includeInactive, branchId],
      );
      return rows;
    });
  }

  async listBankAccounts(
    session: ServerSession,
    includeInactive = false,
    branchId: string | null = null,
  ) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertRole(tx, session, READ_ROLES);
      const { rows } = await tx.query(
        `SELECT b.id, b.name_ar, b.name_en, b.kind, b.bank_name, b.account_number, b.iban,
                b.currency_code::text AS currency_code, b.brand_key, b.account_id, b.branch_id,
                b.is_default, b.is_active, b.notes,
                json_build_object('id', a.id, 'code', a.code, 'name_ar', a.name_ar) AS account
           FROM public.company_bank_accounts b
           LEFT JOIN public.accounts a ON a.id = b.account_id
          WHERE ($1::boolean OR b.is_active)
            AND ($2::uuid IS NULL OR b.branch_id IS NULL OR b.branch_id = $2::uuid)
          ORDER BY b.kind, b.is_default DESC, b.name_ar ASC`,
        [includeInactive, branchId],
      );
      return rows;
    });
  }

  /* ───────────── الصناديق ───────────── */

  async createCashbox(session: ServerSession, input: CreateCashboxDto) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertRole(tx, session, WRITE_ROLES);
      const accountId = input.accountId
        ? (await this.assertVesselAccount(tx, input.accountId), input.accountId)
        : await this.ensureDedicatedAccount(tx, input.nameAr.trim(), "1101");
      if (input.isDefault) await this.clearDefault(tx, "cashbox", input.branchId ?? null, null);
      const suggestedCurrency = input.currencyCode
        ? input.currencyCode.trim().toUpperCase()
        : await readBaseCurrency(tx as any);
      if (input.currencyCode) await this.assertActiveCurrency(tx, suggestedCurrency);
      try {
        const { rows } = await tx.query<{ id: string }>(
          `INSERT INTO public.cashboxes
             (name_ar, name_en, code, currency_code, warehouse_id, branch_id, account_id, is_default, is_active, notes)
           VALUES ($1, $2, $3, $4::char(3), $5::uuid, $6::uuid, $7::uuid, $8, true, $9)
           RETURNING id::text AS id`,
          [
            input.nameAr.trim(),
            this.clean(input.nameEn),
            input.code.trim(),
            suggestedCurrency,
            input.warehouseId ?? null,
            input.branchId ?? null,
            accountId,
            Boolean(input.isDefault),
            this.clean(input.notes),
          ],
        );
        this.invalidate();
        return { id: rows[0].id, accountId, currencyCode: suggestedCurrency };
      } catch (e) {
        this.mapDbError(e);
      }
    });
  }

  async updateCashbox(session: ServerSession, input: UpdateCashboxDto) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertRole(tx, session, WRITE_ROLES);
      const { rows: cur } = await tx.query<{ account_id: string }>(
        "SELECT account_id::text AS account_id FROM public.cashboxes WHERE id = $1::uuid FOR UPDATE",
        [input.id],
      );
      if (!cur[0]) throw new NotFoundError("cashbox", input.id);
      if (input.accountId && input.accountId !== cur[0].account_id) {
        await this.assertVesselAccount(tx, input.accountId);
        const moves = await this.countMovements(tx, "cashbox", input.id);
        if (moves > 0) {
          throw new BusinessRuleError(
            `لا يمكن تغيير الحساب المحاسبي للصندوق بعد تسجيل حركات عليه (${moves} حركة) — أنشئ صندوقاً جديداً`,
          );
        }
      }
      const suggestedCurrency = input.currencyCode?.trim().toUpperCase() ?? null;
      if (suggestedCurrency) await this.assertActiveCurrency(tx, suggestedCurrency);
      try {
        await tx.query(
          `UPDATE public.cashboxes SET
              name_ar = coalesce($2, name_ar),
              name_en = CASE WHEN $3::boolean THEN $4 ELSE name_en END,
              code = coalesce($5, code),
              warehouse_id = CASE WHEN $6::boolean THEN $7::uuid ELSE warehouse_id END,
              branch_id = CASE WHEN $8::boolean THEN $9::uuid ELSE branch_id END,
              account_id = coalesce($10::uuid, account_id),
              currency_code = CASE WHEN $13::boolean THEN $14::char(3) ELSE currency_code END,
              notes = CASE WHEN $11::boolean THEN $12 ELSE notes END,
              updated_at = now()
            WHERE id = $1::uuid`,
          [
            input.id,
            input.nameAr?.trim() ?? null,
            input.nameEn !== undefined,
            this.clean(input.nameEn),
            input.code?.trim() ?? null,
            input.warehouseId !== undefined,
            input.warehouseId ?? null,
            input.branchId !== undefined,
            input.branchId ?? null,
            input.accountId ?? null,
            input.notes !== undefined,
            this.clean(input.notes),
            input.currencyCode !== undefined,
            suggestedCurrency,
          ],
        );
      } catch (e) {
        this.mapDbError(e);
      }
      this.invalidate();
      return { id: input.id };
    });
  }

  /* ───────────── البنوك والمحافظ ───────────── */

  async createBankAccount(session: ServerSession, input: CreateBankAccountDto) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertRole(tx, session, WRITE_ROLES);
      const currency = input.currencyCode.trim().toUpperCase();
      await this.assertActiveCurrency(tx, currency);
      const kind = input.kind ?? "BANK";
      const accountId = input.accountId
        ? (await this.assertVesselAccount(tx, input.accountId), input.accountId)
        : await this.ensureDedicatedAccount(
            tx,
            input.nameAr.trim(),
            kind === "WALLET" ? "1131" : "1111",
          );
      if (input.isDefault)
        await this.clearDefault(tx, "bank_account", input.branchId ?? null, kind);
      try {
        const { rows } = await tx.query<{ id: string }>(
          `INSERT INTO public.company_bank_accounts
             (name_ar, name_en, kind, bank_name, account_number, iban, currency, currency_code,
              brand_key, branch_id, account_id, is_default, is_active, notes)
           VALUES ($1, $2, $3, $4, $5, $6, $7::text, $7::char(3), $8, $9::uuid, $10::uuid, $11, true, $12)
           RETURNING id::text AS id`,
          [
            input.nameAr.trim(),
            this.clean(input.nameEn),
            kind,
            input.bankName.trim(),
            this.clean(input.accountNumber),
            this.clean(input.iban),
            currency,
            this.clean(input.brandKey),
            input.branchId ?? null,
            accountId,
            Boolean(input.isDefault),
            this.clean(input.notes),
          ],
        );
        this.invalidate();
        return { id: rows[0].id, accountId, currencyCode: currency };
      } catch (e) {
        this.mapDbError(e);
      }
    });
  }

  async updateBankAccount(session: ServerSession, input: UpdateBankAccountDto) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertRole(tx, session, WRITE_ROLES);
      const { rows: cur } = await tx.query<{ account_id: string; currency_code: string | null }>(
        `SELECT account_id::text AS account_id, currency_code::text AS currency_code
           FROM public.company_bank_accounts WHERE id = $1::uuid FOR UPDATE`,
        [input.id],
      );
      if (!cur[0]) throw new NotFoundError("company_bank_account", input.id);
      const newCurrency = input.currencyCode?.trim().toUpperCase() ?? null;
      const currencyChanges =
        newCurrency != null && newCurrency !== (cur[0].currency_code ?? "").trim().toUpperCase();
      const accountChanges = input.accountId != null && input.accountId !== cur[0].account_id;
      if (currencyChanges) await this.assertActiveCurrency(tx, newCurrency!);
      if (accountChanges) {
        await this.assertVesselAccount(tx, input.accountId!);
        const moves = await this.countMovements(tx, "bank_account", input.id);
        if (moves > 0) {
          throw new BusinessRuleError(
            `لا يمكن تغيير الحساب المحاسبي للحساب البنكي/المحفظة بعد تسجيل حركات عليه (${moves} حركة)`,
          );
        }
      }
      try {
        await tx.query(
          `UPDATE public.company_bank_accounts SET
              name_ar = coalesce($2, name_ar),
              name_en = CASE WHEN $3::boolean THEN $4 ELSE name_en END,
              bank_name = coalesce($5, bank_name),
              account_number = CASE WHEN $6::boolean THEN $7 ELSE account_number END,
              iban = CASE WHEN $8::boolean THEN $9 ELSE iban END,
              currency = coalesce($10, currency),
              currency_code = coalesce($10::char(3), currency_code),
              branch_id = CASE WHEN $11::boolean THEN $12::uuid ELSE branch_id END,
              account_id = coalesce($13::uuid, account_id),
              notes = CASE WHEN $14::boolean THEN $15 ELSE notes END,
              brand_key = CASE WHEN $16::boolean THEN $17 ELSE brand_key END,
              updated_at = now()
            WHERE id = $1::uuid`,
          [
            input.id,
            input.nameAr?.trim() ?? null,
            input.nameEn !== undefined,
            this.clean(input.nameEn),
            input.bankName?.trim() ?? null,
            input.accountNumber !== undefined,
            this.clean(input.accountNumber),
            input.iban !== undefined,
            this.clean(input.iban),
            newCurrency,
            input.branchId !== undefined,
            input.branchId ?? null,
            input.accountId ?? null,
            input.notes !== undefined,
            this.clean(input.notes),
            input.brandKey !== undefined,
            this.clean(input.brandKey),
          ],
        );
      } catch (e) {
        this.mapDbError(e);
      }
      this.invalidate();
      return { id: input.id };
    });
  }

  /* ───────────── الافتراضي والتعطيل ───────────── */

  /** يزيل الافتراضي عن نظراء الوعاء في الفرع نفسه (والنوع نفسه للبنوك). */
  private async clearDefault(
    tx: PoolClient,
    type: VesselType,
    branchId: string | null,
    kind: string | null,
    exceptId: string | null = null,
  ): Promise<void> {
    if (type === "cashbox") {
      await tx.query(
        `UPDATE public.cashboxes SET is_default = false, updated_at = now()
          WHERE is_default AND coalesce(branch_id::text, 'ALL') = coalesce($1::text, 'ALL')
            AND ($2::uuid IS NULL OR id <> $2::uuid)`,
        [branchId, exceptId],
      );
    } else {
      await tx.query(
        `UPDATE public.company_bank_accounts SET is_default = false, updated_at = now()
          WHERE is_default AND kind = $3
            AND coalesce(branch_id::text, 'ALL') = coalesce($1::text, 'ALL')
            AND ($2::uuid IS NULL OR id <> $2::uuid)`,
        [branchId, exceptId, kind],
      );
    }
  }

  /** تبديل الافتراضي ذرياً: إزالة القديم وتعيين الجديد في معاملة واحدة. */
  async setDefault(session: ServerSession, input: VesselRefDto) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertRole(tx, session, WRITE_ROLES);
      const table = input.type === "cashbox" ? "cashboxes" : "company_bank_accounts";
      const { rows } = await tx.query<{
        branch_id: string | null;
        is_active: boolean;
        kind?: string;
      }>(
        `SELECT branch_id::text AS branch_id, is_active${input.type === "bank_account" ? ", kind" : ""}
           FROM public.${table} WHERE id = $1::uuid FOR UPDATE`,
        [input.id],
      );
      const v = rows[0];
      if (!v) throw new NotFoundError(input.type, input.id);
      if (!v.is_active) throw new BusinessRuleError("لا يمكن جعل وعاء معطّل افتراضياً");
      await this.clearDefault(tx, input.type, v.branch_id, v.kind ?? null, input.id);
      await tx.query(
        `UPDATE public.${table} SET is_default = true, updated_at = now() WHERE id = $1::uuid`,
        [input.id],
      );
      this.invalidate();
      return { id: input.id, isDefault: true };
    });
  }

  /**
   * تعطيل/تفعيل (لا حذف — الحركات مقيدة بـ ON DELETE RESTRICT).
   * يُرفض تعطيل وعاء حسابه المستقل يحمل رصيداً غير صفري بأي عملة.
   */
  async setActive(session: ServerSession, input: SetVesselActiveDto) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertRole(tx, session, WRITE_ROLES);
      const table = input.type === "cashbox" ? "cashboxes" : "company_bank_accounts";
      const { rows } = await tx.query<{ account_id: string }>(
        `SELECT account_id::text AS account_id FROM public.${table} WHERE id = $1::uuid FOR UPDATE`,
        [input.id],
      );
      if (!rows[0]) throw new NotFoundError(input.type, input.id);
      if (!input.isActive) {
        // M-6: لا يُتجاوز فحص الرصيد لوعاء مشترك الحساب — إن كان الحساب يحمل رصيداً
        // غير صفري (بأي عملة أو بالقيمة الأساسية) يُرفض التعطيل لأي من الأوعية المشتركة.
        // الحساب المشترك لا يُميّز حركات كل وعاء على حدة في الأستاذ، فالتحقق الصارم
        // (منع التعطيل حتى تصفير الحساب) بديل آمن عن السكوت عنه.
        const shared = await this.isSharedAccount(tx, rows[0].account_id);
        const { rows: bal } = await tx.query<{
          currency_code: string;
          balance: string;
          base_balance: string;
        }>(
          `SELECT jl.currency_code::text AS currency_code,
                  sum(jl.original_debit - jl.original_credit)::text AS balance,
                  sum(jl.debit - jl.credit)::text AS base_balance
             FROM public.journal_lines jl
             JOIN public.journal_entries je ON je.id = jl.entry_id
            WHERE jl.account_id = $1::uuid AND je.status IN ('POSTED', 'REVERSED')
            GROUP BY jl.currency_code
           HAVING abs(sum(jl.original_debit - jl.original_credit)) >= 0.005
               OR abs(sum(jl.debit - jl.credit)) >= 0.005`,
          [rows[0].account_id],
        );
        if (bal.length > 0) {
          const list = bal
            .map((b) => {
              const orig = roundMoney(Number(b.balance));
              const base = roundMoney(Number(b.base_balance));
              return Math.abs(orig) >= 0.005
                ? `${orig} ${b.currency_code}`
                : `${base} (قيمة أساسية متبقية لـ ${b.currency_code})`;
            })
            .join("، ");
          throw new BusinessRuleError(
            shared
              ? `لا يمكن تعطيل وعاء مشترك الحساب ورصيد حسابه غير صفري (${list}) — صفّر الحساب أو افصل حساب الوعاء أولاً`
              : `لا يمكن تعطيل وعاء رصيده غير صفري (${list}) — حوّل الرصيد أولاً`,
          );
        }
      }
      await tx.query(
        `UPDATE public.${table}
            SET is_active = $2, is_default = CASE WHEN $2 THEN is_default ELSE false END, updated_at = now()
          WHERE id = $1::uuid`,
        [input.id, input.isActive],
      );
      this.invalidate();
      return { id: input.id, isActive: input.isActive };
    });
  }

  private async isSharedAccount(tx: PoolClient, accountId: string): Promise<boolean> {
    const { rows } = await tx.query<{ n: string }>(
      `SELECT ((SELECT count(*) FROM public.cashboxes WHERE account_id = $1::uuid)
             + (SELECT count(*) FROM public.company_bank_accounts WHERE account_id = $1::uuid))::text AS n`,
      [accountId],
    );
    return Number(rows[0]?.n ?? 0) > 1;
  }

  /* ───────────── Y11: الأرصدة من الأستاذ ───────────── */

  async getVesselBalances(
    session: ServerSession,
    input: VesselBalancesDto,
  ): Promise<{
    asOf: string;
    baseCurrency: string;
    balances: VesselCurrencyBalance[];
    totalsByCurrency: Array<{
      currencyCode: string;
      originalBalance: number;
      bookValueBase: number;
      currentValueBase: number | null;
    }>;
    totalBookValueBase: number;
    totalCurrentValueBase: number | null;
  }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertRole(tx, session, READ_ROLES);
      const asOf = input.asOf ?? businessTodayKey();
      const baseCurrency = await readBaseCurrency(tx as any);
      const { rows } = await tx.query<{
        vessel_type: VesselType;
        vessel_id: string;
        vessel_name: string;
        kind: string;
        branch_id: string | null;
        is_active: boolean;
        is_default: boolean;
        account_id: string;
        account_code: string;
        account_name: string | null;
        shared: boolean;
        currency_code: string | null;
        original_balance: string | null;
        book_value: string | null;
      }>(
        `WITH v AS (
           SELECT 'cashbox'::text AS vessel_type, c.id AS vessel_id, c.name_ar AS vessel_name,
                  'CASHBOX'::text AS kind, c.branch_id, c.is_active, c.is_default, c.account_id
             FROM public.cashboxes c
           UNION ALL
           SELECT 'bank_account', b.id, b.name_ar, b.kind, b.branch_id, b.is_active, b.is_default, b.account_id
             FROM public.company_bank_accounts b
         ),
         usage AS (SELECT account_id, count(*) AS n FROM v GROUP BY account_id),
         bal AS (
           SELECT jl.account_id, jl.currency_code::text AS currency_code,
                  sum(jl.original_debit - jl.original_credit) AS original_balance,
                  sum(jl.debit - jl.credit) AS book_value
             FROM public.journal_lines jl
             JOIN public.journal_entries je ON je.id = jl.entry_id
            WHERE je.status IN ('POSTED', 'REVERSED')
              AND je.entry_date <= $1::date
              AND jl.account_id IN (SELECT account_id FROM v)
            GROUP BY jl.account_id, jl.currency_code
         )
         SELECT v.vessel_type, v.vessel_id::text, v.vessel_name, v.kind, v.branch_id::text,
                v.is_active, v.is_default, v.account_id::text, a.code AS account_code,
                a.name_ar AS account_name, (u.n > 1) AS shared,
                bal.currency_code, bal.original_balance::text, bal.book_value::text
           FROM v
           JOIN public.accounts a ON a.id = v.account_id
           JOIN usage u ON u.account_id = v.account_id
           LEFT JOIN bal ON bal.account_id = v.account_id
          WHERE ($2::boolean OR v.is_active)
            AND ($3::text IS NULL OR v.vessel_type = $3)
            AND ($4::uuid IS NULL OR v.vessel_id = $4::uuid)
            AND ($5::uuid IS NULL OR v.branch_id IS NULL OR v.branch_id = $5::uuid)
          ORDER BY v.vessel_type, v.is_default DESC, v.vessel_name, bal.currency_code`,
        [
          asOf,
          Boolean(input.includeInactive),
          input.type ?? null,
          input.vesselId ?? null,
          input.branchId ?? null,
        ],
      );

      const companyId = resolveCompanyContext(session).companyId;
      const rateCache = new Map<string, number | null>();
      const rateOf = async (ccy: string): Promise<number | null> => {
        if (ccy === baseCurrency) return 1;
        if (rateCache.has(ccy)) return rateCache.get(ccy)!;
        let r: number | null = null;
        try {
          if (this.currencyService) {
            const res = await this.currencyService.resolveRateInner(
              tx,
              ccy,
              baseCurrency,
              asOf,
              companyId,
            );
            r = Number(res.rate) > 0 ? Number(res.rate) : null;
          }
        } catch {
          r = null;
        }
        rateCache.set(ccy, r);
        return r;
      };

      const balances: VesselCurrencyBalance[] = [];
      for (const r of rows) {
        const currencyCode = (r.currency_code ?? "").trim().toUpperCase();
        if (!currencyCode) continue; // وعاء بلا حركات
        const originalBalance = roundMoney(Number(r.original_balance ?? 0));
        const bookValueBase = roundMoney(Number(r.book_value ?? 0));
        if (Math.abs(originalBalance) < 0.005 && Math.abs(bookValueBase) < 0.005) continue;
        const currentRate = await rateOf(currencyCode);
        const currentValueBase =
          currentRate == null ? null : roundMoney(originalBalance * currentRate);
        balances.push({
          vesselType: r.vessel_type,
          vesselId: r.vessel_id,
          vesselName: r.vessel_name,
          kind: r.kind,
          branchId: r.branch_id,
          isActive: r.is_active,
          isDefault: r.is_default,
          accountCode: r.account_code,
          accountName: r.account_name,
          sharedAccount: Boolean(r.shared),
          currencyCode,
          originalBalance,
          bookValueBase,
          currentRate,
          currentValueBase,
          unrealizedFx:
            currentValueBase == null ? null : roundMoney(currentValueBase - bookValueBase),
        });
      }

      // الإجماليات حسب العملة: لا تُجمع أصول عملات مختلفة، والحساب المشترك يُعدّ مرة واحدة.
      const seen = new Set<string>();
      const totals = new Map<
        string,
        { originalBalance: number; bookValueBase: number; currentValueBase: number | null }
      >();
      for (const b of balances) {
        const key = `${b.accountCode}|${b.currencyCode}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const t = totals.get(b.currencyCode) ?? {
          originalBalance: 0,
          bookValueBase: 0,
          currentValueBase: 0,
        };
        t.originalBalance = roundMoney(t.originalBalance + b.originalBalance);
        t.bookValueBase = roundMoney(t.bookValueBase + b.bookValueBase);
        t.currentValueBase =
          t.currentValueBase == null || b.currentValueBase == null
            ? null
            : roundMoney(t.currentValueBase + b.currentValueBase);
        totals.set(b.currencyCode, t);
      }
      const totalsByCurrency = [...totals.entries()].map(([currencyCode, t]) => ({
        currencyCode,
        ...t,
      }));
      const totalBookValueBase = roundMoney(
        totalsByCurrency.reduce((s, t) => s + t.bookValueBase, 0),
      );
      const totalCurrentValueBase = totalsByCurrency.some((t) => t.currentValueBase == null)
        ? null
        : roundMoney(totalsByCurrency.reduce((s, t) => s + (t.currentValueBase ?? 0), 0));

      return {
        asOf,
        baseCurrency,
        balances,
        totalsByCurrency,
        totalBookValueBase,
        totalCurrentValueBase,
      };
    });
  }
}
