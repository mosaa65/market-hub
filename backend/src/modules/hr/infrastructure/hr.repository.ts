import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { NotFoundError } from "../../../core/errors/domain-error";

export interface DepartmentRow {
  id: string;
  code: string | null;
  name_ar: string;
  name_en: string | null;
  parent_id: string | null;
  cost_center_id: string | null;
  cost_center_name: string | null;
  is_active: boolean;
  sort_order: number;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface PositionRow {
  id: string;
  code: string | null;
  title_ar: string;
  title_en: string | null;
  department_id: string | null;
  department_name: string | null;
  grade: string | null;
  default_basic_salary: number | null;
  reports_to_position_id: string | null;
  is_active: boolean;
  sort_order: number;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface HrSettingsRow {
  id: number;
  working_days: number;
  weekend_days: string[];
  overtime_multiplier: number;
  holiday_overtime_multiplier: number;
  proration_basis: "CALENDAR_DAYS" | "WORKING_DAYS";
  allow_owner_self_approval: boolean;
  audit_salary_views: boolean;
  enable_performance: boolean;
  enable_self_service: boolean;
  payslip_template: string | null;
  updated_at: string;
}

/** موحّد لقراءة numeric من pg (يعود كنص) إلى رقم. */
function num(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

@Injectable()
export class HrRepository {
  /* ---------------------------- الإدارات ---------------------------- */

  async listDepartments(tx: PoolClient): Promise<DepartmentRow[]> {
    const { rows } = await tx.query(
      `SELECT d.id, d.code, d.name_ar, d.name_en, d.parent_id, d.cost_center_id,
              c.name AS cost_center_name, d.is_active, d.sort_order, d.notes,
              d.created_at, d.updated_at
         FROM public.hr_departments d
         LEFT JOIN public.expense_cost_centers c ON c.id = d.cost_center_id
        ORDER BY d.sort_order, d.name_ar`,
    );
    return rows.map((r) => ({ ...r, sort_order: num(r.sort_order) ?? 100 }));
  }

  async departmentInUse(tx: PoolClient, id: string): Promise<boolean> {
    const { rows } = await tx.query<{ used: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM public.hr_departments WHERE parent_id = $1::uuid
         UNION ALL
         SELECT 1 FROM public.hr_positions WHERE department_id = $1::uuid
       ) AS used`,
      [id],
    );
    return rows[0]?.used === true;
  }

  /** يمنع إنشاء دورة في الشجرة: هل targetId سليل لـ id؟ */
  async isDescendant(tx: PoolClient, id: string, targetId: string): Promise<boolean> {
    const { rows } = await tx.query<{ is_descendant: boolean }>(
      `WITH RECURSIVE tree AS (
         SELECT id, parent_id FROM public.hr_departments WHERE id = $1::uuid
         UNION ALL
         SELECT d.id, d.parent_id
           FROM public.hr_departments d
           JOIN tree t ON t.parent_id = d.id
       )
       SELECT EXISTS (SELECT 1 FROM tree WHERE id = $2::uuid) AS is_descendant`,
      [id, targetId],
    );
    return rows[0]?.is_descendant === true;
  }

  async insertDepartment(
    tx: PoolClient,
    userId: string,
    input: {
      code: string | null;
      name_ar: string;
      name_en: string | null;
      parent_id: string | null;
      cost_center_id: string | null;
      is_active: boolean;
      sort_order: number;
      notes: string | null;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.hr_departments
         (code, name_ar, name_en, parent_id, cost_center_id, is_active, sort_order, notes, created_by)
       VALUES ($1, $2, $3, $4::uuid, $5::uuid, $6, $7, $8, $9::uuid)
       RETURNING id`,
      [
        input.code,
        input.name_ar,
        input.name_en,
        input.parent_id,
        input.cost_center_id,
        input.is_active,
        input.sort_order,
        input.notes,
        userId,
      ],
    );
    return rows[0].id;
  }

  async updateDepartment(
    tx: PoolClient,
    id: string,
    input: {
      code: string | null;
      name_ar: string;
      name_en: string | null;
      parent_id: string | null;
      cost_center_id: string | null;
      is_active: boolean;
      sort_order: number;
      notes: string | null;
    },
  ): Promise<void> {
    const { rowCount } = await tx.query(
      `UPDATE public.hr_departments
          SET code = $2, name_ar = $3, name_en = $4, parent_id = $5::uuid,
              cost_center_id = $6::uuid, is_active = $7, sort_order = $8,
              notes = $9, updated_at = now()
        WHERE id = $1::uuid`,
      [
        id,
        input.code,
        input.name_ar,
        input.name_en,
        input.parent_id,
        input.cost_center_id,
        input.is_active,
        input.sort_order,
        input.notes,
      ],
    );
    if (rowCount === 0) throw new NotFoundError("department", id);
  }

  async deleteDepartment(tx: PoolClient, id: string): Promise<void> {
    const { rowCount } = await tx.query("DELETE FROM public.hr_departments WHERE id = $1::uuid", [
      id,
    ]);
    if (rowCount === 0) throw new NotFoundError("department", id);
  }

  /* ---------------------------- الوظائف ---------------------------- */

  async listPositions(tx: PoolClient): Promise<PositionRow[]> {
    const { rows } = await tx.query(
      `SELECT p.id, p.code, p.title_ar, p.title_en, p.department_id,
              d.name_ar AS department_name, p.grade, p.default_basic_salary,
              p.reports_to_position_id, p.is_active, p.sort_order, p.notes,
              p.created_at, p.updated_at
         FROM public.hr_positions p
         LEFT JOIN public.hr_departments d ON d.id = p.department_id
        ORDER BY p.sort_order, p.title_ar`,
    );
    return rows.map((r) => ({
      ...r,
      default_basic_salary: num(r.default_basic_salary),
      sort_order: num(r.sort_order) ?? 100,
    }));
  }

  async insertPosition(
    tx: PoolClient,
    userId: string,
    input: {
      code: string | null;
      title_ar: string;
      title_en: string | null;
      department_id: string | null;
      grade: string | null;
      default_basic_salary: number | null;
      reports_to_position_id: string | null;
      is_active: boolean;
      sort_order: number;
      notes: string | null;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.hr_positions
         (code, title_ar, title_en, department_id, grade, default_basic_salary,
          reports_to_position_id, is_active, sort_order, notes, created_by)
       VALUES ($1, $2, $3, $4::uuid, $5, $6, $7::uuid, $8, $9, $10, $11::uuid)
       RETURNING id`,
      [
        input.code,
        input.title_ar,
        input.title_en,
        input.department_id,
        input.grade,
        input.default_basic_salary,
        input.reports_to_position_id,
        input.is_active,
        input.sort_order,
        input.notes,
        userId,
      ],
    );
    return rows[0].id;
  }

  async updatePosition(
    tx: PoolClient,
    id: string,
    input: {
      code: string | null;
      title_ar: string;
      title_en: string | null;
      department_id: string | null;
      grade: string | null;
      default_basic_salary: number | null;
      reports_to_position_id: string | null;
      is_active: boolean;
      sort_order: number;
      notes: string | null;
    },
  ): Promise<void> {
    const { rowCount } = await tx.query(
      `UPDATE public.hr_positions
          SET code = $2, title_ar = $3, title_en = $4, department_id = $5::uuid,
              grade = $6, default_basic_salary = $7, reports_to_position_id = $8::uuid,
              is_active = $9, sort_order = $10, notes = $11, updated_at = now()
        WHERE id = $1::uuid`,
      [
        id,
        input.code,
        input.title_ar,
        input.title_en,
        input.department_id,
        input.grade,
        input.default_basic_salary,
        input.reports_to_position_id,
        input.is_active,
        input.sort_order,
        input.notes,
      ],
    );
    if (rowCount === 0) throw new NotFoundError("position", id);
  }

  async deletePosition(tx: PoolClient, id: string): Promise<void> {
    const { rowCount } = await tx.query("DELETE FROM public.hr_positions WHERE id = $1::uuid", [
      id,
    ]);
    if (rowCount === 0) throw new NotFoundError("position", id);
  }

  /* ---------------------------- الإعدادات ---------------------------- */

  async getSettings(tx: PoolClient): Promise<HrSettingsRow> {
    const { rows } = await tx.query(
      `SELECT id, working_days, weekend_days, overtime_multiplier,
              holiday_overtime_multiplier, proration_basis, allow_owner_self_approval,
              audit_salary_views, enable_performance, enable_self_service,
              payslip_template, updated_at
         FROM public.hr_settings WHERE id = 1`,
    );
    const row = rows[0];
    if (!row) throw new NotFoundError("hr_settings", "1");
    return {
      ...row,
      working_days: num(row.working_days) ?? 26,
      overtime_multiplier: num(row.overtime_multiplier) ?? 1.5,
      holiday_overtime_multiplier: num(row.holiday_overtime_multiplier) ?? 2,
    };
  }

  async updateSettings(
    tx: PoolClient,
    userId: string,
    patch: Record<string, unknown>,
  ): Promise<void> {
    const allowed = [
      "working_days",
      "weekend_days",
      "overtime_multiplier",
      "holiday_overtime_multiplier",
      "proration_basis",
      "allow_owner_self_approval",
      "audit_salary_views",
      "enable_performance",
      "enable_self_service",
      "payslip_template",
    ];
    const columns: string[] = [];
    const values: unknown[] = [];
    for (const key of allowed) {
      if (!(key in patch)) continue;
      values.push(patch[key]);
      columns.push(`${key} = $${values.length}`);
    }
    if (columns.length === 0) return;
    values.push(userId);
    await tx.query(
      `UPDATE public.hr_settings
          SET ${columns.join(", ")}, updated_by = $${values.length}::uuid, updated_at = now()
        WHERE id = 1`,
      values,
    );
  }

  /* ---------------------------- القدرات ---------------------------- */

  async listGrants(
    tx: PoolClient,
  ): Promise<
    Array<{ user_id: string; capability: string; granted_at: string; full_name: string | null }>
  > {
    const { rows } = await tx.query(
      `SELECT g.user_id, g.capability, g.granted_at, p.full_name
         FROM public.hr_role_grants g
         LEFT JOIN public.profiles p ON p.id = g.user_id
        ORDER BY p.full_name NULLS LAST, g.capability`,
    );
    return rows;
  }

  async grantedCapabilities(tx: PoolClient, userId: string): Promise<string[]> {
    const { rows } = await tx.query<{ capability: string }>(
      "SELECT capability FROM public.hr_role_grants WHERE user_id = $1::uuid",
      [userId],
    );
    return rows.map((r) => r.capability);
  }

  async grant(
    tx: PoolClient,
    userId: string,
    capability: string,
    grantedBy: string,
  ): Promise<void> {
    await tx.query(
      `INSERT INTO public.hr_role_grants (user_id, capability, granted_by)
       VALUES ($1::uuid, $2, $3::uuid)
       ON CONFLICT (user_id, capability) DO NOTHING`,
      [userId, capability, grantedBy],
    );
  }

  async revoke(tx: PoolClient, userId: string, capability: string): Promise<void> {
    await tx.query(
      "DELETE FROM public.hr_role_grants WHERE user_id = $1::uuid AND capability = $2",
      [userId, capability],
    );
  }
}
