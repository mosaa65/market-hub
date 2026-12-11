import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { NotFoundError } from "../../../core/errors/domain-error";
import type { AttendanceRowInput } from "../dto/attendance.dto";

function num(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export interface ShiftRow {
  id: string;
  code: string;
  name_ar: string;
  name_en: string | null;
  start_time: string;
  end_time: string;
  break_minutes: number;
  grace_minutes: number;
  cross_midnight: boolean;
  is_active: boolean;
  notes: string | null;
}

export interface ShiftAssignmentRow {
  id: string;
  employee_id: string;
  employee_code: string | null;
  employee_name: string;
  shift_id: string;
  shift_name: string;
  effective_from: string;
  effective_to: string | null;
  notes: string | null;
}

export interface HolidayRow {
  id: string;
  holiday_date: string;
  name_ar: string;
  name_en: string | null;
  branch_id: string | null;
  branch_name: string | null;
  is_paid: boolean;
  notes: string | null;
}

export interface AttendanceDayRow {
  id: string;
  employee_id: string;
  employee_code: string | null;
  employee_name: string;
  department_id: string | null;
  department_name: string | null;
  work_date: string;
  shift_id: string | null;
  shift_name: string | null;
  status: string;
  source: string;
  check_in: string | null;
  check_out: string | null;
  worked_minutes: number;
  late_minutes: number;
  early_minutes: number;
  overtime_minutes: number;
  notes: string | null;
}

export interface OvertimeRow {
  id: string;
  employee_id: string;
  employee_code: string | null;
  employee_name: string;
  work_date: string;
  minutes: number;
  multiplier: number;
  status: string;
  reason: string | null;
  approved_by: string | null;
  approved_at: string | null;
}

@Injectable()
export class AttendanceRepository {
  /* ---------------------------- الورديات ---------------------------- */

  async listShifts(tx: PoolClient): Promise<ShiftRow[]> {
    const { rows } = await tx.query(
      `SELECT id, code, name_ar, name_en, to_char(start_time, 'HH24:MI') AS start_time,
              to_char(end_time, 'HH24:MI') AS end_time, break_minutes, grace_minutes,
              cross_midnight, is_active, notes
         FROM public.hr_shift_templates
        ORDER BY is_active DESC, start_time`,
    );
    return rows.map((r) => ({
      ...r,
      break_minutes: num(r.break_minutes) ?? 0,
      grace_minutes: num(r.grace_minutes) ?? 0,
    }));
  }

  async insertShift(
    tx: PoolClient,
    userId: string,
    input: {
      code: string;
      name_ar: string;
      name_en: string | null;
      start_time: string;
      end_time: string;
      break_minutes: number;
      grace_minutes: number;
      cross_midnight: boolean;
      is_active: boolean;
      notes: string | null;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.hr_shift_templates
         (code, name_ar, name_en, start_time, end_time, break_minutes, grace_minutes,
          cross_midnight, is_active, notes, created_by)
       VALUES ($1, $2, $3, $4::time, $5::time, $6, $7, $8, $9, $10, $11::uuid)
       RETURNING id`,
      [
        input.code,
        input.name_ar,
        input.name_en,
        input.start_time,
        input.end_time,
        input.break_minutes,
        input.grace_minutes,
        input.cross_midnight,
        input.is_active,
        input.notes,
        userId,
      ],
    );
    return rows[0].id;
  }

  async updateShift(
    tx: PoolClient,
    id: string,
    input: {
      code: string;
      name_ar: string;
      name_en: string | null;
      start_time: string;
      end_time: string;
      break_minutes: number;
      grace_minutes: number;
      cross_midnight: boolean;
      is_active: boolean;
      notes: string | null;
    },
  ): Promise<void> {
    const { rowCount } = await tx.query(
      `UPDATE public.hr_shift_templates
          SET code = $2, name_ar = $3, name_en = $4, start_time = $5::time,
              end_time = $6::time, break_minutes = $7, grace_minutes = $8,
              cross_midnight = $9, is_active = $10, notes = $11, updated_at = now()
        WHERE id = $1::uuid`,
      [
        id,
        input.code,
        input.name_ar,
        input.name_en,
        input.start_time,
        input.end_time,
        input.break_minutes,
        input.grace_minutes,
        input.cross_midnight,
        input.is_active,
        input.notes,
      ],
    );
    if (rowCount === 0) throw new NotFoundError("shift", id);
  }

  async shiftCodeExists(tx: PoolClient, code: string, exceptId?: string): Promise<boolean> {
    const { rows } = await tx.query<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM public.hr_shift_templates WHERE code = $1
           AND ($2::uuid IS NULL OR id <> $2::uuid)
       ) AS exists`,
      [code, exceptId ?? null],
    );
    return rows[0]?.exists === true;
  }

  async shiftInUse(tx: PoolClient, id: string): Promise<boolean> {
    const { rows } = await tx.query<{ used: boolean }>(
      "SELECT EXISTS (SELECT 1 FROM public.hr_shift_assignments WHERE shift_id = $1::uuid) AS used",
      [id],
    );
    return rows[0]?.used === true;
  }

  async deleteShift(tx: PoolClient, id: string): Promise<void> {
    const { rowCount } = await tx.query(
      "DELETE FROM public.hr_shift_templates WHERE id = $1::uuid",
      [id],
    );
    if (rowCount === 0) throw new NotFoundError("shift", id);
  }

  /* ------------------------ إسناد الورديات ------------------------ */

  async listShiftAssignments(
    tx: PoolClient,
    filters: { employeeId?: string; shiftId?: string; activeOn?: string },
  ): Promise<ShiftAssignmentRow[]> {
    const { rows } = await tx.query(
      `SELECT a.id, a.employee_id, e.employee_code, e.full_name_ar AS employee_name,
              a.shift_id, s.name_ar AS shift_name,
              a.effective_from::text AS effective_from, a.effective_to::text AS effective_to,
              a.notes
         FROM public.hr_shift_assignments a
         JOIN public.hr_employees e ON e.id = a.employee_id
         JOIN public.hr_shift_templates s ON s.id = a.shift_id
        WHERE ($1::uuid IS NULL OR a.employee_id = $1::uuid)
          AND ($2::uuid IS NULL OR a.shift_id = $2::uuid)
          AND ($3::date IS NULL
               OR (a.effective_from <= $3::date
                   AND (a.effective_to IS NULL OR a.effective_to >= $3::date)))
        ORDER BY a.effective_from DESC, e.full_name_ar
        LIMIT 1000`,
      [filters.employeeId ?? null, filters.shiftId ?? null, filters.activeOn ?? null],
    );
    return rows as ShiftAssignmentRow[];
  }

  /** يمنع تراكب فترتين لنفس الموظف (نفس منطق BR-R6 للعقود). */
  async shiftAssignmentOverlaps(
    tx: PoolClient,
    input: { employeeId: string; effectiveFrom: string; effectiveTo: string | null },
  ): Promise<boolean> {
    const { rows } = await tx.query<{ overlaps: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM public.hr_shift_assignments
          WHERE employee_id = $1::uuid
            AND effective_from <= COALESCE($3::date, 'infinity'::date)
            AND COALESCE(effective_to, 'infinity'::date) >= $2::date
       ) AS overlaps`,
      [input.employeeId, input.effectiveFrom, input.effectiveTo],
    );
    return rows[0]?.overlaps === true;
  }

  async insertShiftAssignment(
    tx: PoolClient,
    userId: string,
    input: {
      employee_id: string;
      shift_id: string;
      effective_from: string;
      effective_to: string | null;
      notes: string | null;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.hr_shift_assignments
         (employee_id, shift_id, effective_from, effective_to, notes, created_by)
       VALUES ($1::uuid, $2::uuid, $3::date, $4::date, $5, $6::uuid)
       RETURNING id`,
      [
        input.employee_id,
        input.shift_id,
        input.effective_from,
        input.effective_to,
        input.notes,
        userId,
      ],
    );
    return rows[0].id;
  }

  async deleteShiftAssignment(tx: PoolClient, id: string): Promise<void> {
    const { rowCount } = await tx.query(
      "DELETE FROM public.hr_shift_assignments WHERE id = $1::uuid",
      [id],
    );
    if (rowCount === 0) throw new NotFoundError("shift_assignment", id);
  }

  /** آخر وردية سارية لموظف في تاريخ معيّن — يستخدمها محرك الرواتب عند لزومها. */
  async shiftForEmployeeOn(
    tx: PoolClient,
    employeeId: string,
    onDate: string,
  ): Promise<string | null> {
    const { rows } = await tx.query<{ shift_id: string }>(
      `SELECT shift_id FROM public.hr_shift_assignments
        WHERE employee_id = $1::uuid
          AND effective_from <= $2::date
          AND (effective_to IS NULL OR effective_to >= $2::date)
        ORDER BY effective_from DESC
        LIMIT 1`,
      [employeeId, onDate],
    );
    return rows[0]?.shift_id ?? null;
  }

  /* ---------------------------- العطلات ---------------------------- */

  async listHolidays(tx: PoolClient, year?: number): Promise<HolidayRow[]> {
    const { rows } = await tx.query(
      `SELECT h.id, h.holiday_date, h.name_ar, h.name_en, h.branch_id,
              w.name_ar AS branch_name, h.is_paid, h.notes
         FROM public.hr_holidays h
         LEFT JOIN public.warehouses w ON w.id = h.branch_id
        WHERE ($1::int IS NULL OR EXTRACT(YEAR FROM h.holiday_date) = $1::int)
        ORDER BY h.holiday_date DESC`,
      [year ?? null],
    );
    return rows;
  }

  async insertHoliday(
    tx: PoolClient,
    userId: string,
    input: {
      holiday_date: string;
      name_ar: string;
      name_en: string | null;
      branch_id: string | null;
      is_paid: boolean;
      notes: string | null;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.hr_holidays
         (holiday_date, name_ar, name_en, branch_id, is_paid, notes, created_by)
       VALUES ($1::date, $2, $3, $4::uuid, $5, $6, $7::uuid)
       RETURNING id`,
      [
        input.holiday_date,
        input.name_ar,
        input.name_en,
        input.branch_id,
        input.is_paid,
        input.notes,
        userId,
      ],
    );
    return rows[0].id;
  }

  async updateHoliday(
    tx: PoolClient,
    id: string,
    input: {
      holiday_date: string;
      name_ar: string;
      name_en: string | null;
      branch_id: string | null;
      is_paid: boolean;
      notes: string | null;
    },
  ): Promise<void> {
    const { rowCount } = await tx.query(
      `UPDATE public.hr_holidays
          SET holiday_date = $2::date, name_ar = $3, name_en = $4, branch_id = $5::uuid,
              is_paid = $6, notes = $7
        WHERE id = $1::uuid`,
      [
        id,
        input.holiday_date,
        input.name_ar,
        input.name_en,
        input.branch_id,
        input.is_paid,
        input.notes,
      ],
    );
    if (rowCount === 0) throw new NotFoundError("holiday", id);
  }

  async deleteHoliday(tx: PoolClient, id: string): Promise<void> {
    const { rowCount } = await tx.query("DELETE FROM public.hr_holidays WHERE id = $1::uuid", [id]);
    if (rowCount === 0) throw new NotFoundError("holiday", id);
  }

  async holidayOnDate(tx: PoolClient, date: string): Promise<boolean> {
    const { rows } = await tx.query<{ exists: boolean }>(
      "SELECT EXISTS (SELECT 1 FROM public.hr_holidays WHERE holiday_date = $1::date) AS exists",
      [date],
    );
    return rows[0]?.exists === true;
  }

  /* ---------------------------- الحضور ---------------------------- */

  async listAttendance(
    tx: PoolClient,
    filters: {
      from: string;
      to: string;
      employeeId?: string;
      departmentId?: string;
      status?: string;
      limit: number;
    },
  ): Promise<AttendanceDayRow[]> {
    const where: string[] = ["a.work_date BETWEEN $1::date AND $2::date"];
    const values: unknown[] = [filters.from, filters.to];

    if (filters.employeeId) {
      values.push(filters.employeeId);
      where.push(`a.employee_id = $${values.length}::uuid`);
    }
    if (filters.departmentId) {
      values.push(filters.departmentId);
      where.push(`e.department_id = $${values.length}::uuid`);
    }
    if (filters.status) {
      values.push(filters.status);
      where.push(`a.status = $${values.length}::public.hr_attendance_status`);
    }

    values.push(filters.limit);
    const { rows } = await tx.query(
      `SELECT a.id, a.employee_id, e.employee_code, e.full_name_ar AS employee_name,
              e.department_id, d.name_ar AS department_name, a.work_date, a.shift_id,
              s.name_ar AS shift_name, a.status::text AS status, a.source::text AS source,
              to_char(a.check_in, 'HH24:MI') AS check_in,
              to_char(a.check_out, 'HH24:MI') AS check_out,
              a.worked_minutes, a.late_minutes, a.early_minutes, a.overtime_minutes, a.notes
         FROM public.hr_attendance_days a
         JOIN public.hr_employees e ON e.id = a.employee_id
         LEFT JOIN public.hr_departments d ON d.id = e.department_id
         LEFT JOIN public.hr_shift_templates s ON s.id = a.shift_id
        WHERE ${where.join(" AND ")}
        ORDER BY a.work_date DESC, e.full_name_ar
        LIMIT $${values.length}`,
      values,
    );
    return rows.map((r) => ({
      ...r,
      worked_minutes: num(r.worked_minutes) ?? 0,
      late_minutes: num(r.late_minutes) ?? 0,
      early_minutes: num(r.early_minutes) ?? 0,
      overtime_minutes: num(r.overtime_minutes) ?? 0,
    }));
  }

  /**
   * Upsert جماعي داخل معاملة واحدة — القيد الفريد (employee_id, work_date)
   * يجعل الاستيراد idempotent.
   */
  async upsertAttendanceRows(
    tx: PoolClient,
    userId: string,
    rows: AttendanceRowInput[],
    source: "MANUAL" | "IMPORT" = "MANUAL",
  ): Promise<number> {
    let affected = 0;
    for (const row of rows) {
      const { rowCount } = await tx.query(
        `INSERT INTO public.hr_attendance_days
           (employee_id, work_date, shift_id, status, check_in, check_out,
            worked_minutes, late_minutes, early_minutes, overtime_minutes, notes, created_by, source)
         VALUES ($1::uuid, $2::date, $3::uuid, $4::public.hr_attendance_status,
                 $5::time, $6::time, $7, $8, $9, $10, $11, $12::uuid, $13::public.hr_attendance_source)
         ON CONFLICT (employee_id, work_date) DO UPDATE SET
           shift_id = EXCLUDED.shift_id,
           status = EXCLUDED.status,
           check_in = EXCLUDED.check_in,
           check_out = EXCLUDED.check_out,
           worked_minutes = EXCLUDED.worked_minutes,
           late_minutes = EXCLUDED.late_minutes,
           early_minutes = EXCLUDED.early_minutes,
           overtime_minutes = EXCLUDED.overtime_minutes,
           notes = EXCLUDED.notes,
           source = EXCLUDED.source,
           updated_at = now()`,
        [
          row.employee_id,
          row.work_date,
          row.shift_id ?? null,
          row.status,
          row.check_in ?? null,
          row.check_out ?? null,
          row.worked_minutes,
          row.late_minutes,
          row.early_minutes,
          row.overtime_minutes,
          row.notes ?? null,
          userId,
          source,
        ],
      );
      affected += rowCount ?? 0;
    }
    return affected;
  }

  /** يبحث عن موظف برمز الموظف (لاستيراد الحضور). */
  async employeeIdByCode(tx: PoolClient, code: string): Promise<string | null> {
    const { rows } = await tx.query<{ id: string }>(
      "SELECT id FROM public.hr_employees WHERE employee_code = $1 LIMIT 1",
      [code],
    );
    return rows[0]?.id ?? null;
  }

  async deleteAttendanceDay(tx: PoolClient, employeeId: string, workDate: string): Promise<void> {
    await tx.query(
      "DELETE FROM public.hr_attendance_days WHERE employee_id = $1::uuid AND work_date = $2::date",
      [employeeId, workDate],
    );
  }

  /* ---------------------------- الوقت الإضافي ---------------------------- */

  async listOvertime(
    tx: PoolClient,
    filters: { from?: string; to?: string; status?: string; limit: number },
  ): Promise<OvertimeRow[]> {
    const where: string[] = ["1=1"];
    const values: unknown[] = [];

    if (filters.from) {
      values.push(filters.from);
      where.push(`o.work_date >= $${values.length}::date`);
    }
    if (filters.to) {
      values.push(filters.to);
      where.push(`o.work_date <= $${values.length}::date`);
    }
    if (filters.status) {
      values.push(filters.status);
      where.push(`o.status = $${values.length}::public.hr_overtime_status`);
    }
    values.push(filters.limit);

    const { rows } = await tx.query(
      `SELECT o.id, o.employee_id, e.employee_code, e.full_name_ar AS employee_name,
              o.work_date, o.minutes, o.multiplier, o.status::text AS status,
              o.reason, o.approved_by, o.approved_at
         FROM public.hr_overtime_requests o
         JOIN public.hr_employees e ON e.id = o.employee_id
        WHERE ${where.join(" AND ")}
        ORDER BY o.work_date DESC
        LIMIT $${values.length}`,
      values,
    );
    return rows.map((r) => ({ ...r, multiplier: num(r.multiplier) ?? 1.5 }));
  }

  async insertOvertime(
    tx: PoolClient,
    userId: string,
    input: {
      employee_id: string;
      work_date: string;
      minutes: number;
      multiplier: number;
      reason: string | null;
      status: string;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.hr_overtime_requests
         (employee_id, work_date, minutes, multiplier, status, reason, created_by)
       VALUES ($1::uuid, $2::date, $3, $4, $5::public.hr_overtime_status, $6, $7::uuid)
       RETURNING id`,
      [
        input.employee_id,
        input.work_date,
        input.minutes,
        input.multiplier,
        input.status,
        input.reason,
        userId,
      ],
    );
    return rows[0].id;
  }

  async updateOvertime(
    tx: PoolClient,
    id: string,
    input: { minutes: number; multiplier: number; reason: string | null; status: string },
  ): Promise<void> {
    const { rowCount } = await tx.query(
      `UPDATE public.hr_overtime_requests
          SET minutes = $2, multiplier = $3, reason = $4,
              status = $5::public.hr_overtime_status, updated_at = now()
        WHERE id = $1::uuid`,
      [id, input.minutes, input.multiplier, input.reason, input.status],
    );
    if (rowCount === 0) throw new NotFoundError("overtime_request", id);
  }

  async getOvertimeStatus(tx: PoolClient, id: string): Promise<string | null> {
    const { rows } = await tx.query<{ status: string }>(
      "SELECT status::text AS status FROM public.hr_overtime_requests WHERE id = $1::uuid",
      [id],
    );
    return rows[0]?.status ?? null;
  }

  async decideOvertime(
    tx: PoolClient,
    id: string,
    approve: boolean,
    userId: string,
    reason: string | null,
  ): Promise<void> {
    const { rowCount } = await tx.query(
      `UPDATE public.hr_overtime_requests
          SET status = $2::public.hr_overtime_status,
              approved_by = CASE WHEN $2 = 'APPROVED' THEN $3::uuid ELSE NULL END,
              approved_at = CASE WHEN $2 = 'APPROVED' THEN now() ELSE NULL END,
              reason = COALESCE($4, reason),
              updated_at = now()
        WHERE id = $1::uuid`,
      [id, approve ? "APPROVED" : "REJECTED", userId, reason],
    );
    if (rowCount === 0) throw new NotFoundError("overtime_request", id);
  }

  async deleteOvertime(tx: PoolClient, id: string): Promise<void> {
    await tx.query("DELETE FROM public.hr_overtime_requests WHERE id = $1::uuid", [id]);
  }
}
