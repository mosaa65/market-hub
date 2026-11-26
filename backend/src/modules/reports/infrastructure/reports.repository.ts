import { Injectable } from "@nestjs/common";
import { PgService } from "@/core/database/pg.service";

@Injectable()
export class ReportsRepository {
  constructor(private readonly pgService: PgService) {}

  async getChartOfAccountsTree() {
    const pool = this.pgService.getPool();
    const { rows } = await pool.query(
      `WITH RECURSIVE coa_tree AS (
         SELECT a.id, a.code, a.name_ar AS name, a.name_ar AS name_en, a.account_type, a.parent_id,
                a.is_active, 1 AS depth
           FROM public.accounts a
          WHERE a.parent_id IS NULL
         UNION ALL
         SELECT c.id, c.code, c.name_ar AS name, c.name_ar AS name_en, c.account_type, c.parent_id,
                c.is_active, p.depth + 1
           FROM public.accounts c
           JOIN coa_tree p ON c.parent_id = p.id
       )
       SELECT * FROM coa_tree ORDER BY code ASC`,
    );
    return rows;
  }

  async getSupplierStatement(
    supplierId: string,
    startDate?: string | null,
    endDate?: string | null,
  ) {
    const pool = this.pgService.getPool();
    const { rows } = await pool.query(
      `SELECT id, entry_type, (debit - credit)::text AS amount, reference_id, note, occurred_at,
              sum(debit - credit) OVER (ORDER BY occurred_at ASC, id ASC) AS running_balance
         FROM public.supplier_ledger
        WHERE supplier_id = $1::uuid
          AND ($2::date IS NULL OR occurred_at::date >= $2::date)
          AND ($3::date IS NULL OR occurred_at::date <= $3::date)
        ORDER BY occurred_at ASC, id ASC`,
      [supplierId, startDate ?? null, endDate ?? null],
    );
    return rows;
  }
}
