import { Injectable } from "@nestjs/common";
import { PgService } from "../../../core/database/pg.service";

@Injectable()
export class ReportsRepository {
  constructor(private readonly pgService: PgService) {}

  async getChartOfAccountsTree() {
    const pool = this.pgService.getPool();
    try {
      const { rows } = await pool.query(
        `SELECT id, code, name_ar, name_ar AS name, name_ar AS name_en, account_type,
                parent_id, parent_code, level, level AS depth,
                is_postable, is_system, is_active, notes,
                total_debit, total_credit, current_balance, children_count
           FROM public.get_chart_of_accounts_tree()
          ORDER BY code ASC`,
      );
      return rows;
    } catch {
      // Fallback to recursive CTE if RPC function is not installed
      const { rows } = await pool.query(
        `WITH RECURSIVE coa_tree AS (
           SELECT a.id, a.code, a.name_ar, a.name_ar AS name, a.name_ar AS name_en,
                  a.account_type, a.parent_id,
                  CAST(NULL AS varchar(20)) AS parent_code,
                  1 AS level,
                  1 AS depth,
                  a.is_postable, a.is_system, a.is_active, a.notes
             FROM public.accounts a
            WHERE a.parent_id IS NULL
           UNION ALL
           SELECT c.id, c.code, c.name_ar, c.name_ar AS name, c.name_ar AS name_en,
                  c.account_type, c.parent_id,
                  p.code AS parent_code,
                  p.level + 1 AS level,
                  p.depth + 1 AS depth,
                  c.is_postable, c.is_system, c.is_active, c.notes
             FROM public.accounts c
             JOIN coa_tree p ON c.parent_id = p.id
         ),
         account_balances AS (
           SELECT jl.account_id,
                  round(coalesce(sum(jl.debit), 0), 2) AS debit,
                  round(coalesce(sum(jl.credit), 0), 2) AS credit
             FROM public.journal_lines jl
             JOIN public.journal_entries je ON je.id = jl.entry_id AND je.status = 'POSTED'
            GROUP BY jl.account_id
         ),
         children_counts AS (
           SELECT parent_id, count(*) AS cnt
             FROM public.accounts
            WHERE parent_id IS NOT NULL
            GROUP BY parent_id
         )
         SELECT t.id, t.code, t.name_ar, t.name, t.name_en, t.account_type,
                t.parent_id, t.parent_code, t.level, t.depth,
                t.is_postable, t.is_system, t.is_active, t.notes,
                coalesce(ab.debit, 0) AS total_debit,
                coalesce(ab.credit, 0) AS total_credit,
                CASE
                  WHEN t.account_type IN ('ASSET', 'EXPENSE') THEN
                    round(coalesce(ab.debit, 0) - coalesce(ab.credit, 0), 2)
                  ELSE
                    round(coalesce(ab.credit, 0) - coalesce(ab.debit, 0), 2)
                END AS current_balance,
                coalesce(cc.cnt, 0)::int AS children_count
           FROM coa_tree t
           LEFT JOIN account_balances ab ON ab.account_id = t.id
           LEFT JOIN children_counts cc ON cc.parent_id = t.id
          ORDER BY t.code ASC`,
      );
      return rows;
    }
  }

  async getSupplierStatement(
    supplierId: string,
    startDate?: string | null,
    endDate?: string | null,
  ) {
    const pool = this.pgService.getPool();
    const { rows } = await pool.query(
      `WITH full_ledger AS (
         SELECT id, entry_type, debit, credit,
                reference_type, reference_id, due_date, note, occurred_at,
                (occurred_at AT TIME ZONE public.business_timezone())::date AS biz_date,
                sum(credit - debit) OVER (ORDER BY occurred_at ASC, id ASC) AS running_balance
           FROM public.supplier_ledger
          WHERE supplier_id = $1::uuid
       )
       SELECT id, entry_type, debit::text AS debit, credit::text AS credit,
              reference_type, reference_id, due_date, note, occurred_at,
              running_balance::text AS running_balance,
              coalesce(
                (SELECT round(coalesce(sum(credit - debit), 0), 2)
                   FROM full_ledger
                  WHERE $2::date IS NOT NULL AND biz_date < $2::date),
                0
              )::text AS opening_balance
         FROM full_ledger
        WHERE ($2::date IS NULL OR biz_date >= $2::date)
          AND ($3::date IS NULL OR biz_date <= $3::date)
        ORDER BY occurred_at ASC, id ASC`,
      [supplierId, startDate ?? null, endDate ?? null],
    );
    return rows;
  }

  async getBackupStatus() {
    const pool = this.pgService.getPool();
    const { rows } = await pool.query(
      `SELECT id, actor_name, action_type, storage_type, status,
              file_name, file_size_bytes, metadata, error_message, created_at
         FROM public.backup_logs
        WHERE action_type = 'auto_scheduled'
           OR action_type = 'pre_restore_safety'
        ORDER BY created_at DESC
        LIMIT 50`,
    );

    return rows;
  }

  async canManageBackup(userId: string): Promise<boolean> {
    const { rows } = await this.pgService.getPool().query<{ allowed: boolean }>(
      `SELECT public.has_role($1::uuid, 'owner'::public.app_role)
           OR public.has_role($1::uuid, 'manager'::public.app_role)
           OR public.is_platform_superadmin($1::uuid) AS allowed`,
      [userId],
    );
    return rows[0]?.allowed === true;
  }

  async canViewFinancialReconciliation(userId: string): Promise<boolean> {
    const { rows } = await this.pgService.getPool().query<{ allowed: boolean }>(
      `SELECT public.has_role($1::uuid, 'owner'::public.app_role)
           OR public.has_role($1::uuid, 'manager'::public.app_role)
           OR public.has_role($1::uuid, 'accountant'::public.app_role)
           OR public.is_platform_superadmin($1::uuid) AS allowed`,
      [userId],
    );
    return rows[0]?.allowed === true;
  }

  async getFinancialReconciliationRaw() {
    const pool = this.pgService.getPool();

    const [
      customersRes,
      customerLedgerRes,
      suppliersRes,
      supplierLedgerRes,
      partyGlRes,
      inventoryByAcctRes,
      treasuryRes,
    ] = await Promise.all([
      pool.query<{ total: string }>(
        `SELECT round(coalesce(sum(balance), 0), 2)::text AS total FROM public.customers`,
      ),
      pool.query<{ total: string }>(
        `SELECT round(coalesce(sum(debit - credit), 0), 2)::text AS total FROM public.customer_ledger`,
      ),
      pool.query<{ total: string }>(
        `SELECT round(coalesce(sum(balance), 0), 2)::text AS total FROM public.suppliers`,
      ),
      pool.query<{ total: string }>(
        `SELECT round(coalesce(sum(credit - debit), 0), 2)::text AS total FROM public.supplier_ledger`,
      ),
      pool.query<{ code: string; debit_net: string; credit_net: string }>(
        `SELECT a.code,
                round(coalesce(sum(jl.debit - jl.credit), 0), 2)::text AS debit_net,
                round(coalesce(sum(jl.credit - jl.debit), 0), 2)::text AS credit_net
           FROM public.accounts a
           LEFT JOIN public.journal_lines jl ON jl.account_id = a.id
           LEFT JOIN public.journal_entries je
             ON je.id = jl.entry_id AND je.status IN ('POSTED', 'REVERSED')
          WHERE a.code IN ('1211', '2111')
          GROUP BY a.code`,
      ),
      pool.query<{
        code: string;
        name_ar: string | null;
        layers_value: string;
        gl_balance: string;
      }>(
        `WITH codes AS (
           SELECT unnest(ARRAY['1311', '1313', '1314', '1315']) AS code
         ),
         layers_agg AS (
           SELECT case p.item_class::text
                    when 'RAW_MATERIAL' then '1311'
                    when 'BY_PRODUCT'   then '1314'
                    when 'PACKAGING'    then '1315'
                    else '1313'
                  end AS code,
                  round(coalesce(sum(l.total_value), 0), 2) AS layers_value
             FROM public.item_cost_layers l
             JOIN public.products p ON p.id = l.product_id
            WHERE l.owner_type = 'COMPANY'
            GROUP BY 1
         ),
         gl_agg AS (
           SELECT a.code,
                  a.name_ar,
                  round(coalesce(sum(
                    CASE WHEN je.status IN ('POSTED', 'REVERSED')
                         THEN jl.debit - jl.credit
                         ELSE 0
                    END
                  ), 0), 2) AS gl_balance
             FROM public.accounts a
             LEFT JOIN public.journal_lines jl ON jl.account_id = a.id
             LEFT JOIN public.journal_entries je ON je.id = jl.entry_id
            WHERE a.code IN ('1311', '1313', '1314', '1315')
            GROUP BY a.code, a.name_ar
         )
         SELECT c.code,
                g.name_ar,
                round(coalesce(la.layers_value, 0), 2)::text AS layers_value,
                round(coalesce(g.gl_balance, 0), 2)::text AS gl_balance
           FROM codes c
           LEFT JOIN layers_agg la ON la.code = c.code
           LEFT JOIN gl_agg g ON g.code = c.code
          ORDER BY c.code ASC`,
      ),
      pool.query<{
        kind: "cashbox" | "bank";
        id: string;
        code: string;
        name_ar: string;
        is_active: boolean;
        is_default: boolean;
        account_id: string | null;
        account_code: string | null;
        account_name_ar: string | null;
        account_active: boolean;
        account_postable: boolean;
        gl_balance: string;
      }>(
        `WITH acct_gl AS (
           SELECT a.id AS account_id,
                  a.code,
                  a.name_ar,
                  a.is_active,
                  a.is_postable,
                  round(coalesce(sum(
                    CASE WHEN je.status IN ('POSTED', 'REVERSED')
                         THEN jl.debit - jl.credit
                         ELSE 0
                    END
                  ), 0), 2) AS gl_balance
             FROM public.accounts a
             LEFT JOIN public.journal_lines jl ON jl.account_id = a.id
             LEFT JOIN public.journal_entries je ON je.id = jl.entry_id
            GROUP BY a.id, a.code, a.name_ar, a.is_active, a.is_postable
         )
         SELECT 'cashbox'::text AS kind,
                cb.id,
                cb.code,
                cb.name_ar,
                cb.is_active,
                cb.is_default,
                cb.account_id,
                ag.code AS account_code,
                ag.name_ar AS account_name_ar,
                coalesce(ag.is_active, false) AS account_active,
                coalesce(ag.is_postable, false) AS account_postable,
                coalesce(ag.gl_balance, 0)::text AS gl_balance
           FROM public.cashboxes cb
           LEFT JOIN acct_gl ag ON ag.account_id = cb.account_id
         UNION ALL
         SELECT 'bank'::text AS kind,
                ba.id,
                coalesce(ba.account_number, ba.kind) AS code,
                ba.name_ar,
                ba.is_active,
                ba.is_default,
                ba.account_id,
                ag.code AS account_code,
                ag.name_ar AS account_name_ar,
                coalesce(ag.is_active, false) AS account_active,
                coalesce(ag.is_postable, false) AS account_postable,
                coalesce(ag.gl_balance, 0)::text AS gl_balance
           FROM public.company_bank_accounts ba
           LEFT JOIN acct_gl ag ON ag.account_id = ba.account_id
         ORDER BY kind ASC, name_ar ASC`,
      ),
    ]);

    const partyGlMap = new Map<string, { debitNet: number; creditNet: number }>();
    for (const row of partyGlRes.rows) {
      partyGlMap.set(row.code, {
        debitNet: Number(row.debit_net || 0),
        creditNet: Number(row.credit_net || 0),
      });
    }

    return {
      customersBalance: Number(customersRes.rows[0]?.total || 0),
      customerLedgerBalance: Number(customerLedgerRes.rows[0]?.total || 0),
      receivablesGlBalance: partyGlMap.get("1211")?.debitNet ?? 0,
      suppliersBalance: Number(suppliersRes.rows[0]?.total || 0),
      supplierLedgerBalance: Number(supplierLedgerRes.rows[0]?.total || 0),
      payablesGlBalance: partyGlMap.get("2111")?.creditNet ?? 0,
      inventoryAccounts: inventoryByAcctRes.rows.map((r) => ({
        accountCode: r.code,
        accountNameAr: r.name_ar,
        layersValue: Number(r.layers_value || 0),
        glBalance: Number(r.gl_balance || 0),
      })),
      treasuryVessels: treasuryRes.rows.map((r) => ({
        kind: r.kind,
        id: r.id,
        code: r.code,
        nameAr: r.name_ar,
        isActive: Boolean(r.is_active),
        isDefault: Boolean(r.is_default),
        accountId: r.account_id,
        accountCode: r.account_code,
        accountNameAr: r.account_name_ar,
        accountActive: Boolean(r.account_active),
        accountPostable: Boolean(r.account_postable),
        glBalance: Number(r.gl_balance || 0),
      })),
    };
  }

  /**
   * تقرير فروقات العملة: سطور القيود على حسابي أرباح (4913) وخسائر (5711)
   * فروق العملة ضمن مدى تاريخي اختياري، مع الإجماليات.
   */
  async getFxGainLoss(from?: string | null, to?: string | null) {
    const pool = this.pgService.getPool();
    const { rows } = await pool.query<{
      entry_id: string;
      entry_number: string;
      entry_date: string;
      account_code: string;
      account_name_ar: string;
      debit: string;
      credit: string;
      memo: string | null;
      source_type: string | null;
      partner_type: string | null;
      partner_id: string | null;
    }>(
      `SELECT je.id::text AS entry_id,
              je.entry_number,
              je.entry_date::text AS entry_date,
              a.code AS account_code,
              a.name_ar AS account_name_ar,
              jl.debit::text AS debit,
              jl.credit::text AS credit,
              jl.memo,
              je.source_type,
              jl.partner_type::text AS partner_type,
              jl.partner_id::text AS partner_id
         FROM public.journal_lines jl
         JOIN public.journal_entries je ON je.id = jl.entry_id
         JOIN public.accounts a ON a.id = jl.account_id
        WHERE je.status IN ('POSTED', 'REVERSED')
          AND a.code IN ('4913', '5711')
          AND ($1::date IS NULL OR je.entry_date >= $1::date)
          AND ($2::date IS NULL OR je.entry_date <= $2::date)
        ORDER BY je.entry_date DESC, je.entry_number DESC, jl.created_at ASC`,
      [from ?? null, to ?? null],
    );

    const lines = rows.map((r) => ({
      entryId: r.entry_id,
      entryNumber: r.entry_number,
      entryDate: r.entry_date,
      accountCode: r.account_code,
      accountNameAr: r.account_name_ar,
      debit: Number(r.debit || 0),
      credit: Number(r.credit || 0),
      memo: r.memo,
      sourceType: r.source_type,
      partnerType: r.partner_type,
      partnerId: r.partner_id,
    }));

    const totalGain = round2Sum(
      lines.filter((l) => l.accountCode === "4913").map((l) => l.credit - l.debit),
    );
    const totalLoss = round2Sum(
      lines.filter((l) => l.accountCode === "5711").map((l) => l.debit - l.credit),
    );

    return {
      lines,
      totals: {
        totalGain: round2Num(totalGain),
        totalLoss: round2Num(totalLoss),
        net: round2Num(totalGain - totalLoss),
      },
    };
  }
}

function round2Num(v: number): number {
  return Math.round((v + Number.EPSILON) * 100) / 100;
}
function round2Sum(arr: number[]): number {
  return arr.reduce((s, n) => s + n, 0);
}
