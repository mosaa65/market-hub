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
      `SELECT id, entry_type, debit::text AS debit, credit::text AS credit,
              reference_type, reference_id, due_date, note, occurred_at,
              sum(credit - debit) OVER (ORDER BY occurred_at ASC, id ASC) AS running_balance
         FROM public.supplier_ledger
        WHERE supplier_id = $1::uuid
          AND ($2::date IS NULL OR (occurred_at AT TIME ZONE public.business_timezone())::date >= $2::date)
          AND ($3::date IS NULL OR (occurred_at AT TIME ZONE public.business_timezone())::date <= $3::date)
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
}
