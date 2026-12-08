import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { NotFoundError } from "../../../core/errors/domain-error";

function num(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export interface LeaveTypeRow {
  id: string;
  code: string;
  name_ar: string;
  name_en: string | null;
  is_paid: boolean;
  accrual_method: string;
  accrual_days: number;
  max_carry_forward: number;
  requires_attachment: boolean;
  is_active: boolean;
  sort_order: number;
  notes: string | null;
}

export interface LeaveBalanceRow {
  id: string | null;
  employee_id: string;
  employee_code: string | null;
  employee_name: string;
  leave_type_id: string;
  leave_type_name: string;
  year: number;
  entitled_days: number;
  carried_forward: number;
  accrued_days: number;
  used_days: number;
  balance_days: number;
}

export interface LeaveRequestRow {
  id: string;
  request_number: string | null;
  employee_id: string;
  employee_code: string | null;
  employee_name: string;
  leave_type_id: string;
  leave_type_name: string;
  start_date: string;
  end_date: string;
  days: number;
  status: string;
  reason: string | null;
  rejection_reason: string | null;
  approved_by: string | null;
  approved_at: string | null;
  created_at: string;
}

@Injectable()
export class LeaveRepository {
  /* ---------------------------- الأنواع ---------------------------- */

  async listTypes(tx: PoolClient): Promise<LeaveTypeRow[]> {
    const { rows } = await tx.query(
      `SELECT id, code, name_ar, name_en, is_paid, accrual_method::text AS accrual_method,
              accrual_days, max_carry_forward, requires_attachment, is_active,
              sort_order, notes
         FROM public.hr_leave_types
        ORDER BY is_active DESC, sort_order, code`,
    );
    return rows.map((r) => ({
      ...r,
      accrual_days: num(r.accrual_days) ?? 0,
      max_carry_forward: num(r.max_carry_forward) ?? 0,
      sort_order: num(r.sort_order) ?? 100,
    }));
  }

  async typeCodeExists(tx: PoolClient, code: string, exceptId?: string): Promise<boolean> {
    const { rows } = await tx.query<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM public.hr_leave_types WHERE code = $1
           AND ($2::uuid IS NULL OR id <> $2::uuid)
       ) AS exists`,
      [code, exceptId ?? null],
    );
    return rows[0]?.exists === true;
  }

  async insertType(
    tx: PoolClient,
    userId: string,
    input: Record<string, unknown>,
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.hr_leave_types
         (code, name_ar, name_en, is_paid, accrual_method, accrual_days,
          max_carry_forward, requires_attachment, is_active, sort_order, notes, created_by)
       VALUES ($1, $2, $3, $4, $5::public.hr_leave_accrual_method, $6, $7, $8, $9, $10, $11, $12::uuid)
       RETURNING id`,
      [
        input.code,
        input.name_ar,
        input.name_en,
        input.is_paid,
        input.accrual_method,
        input.accrual_days,
        input.max_carry_forward,
        input.requires_attachment,
        input.is_active,
        input.sort_order,
        input.notes,
        userId,
      ],
    );
    return rows[0].id;
  }

  async updateType(tx: PoolClient, id: string, input: Record<string, unknown>): Promise<void> {
    const { rowCount } = await tx.query(
      `UPDATE public.hr_leave_types
          SET code = $2, name_ar = $3, name_en = $4, is_paid = $5,
              accrual_method = $6::public.hr_leave_accrual_method, accrual_days = $7,
              max_carry_forward = $8, requires_attachment = $9, is_active = $10,
              sort_order = $11, notes = $12, updated_at = now()
        WHERE id = $1::uuid`,
      [
        id,
        input.code,
        input.name_ar,
        input.name_en,
        input.is_paid,
        input.accrual_method,
        input.accrual_days,
        input.max_carry_forward,
        input.requires_attachment,
        input.is_active,
        input.sort_order,
        input.notes,
      ],
    );
    if (rowCount === 0) throw new NotFoundError("leave_type", id);
  }

  async typeInUse(tx: PoolClient, id: string): Promise<boolean> {
    const { rows } = await tx.query<{ used: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM public.hr_leave_requests WHERE leave_type_id = $1::uuid
         UNION ALL
         SELECT 1 FROM public.hr_leave_balances WHERE leave_type_id = $1::uuid
         UNION ALL
         SELECT 1 FROM public.hr_leave_ledger WHERE leave_type_id = $1::uuid
       ) AS used`,
      [id],
    );
    return rows[0]?.used === true;
  }

  async deleteType(tx: PoolClient, id: string): Promise<void> {
    const { rowCount } = await tx.query("DELETE FROM public.hr_leave_types WHERE id = $1::uuid", [
      id,
    ]);
    if (rowCount === 0) throw new NotFoundError("leave_type", id);
  }

  /* ---------------------------- الأرصدة ---------------------------- */

  /**
   * الرصيد مشتق: entitled + carried_forward + Σ(accrual+adjustment) − Σ(usage).
   * تُبنى من اتحاد الموظفين النشطين × الأنواع النشطة، فلا يختفي رصيد موظف
   * لم يُدخل له استحقاق بعد (يظهر صفراً).
   */
  async listBalances(
    tx: PoolClient,
    filters: { year?: number; employeeId?: string; leaveTypeId?: string },
  ): Promise<LeaveBalanceRow[]> {
    const year = filters.year ?? new Date().getFullYear();
    const { rows } = await tx.query(
      `WITH scope AS (
         SELECT e.id AS employee_id, t.id AS leave_type_id
           FROM public.hr_employees e
           CROSS JOIN public.hr_leave_types t
          WHERE e.status = 'ACTIVE'
            AND t.is_active
            AND ($1::uuid IS NULL OR e.id = $1::uuid)
            AND ($2::uuid IS NULL OR t.id = $2::uuid)
       ),
       ledger AS (
         SELECT employee_id, leave_type_id,
                SUM(CASE WHEN days > 0 THEN days ELSE 0 END) AS credited,
                SUM(CASE WHEN days < 0 THEN -days ELSE 0 END) AS consumed
           FROM public.hr_leave_ledger
          WHERE year = $3::int
          GROUP BY employee_id, leave_type_id
       )
       SELECT b.id, s.employee_id, e.employee_code, e.full_name_ar AS employee_name,
              s.leave_type_id, t.name_ar AS leave_type_name, $3::int AS year,
              COALESCE(b.entitled_days, 0) AS entitled_days,
              COALESCE(b.carried_forward, 0) AS carried_forward,
              COALESCE(l.credited, 0) AS accrued_days,
              COALESCE(l.consumed, 0) AS used_days,
              COALESCE(b.entitled_days, 0) + COALESCE(b.carried_forward, 0)
                + COALESCE(l.credited, 0) - COALESCE(l.consumed, 0) AS balance_days
         FROM scope s
         JOIN public.hr_employees e ON e.id = s.employee_id
         JOIN public.hr_leave_types t ON t.id = s.leave_type_id
         LEFT JOIN public.hr_leave_balances b
                ON b.employee_id = s.employee_id AND b.leave_type_id = s.leave_type_id
               AND b.year = $3::int
         LEFT JOIN ledger l
                ON l.employee_id = s.employee_id AND l.leave_type_id = s.leave_type_id
        ORDER BY e.full_name_ar, t.sort_order`,
      [filters.employeeId ?? null, filters.leaveTypeId ?? null, year],
    );
    return rows.map((r) => ({
      ...r,
      year: num(r.year) ?? year,
      entitled_days: num(r.entitled_days) ?? 0,
      carried_forward: num(r.carried_forward) ?? 0,
      accrued_days: num(r.accrued_days) ?? 0,
      used_days: num(r.used_days) ?? 0,
      balance_days: num(r.balance_days) ?? 0,
    }));
  }

  async upsertBalance(
    tx: PoolClient,
    userId: string,
    input: {
      employee_id: string;
      leave_type_id: string;
      year: number;
      entitled_days: number;
      carried_forward: number;
      notes: string | null;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.hr_leave_balances
         (employee_id, leave_type_id, year, entitled_days, carried_forward, notes, created_by)
       VALUES ($1::uuid, $2::uuid, $3::int, $4, $5, $6, $7::uuid)
       ON CONFLICT (employee_id, leave_type_id, year) DO UPDATE SET
         entitled_days = EXCLUDED.entitled_days,
         carried_forward = EXCLUDED.carried_forward,
         notes = EXCLUDED.notes,
         updated_at = now()
       RETURNING id`,
      [
        input.employee_id,
        input.leave_type_id,
        input.year,
        input.entitled_days,
        input.carried_forward,
        input.notes,
        userId,
      ],
    );
    return rows[0].id;
  }

  /** رصيد موظف واحد لنوع واحد (للتحقق قبل الاعتماد). */
  async balanceFor(
    tx: PoolClient,
    employeeId: string,
    leaveTypeId: string,
    year: number,
  ): Promise<number> {
    const { rows } = await tx.query<{ balance: string }>(
      `SELECT COALESCE(b.entitled_days, 0) + COALESCE(b.carried_forward, 0)
              + COALESCE((
                  SELECT SUM(days) FROM public.hr_leave_ledger
                   WHERE employee_id = $1::uuid AND leave_type_id = $2::uuid AND year = $3::int
                ), 0) AS balance
         FROM public.hr_leave_balances b
        WHERE b.employee_id = $1::uuid AND b.leave_type_id = $2::uuid AND b.year = $3::int`,
      [employeeId, leaveTypeId, year],
    );
    if (rows[0]) return num(rows[0].balance) ?? 0;

    const fallback = await tx.query<{ balance: string }>(
      `SELECT COALESCE(SUM(days), 0) AS balance FROM public.hr_leave_ledger
        WHERE employee_id = $1::uuid AND leave_type_id = $2::uuid AND year = $3::int`,
      [employeeId, leaveTypeId, year],
    );
    return num(fallback.rows[0]?.balance) ?? 0;
  }

  /* ---------------------------- الاستحقاق ---------------------------- */

  /** يُدرج استحقاقاً لكل موظف نشط لنوع استحقاقه MONTHLY/ANNUAL. idempotent. */
  async runAccrual(
    tx: PoolClient,
    userId: string,
    period: string,
    employeeId: string | null,
  ): Promise<number> {
    const year = Number(period.slice(0, 4));
    const { rowCount } = await tx.query(
      `INSERT INTO public.hr_leave_ledger
         (employee_id, leave_type_id, year, period_key, entry_type, days, notes, created_by)
       SELECT e.id, t.id, $1::int, $2,
              'ACCRUAL'::public.hr_leave_ledger_entry,
              CASE WHEN t.accrual_method = 'MONTHLY' THEN t.accrual_days / 12.0
                   WHEN t.accrual_method = 'ANNUAL'  THEN t.accrual_days / 12.0
                   ELSE 0 END,
              'استحقاق تلقائي للفترة ' || $2,
              $3::uuid
         FROM public.hr_employees e
         CROSS JOIN public.hr_leave_types t
        WHERE e.status = 'ACTIVE'
          AND t.is_active
          AND t.accrual_method <> 'NONE'
          AND t.accrual_days > 0
          AND ($4::uuid IS NULL OR e.id = $4::uuid)
          AND NOT EXISTS (
                SELECT 1 FROM public.hr_leave_ledger l
                 WHERE l.employee_id = e.id AND l.leave_type_id = t.id
                   AND l.year = $1::int AND l.period_key = $2
                   AND l.entry_type = 'ACCRUAL')
       ON CONFLICT DO NOTHING`,
      [year, period, userId, employeeId],
    );
    return rowCount ?? 0;
  }

  /* ---------------------------- الطلبات ---------------------------- */

  async nextRequestNumber(tx: PoolClient): Promise<string> {
    const { rows } = await tx.query<{ max_num: string | null }>(
      `SELECT MAX(NULLIF(regexp_replace(request_number, '\\D', '', 'g'), '')::bigint)::text AS max_num
         FROM public.hr_leave_requests WHERE request_number IS NOT NULL`,
    );
    const next = Number(rows[0]?.max_num ?? 0) + 1;
    return `LV-${String(next).padStart(4, "0")}`;
  }

  async listRequests(
    tx: PoolClient,
    filters: {
      status?: string;
      employeeId?: string;
      leaveTypeId?: string;
      from?: string;
      to?: string;
      limit: number;
    },
  ): Promise<LeaveRequestRow[]> {
    const where: string[] = ["1=1"];
    const values: unknown[] = [];

    if (filters.status) {
      values.push(filters.status);
      where.push(`r.status = $${values.length}::public.hr_leave_status`);
    }
    if (filters.employeeId) {
      values.push(filters.employeeId);
      where.push(`r.employee_id = $${values.length}::uuid`);
    }
    if (filters.leaveTypeId) {
      values.push(filters.leaveTypeId);
      where.push(`r.leave_type_id = $${values.length}::uuid`);
    }
    if (filters.from) {
      values.push(filters.from);
      where.push(`r.end_date >= $${values.length}::date`);
    }
    if (filters.to) {
      values.push(filters.to);
      where.push(`r.start_date <= $${values.length}::date`);
    }
    values.push(filters.limit);

    const { rows } = await tx.query(
      `SELECT r.id, r.request_number, r.employee_id, e.employee_code,
              e.full_name_ar AS employee_name, r.leave_type_id, t.name_ar AS leave_type_name,
              r.start_date, r.end_date, r.days, r.status::text AS status, r.reason,
              r.rejection_reason, r.approved_by, r.approved_at, r.created_at
         FROM public.hr_leave_requests r
         JOIN public.hr_employees e ON e.id = r.employee_id
         JOIN public.hr_leave_types t ON t.id = r.leave_type_id
        WHERE ${where.join(" AND ")}
        ORDER BY r.created_at DESC
        LIMIT $${values.length}`,
      values,
    );
    return rows.map((r) => ({ ...r, days: num(r.days) ?? 0 }));
  }

  async getRequest(tx: PoolClient, id: string): Promise<LeaveRequestRow> {
    const { rows } = await tx.query(
      `SELECT r.id, r.request_number, r.employee_id, e.employee_code,
              e.full_name_ar AS employee_name, r.leave_type_id, t.name_ar AS leave_type_name,
              r.start_date, r.end_date, r.days, r.status::text AS status, r.reason,
              r.rejection_reason, r.approved_by, r.approved_at, r.created_at
         FROM public.hr_leave_requests r
         JOIN public.hr_employees e ON e.id = r.employee_id
         JOIN public.hr_leave_types t ON t.id = r.leave_type_id
        WHERE r.id = $1::uuid`,
      [id],
    );
    if (!rows[0]) throw new NotFoundError("leave_request", id);
    return { ...rows[0], days: num(rows[0].days) ?? 0 };
  }

  async insertRequest(
    tx: PoolClient,
    userId: string,
    number: string,
    input: {
      employee_id: string;
      leave_type_id: string;
      start_date: string;
      end_date: string;
      days: number;
      reason: string | null;
      status: string;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.hr_leave_requests
         (request_number, employee_id, leave_type_id, start_date, end_date, days,
          status, reason, created_by)
       VALUES ($1, $2::uuid, $3::uuid, $4::date, $5::date, $6,
               $7::public.hr_leave_status, $8, $9::uuid)
       RETURNING id`,
      [
        number,
        input.employee_id,
        input.leave_type_id,
        input.start_date,
        input.end_date,
        input.days,
        input.status,
        input.reason,
        userId,
      ],
    );
    return rows[0].id;
  }

  async updateRequest(
    tx: PoolClient,
    id: string,
    input: {
      start_date: string;
      end_date: string;
      days: number;
      reason: string | null;
      status: string;
    },
  ): Promise<void> {
    const { rowCount } = await tx.query(
      `UPDATE public.hr_leave_requests
          SET start_date = $2::date, end_date = $3::date, days = $4,
              reason = $5, status = $6::public.hr_leave_status, updated_at = now()
        WHERE id = $1::uuid`,
      [id, input.start_date, input.end_date, input.days, input.reason, input.status],
    );
    if (rowCount === 0) throw new NotFoundError("leave_request", id);
  }

  async decideRequest(
    tx: PoolClient,
    id: string,
    approve: boolean,
    userId: string,
    reason: string | null,
  ): Promise<void> {
    const { rowCount } = await tx.query(
      `UPDATE public.hr_leave_requests
          SET status = $2::public.hr_leave_status,
              approved_by = CASE WHEN $2 = 'APPROVED' THEN $3::uuid ELSE NULL END,
              approved_at = CASE WHEN $2 = 'APPROVED' THEN now() ELSE NULL END,
              rejection_reason = CASE WHEN $2 = 'REJECTED' THEN $4 ELSE NULL END,
              updated_at = now()
        WHERE id = $1::uuid`,
      [id, approve ? "APPROVED" : "REJECTED", userId, reason],
    );
    if (rowCount === 0) throw new NotFoundError("leave_request", id);
  }

  async cancelRequest(tx: PoolClient, id: string, reason: string | null): Promise<void> {
    const { rowCount } = await tx.query(
      `UPDATE public.hr_leave_requests
          SET status = 'CANCELLED'::public.hr_leave_status,
              rejection_reason = COALESCE($2, rejection_reason), updated_at = now()
        WHERE id = $1::uuid`,
      [id, reason],
    );
    if (rowCount === 0) throw new NotFoundError("leave_request", id);
  }

  async deleteRequest(tx: PoolClient, id: string): Promise<void> {
    await tx.query("DELETE FROM public.hr_leave_requests WHERE id = $1::uuid", [id]);
  }

  /* ---------------------------- دفتر الحركات ---------------------------- */

  async insertUsageLedger(
    tx: PoolClient,
    userId: string,
    input: {
      employee_id: string;
      leave_type_id: string;
      year: number;
      period_key: string;
      days: number;
      request_id: string;
      entry_type: "USAGE" | "USAGE_REVERSAL";
    },
  ): Promise<void> {
    await tx.query(
      `INSERT INTO public.hr_leave_ledger
         (employee_id, leave_type_id, year, period_key, entry_type, days, request_id, created_by)
       VALUES ($1::uuid, $2::uuid, $3::int, $4, $5::public.hr_leave_ledger_entry,
               $6, $7::uuid, $8::uuid)
       ON CONFLICT DO NOTHING`,
      [
        input.employee_id,
        input.leave_type_id,
        input.year,
        input.period_key,
        input.entry_type,
        input.days,
        input.request_id,
        userId,
      ],
    );
  }

  async usageExists(tx: PoolClient, requestId: string): Promise<boolean> {
    const { rows } = await tx.query<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM public.hr_leave_ledger
          WHERE request_id = $1::uuid AND entry_type = 'USAGE'
       ) AS exists`,
      [requestId],
    );
    return rows[0]?.exists === true;
  }

  async reversalExists(tx: PoolClient, requestId: string): Promise<boolean> {
    const { rows } = await tx.query<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM public.hr_leave_ledger
          WHERE request_id = $1::uuid AND entry_type = 'USAGE_REVERSAL'
       ) AS exists`,
      [requestId],
    );
    return rows[0]?.exists === true;
  }

  /** يمنع تداخل الإجازات المعتمدة/المعلّقة لنفس الموظف. */
  async hasOverlap(
    tx: PoolClient,
    employeeId: string,
    startDate: string,
    endDate: string,
    exceptId?: string,
  ): Promise<boolean> {
    const { rows } = await tx.query<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM public.hr_leave_requests
          WHERE employee_id = $1::uuid
            AND status IN ('SUBMITTED', 'APPROVED')
            AND ($4::uuid IS NULL OR id <> $4::uuid)
            AND start_date <= $3::date AND end_date >= $2::date
       ) AS exists`,
      [employeeId, startDate, endDate, exceptId ?? null],
    );
    return rows[0]?.exists === true;
  }

  async employeeExists(tx: PoolClient, id: string): Promise<boolean> {
    const { rows } = await tx.query<{ exists: boolean }>(
      "SELECT EXISTS (SELECT 1 FROM public.hr_employees WHERE id = $1::uuid) AS exists",
      [id],
    );
    return rows[0]?.exists === true;
  }

  async leaveType(tx: PoolClient, id: string): Promise<{ is_paid: boolean } | null> {
    const { rows } = await tx.query<{ is_paid: boolean }>(
      "SELECT is_paid FROM public.hr_leave_types WHERE id = $1::uuid",
      [id],
    );
    return rows[0] ?? null;
  }
}
