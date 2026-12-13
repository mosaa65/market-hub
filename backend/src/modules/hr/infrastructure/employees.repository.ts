import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { ConflictError, NotFoundError } from "../../../core/errors/domain-error";

function num(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export interface EmployeeRow {
  id: string;
  employee_code: string | null;
  full_name_ar: string;
  full_name_en: string | null;
  national_id: string | null;
  birth_date: string | null;
  gender: string | null;
  marital_status: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  emergency_contact: string | null;
  branch_id: string | null;
  branch_name: string | null;
  department_id: string | null;
  department_name: string | null;
  position_id: string | null;
  position_name: string | null;
  user_id: string | null;
  hire_date: string;
  termination_date: string | null;
  status: string;
  bank_name: string | null;
  bank_account: string | null;
  iban: string | null;
  salary_secret: boolean;
  basic_salary?: number | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface ContractRow {
  id: string;
  employee_id: string;
  contract_number: string | null;
  contract_type: string;
  status: string;
  start_date: string;
  end_date: string | null;
  probation_end_date: string | null;
  notice_days: number | null;
  pay_frequency: string;
  basic_salary: number;
  currency: string;
  weekly_hours: number | null;
  signed_date: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface ComponentRow {
  id: string;
  code: string;
  name_ar: string;
  name_en: string | null;
  type: string;
  calc: string;
  rate: number;
  amount: number;
  account_code: string | null;
  is_taxable: boolean;
  is_statutory: boolean;
  is_active: boolean;
  sort_order: number;
  notes: string | null;
}

export interface EmployeeComponentRow {
  id: string;
  employee_id: string;
  component_id: string;
  component_code: string;
  component_name_ar: string;
  component_type: string;
  amount: number | null;
  rate: number | null;
  effective_from: string;
  effective_to: string | null;
  notes: string | null;
}

const EMPLOYEE_SELECT = `
  SELECT e.id, e.employee_code, e.full_name_ar, e.full_name_en, e.national_id,
         e.birth_date, e.gender, e.marital_status, e.phone, e.email, e.address,
         e.emergency_contact, e.branch_id, w.name_ar AS branch_name,
         e.department_id, d.name_ar AS department_name,
         e.position_id, p.title_ar AS position_name,
         e.user_id, e.hire_date, e.termination_date, e.status::text AS status,
         e.bank_name, e.bank_account, e.iban, e.salary_secret, e.notes,
         ac.basic_salary::float8 AS basic_salary,
         e.created_at, e.updated_at
    FROM public.hr_employees e
    LEFT JOIN public.warehouses w ON w.id = e.branch_id
    LEFT JOIN public.hr_departments d ON d.id = e.department_id
    LEFT JOIN public.hr_positions p ON p.id = e.position_id
    LEFT JOIN LATERAL (
      SELECT c.basic_salary
        FROM public.hr_employee_contracts c
       WHERE c.employee_id = e.id AND c.status = 'ACTIVE'::public.hr_contract_status
       ORDER BY c.start_date DESC
       LIMIT 1
    ) ac ON true
`;

@Injectable()
export class EmployeesRepository {
  /* ---------------------------- الموظفون ---------------------------- */

  async nextEmployeeCode(tx: PoolClient): Promise<string> {
    const { rows } = await tx.query<{ max_num: string | null }>(
      `SELECT MAX(NULLIF(regexp_replace(employee_code, '\\D', '', 'g'), '')::bigint)::text AS max_num
         FROM public.hr_employees
        WHERE employee_code IS NOT NULL`,
    );
    const next = Number(rows[0]?.max_num ?? 0) + 1;
    return `EMP-${String(next).padStart(4, "0")}`;
  }

  async listEmployees(
    tx: PoolClient,
    filters: {
      search?: string;
      status?: string;
      departmentId?: string;
      branchId?: string;
      limit: number;
    },
  ): Promise<EmployeeRow[]> {
    const where: string[] = [];
    const values: unknown[] = [];

    if (filters.search) {
      values.push(`%${filters.search}%`);
      const p = `$${values.length}`;
      where.push(
        `(e.full_name_ar ILIKE ${p} OR coalesce(e.full_name_en, '') ILIKE ${p} OR coalesce(e.employee_code, '') ILIKE ${p} OR coalesce(e.national_id, '') ILIKE ${p} OR coalesce(p.title_ar, '') ILIKE ${p})`,
      );
    }
    if (filters.status) {
      values.push(filters.status);
      where.push(`e.status = $${values.length}::public.hr_employment_status`);
    }
    if (filters.departmentId) {
      values.push(filters.departmentId);
      where.push(`e.department_id = $${values.length}::uuid`);
    }
    if (filters.branchId) {
      values.push(filters.branchId);
      where.push(`e.branch_id = $${values.length}::uuid`);
    }

    values.push(filters.limit);
    const { rows } = await tx.query(
      `${EMPLOYEE_SELECT}
       ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY e.status = 'ACTIVE' DESC, e.full_name_ar
       LIMIT $${values.length}`,
      values,
    );
    return rows;
  }

  async getEmployee(tx: PoolClient, id: string): Promise<EmployeeRow> {
    const { rows } = await tx.query(`${EMPLOYEE_SELECT} WHERE e.id = $1::uuid`, [id]);
    if (!rows[0]) throw new NotFoundError("employee", id);
    return rows[0];
  }

  async insertEmployee(
    tx: PoolClient,
    userId: string,
    code: string,
    input: EmployeePayload,
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.hr_employees
         (employee_code, full_name_ar, full_name_en, national_id, birth_date, gender,
          marital_status, phone, email, address, emergency_contact, branch_id,
          department_id, position_id, user_id, hire_date, termination_date, status,
          bank_name, bank_account, iban, salary_secret, notes, created_by)
       VALUES ($1, $2, $3, $4, $5::date, $6, $7, $8, $9, $10, $11, $12::uuid,
               $13::uuid, $14::uuid, $15::uuid, $16::date, $17::date,
               $18::public.hr_employment_status, $19, $20, $21, $22, $23, $24::uuid)
       RETURNING id`,
      [
        code,
        input.full_name_ar,
        input.full_name_en,
        input.national_id,
        input.birth_date,
        input.gender,
        input.marital_status,
        input.phone,
        input.email,
        input.address,
        input.emergency_contact,
        input.branch_id,
        input.department_id,
        input.position_id,
        input.user_id,
        input.hire_date,
        input.termination_date,
        input.status,
        input.bank_name,
        input.bank_account,
        input.iban,
        input.salary_secret,
        input.notes,
        userId,
      ],
    );
    return rows[0].id;
  }

  async updateEmployee(tx: PoolClient, id: string, input: EmployeePayload): Promise<void> {
    const { rowCount } = await tx.query(
      `UPDATE public.hr_employees
          SET full_name_ar = $2, full_name_en = $3, national_id = $4, birth_date = $5::date,
              gender = $6, marital_status = $7, phone = $8, email = $9, address = $10,
              emergency_contact = $11, branch_id = $12::uuid, department_id = $13::uuid,
              position_id = $14::uuid, user_id = $15::uuid, hire_date = $16::date,
              termination_date = $17::date, status = $18::public.hr_employment_status,
              bank_name = $19, bank_account = $20, iban = $21, salary_secret = $22,
              notes = $23, updated_at = now()
        WHERE id = $1::uuid`,
      [
        id,
        input.full_name_ar,
        input.full_name_en,
        input.national_id,
        input.birth_date,
        input.gender,
        input.marital_status,
        input.phone,
        input.email,
        input.address,
        input.emergency_contact,
        input.branch_id,
        input.department_id,
        input.position_id,
        input.user_id,
        input.hire_date,
        input.termination_date,
        input.status,
        input.bank_name,
        input.bank_account,
        input.iban,
        input.salary_secret,
        input.notes,
      ],
    );
    if (rowCount === 0) throw new NotFoundError("employee", id);
  }

  async resolvePositionByTitle(tx: PoolClient, userId: string, titleAr: string): Promise<string> {
    const clean = titleAr.trim();
    const { rows: found } = await tx.query<{ id: string }>(
      `SELECT id
         FROM public.hr_positions
        WHERE LOWER(BTRIM(title_ar)) = LOWER($1)
        ORDER BY is_active DESC, created_at ASC
        LIMIT 1`,
      [clean],
    );
    if (found[0]?.id) return found[0].id;
    const { rows: created } = await tx.query<{ id: string }>(
      `INSERT INTO public.hr_positions (title_ar, is_active, created_by)
       VALUES ($1, true, $2::uuid)
       RETURNING id`,
      [clean, userId],
    );
    return created[0].id;
  }

  async nextContractNumber(tx: PoolClient): Promise<string> {
    const { rows } = await tx.query<{ max_num: string | null }>(
      `SELECT MAX(NULLIF(regexp_replace(contract_number, '\\D', '', 'g'), '')::bigint)::text AS max_num
         FROM public.hr_employee_contracts
        WHERE contract_number IS NOT NULL`,
    );
    const next = Number(rows[0]?.max_num ?? 0) + 1;
    return `CTR-${String(next).padStart(4, "0")}`;
  }

  /* ---------------------------- العقود ---------------------------- */

  async listContracts(tx: PoolClient, employeeId: string): Promise<ContractRow[]> {
    const { rows } = await tx.query(
      `SELECT id, employee_id, contract_number, contract_type::text AS contract_type,
              status::text AS status, start_date, end_date, probation_end_date,
              notice_days, pay_frequency, basic_salary, currency, weekly_hours,
              signed_date, notes, created_at, updated_at
         FROM public.hr_employee_contracts
        WHERE employee_id = $1::uuid
        ORDER BY start_date DESC`,
      [employeeId],
    );
    return rows.map((r) => ({
      ...r,
      basic_salary: num(r.basic_salary) ?? 0,
      weekly_hours: num(r.weekly_hours),
    }));
  }

  async activeContractExists(
    tx: PoolClient,
    employeeId: string,
    exceptId?: string,
  ): Promise<boolean> {
    const { rows } = await tx.query<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM public.hr_employee_contracts
          WHERE employee_id = $1::uuid AND status = 'ACTIVE'
            AND ($2::uuid IS NULL OR id <> $2::uuid)
       ) AS exists`,
      [employeeId, exceptId ?? null],
    );
    return rows[0]?.exists === true;
  }

  async insertContract(
    tx: PoolClient,
    userId: string,
    number: string,
    input: ContractPayload,
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.hr_employee_contracts
         (employee_id, contract_number, contract_type, status, start_date, end_date,
          probation_end_date, notice_days, pay_frequency, basic_salary, currency,
          weekly_hours, signed_date, notes, created_by)
       VALUES ($1::uuid, $2, $3::public.hr_contract_type, $4::public.hr_contract_status,
               $5::date, $6::date, $7::date, $8, $9, $10, $11, $12, $13::date, $14, $15::uuid)
       RETURNING id`,
      [
        input.employee_id,
        number,
        input.contract_type,
        input.status,
        input.start_date,
        input.end_date,
        input.probation_end_date,
        input.notice_days,
        input.pay_frequency,
        input.basic_salary,
        input.currency,
        input.weekly_hours,
        input.signed_date,
        input.notes,
        userId,
      ],
    );
    return rows[0].id;
  }

  async updateContract(tx: PoolClient, id: string, input: ContractPayload): Promise<void> {
    const { rowCount } = await tx.query(
      `UPDATE public.hr_employee_contracts
          SET contract_type = $2::public.hr_contract_type,
              status = $3::public.hr_contract_status, start_date = $4::date,
              end_date = $5::date, probation_end_date = $6::date, notice_days = $7,
              pay_frequency = $8, basic_salary = $9, currency = $10, weekly_hours = $11,
              signed_date = $12::date, notes = $13, updated_at = now()
        WHERE id = $1::uuid`,
      [
        id,
        input.contract_type,
        input.status,
        input.start_date,
        input.end_date,
        input.probation_end_date,
        input.notice_days,
        input.pay_frequency,
        input.basic_salary,
        input.currency,
        input.weekly_hours,
        input.signed_date,
        input.notes,
      ],
    );
    if (rowCount === 0) throw new NotFoundError("contract", id);
  }

  /* ---------------------------- المكوّنات ---------------------------- */

  async listComponents(tx: PoolClient): Promise<ComponentRow[]> {
    const { rows } = await tx.query(
      `SELECT id, code, name_ar, name_en, type::text AS type, calc::text AS calc,
              rate, amount, account_code, is_taxable, is_statutory, is_active,
              sort_order, notes
         FROM public.hr_salary_components
        ORDER BY type, sort_order, code`,
    );
    return rows.map((r) => ({
      ...r,
      rate: num(r.rate) ?? 0,
      amount: num(r.amount) ?? 0,
      sort_order: num(r.sort_order) ?? 100,
    }));
  }

  async componentCodeExists(tx: PoolClient, code: string, exceptId?: string): Promise<boolean> {
    const { rows } = await tx.query<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM public.hr_salary_components
          WHERE code = $1 AND ($2::uuid IS NULL OR id <> $2::uuid)
       ) AS exists`,
      [code, exceptId ?? null],
    );
    return rows[0]?.exists === true;
  }

  async accountExists(tx: PoolClient, code: string): Promise<boolean> {
    const { rows } = await tx.query<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM public.accounts
          WHERE code = $1 AND is_active AND is_postable
       ) AS exists`,
      [code],
    );
    return rows[0]?.exists === true;
  }

  async insertComponent(tx: PoolClient, userId: string, input: ComponentPayload): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.hr_salary_components
         (code, name_ar, name_en, type, calc, rate, amount, account_code,
          is_taxable, is_statutory, is_active, sort_order, notes, created_by)
       VALUES ($1, $2, $3, $4::public.hr_component_type, $5::public.hr_component_calc,
               $6, $7, $8, $9, $10, $11, $12, $13, $14::uuid)
       RETURNING id`,
      [
        input.code,
        input.name_ar,
        input.name_en,
        input.type,
        input.calc,
        input.rate,
        input.amount,
        input.account_code,
        input.is_taxable,
        input.is_statutory,
        input.is_active,
        input.sort_order,
        input.notes,
        userId,
      ],
    );
    return rows[0].id;
  }

  async updateComponent(tx: PoolClient, id: string, input: ComponentPayload): Promise<void> {
    const { rowCount } = await tx.query(
      `UPDATE public.hr_salary_components
          SET code = $2, name_ar = $3, name_en = $4,
              type = $5::public.hr_component_type, calc = $6::public.hr_component_calc,
              rate = $7, amount = $8, account_code = $9, is_taxable = $10,
              is_statutory = $11, is_active = $12, sort_order = $13, notes = $14,
              updated_at = now()
        WHERE id = $1::uuid`,
      [
        id,
        input.code,
        input.name_ar,
        input.name_en,
        input.type,
        input.calc,
        input.rate,
        input.amount,
        input.account_code,
        input.is_taxable,
        input.is_statutory,
        input.is_active,
        input.sort_order,
        input.notes,
      ],
    );
    if (rowCount === 0) throw new NotFoundError("component", id);
  }

  async componentInUse(tx: PoolClient, id: string): Promise<boolean> {
    const { rows } = await tx.query<{ used: boolean }>(
      "SELECT EXISTS (SELECT 1 FROM public.hr_employee_components WHERE component_id = $1::uuid) AS used",
      [id],
    );
    return rows[0]?.used === true;
  }

  async deleteComponent(tx: PoolClient, id: string): Promise<void> {
    const { rowCount } = await tx.query(
      "DELETE FROM public.hr_salary_components WHERE id = $1::uuid",
      [id],
    );
    if (rowCount === 0) throw new NotFoundError("component", id);
  }

  /* ------------------------- إسنادات الموظف ------------------------- */

  async listEmployeeComponents(
    tx: PoolClient,
    employeeId: string,
  ): Promise<EmployeeComponentRow[]> {
    const { rows } = await tx.query(
      `SELECT ec.id, ec.employee_id, ec.component_id, c.code AS component_code,
              c.name_ar AS component_name_ar, c.type::text AS component_type,
              ec.amount, ec.rate, ec.effective_from, ec.effective_to, ec.notes
         FROM public.hr_employee_components ec
         JOIN public.hr_salary_components c ON c.id = ec.component_id
        WHERE ec.employee_id = $1::uuid
        ORDER BY ec.effective_from DESC, c.sort_order`,
      [employeeId],
    );
    return rows.map((r) => ({ ...r, amount: num(r.amount), rate: num(r.rate) }));
  }

  async insertEmployeeComponent(
    tx: PoolClient,
    userId: string,
    input: AssignPayload,
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.hr_employee_components
         (employee_id, component_id, amount, rate, effective_from, effective_to, notes, created_by)
       VALUES ($1::uuid, $2::uuid, $3, $4, $5::date, $6::date, $7, $8::uuid)
       RETURNING id`,
      [
        input.employee_id,
        input.component_id,
        input.amount,
        input.rate,
        input.effective_from,
        input.effective_to,
        input.notes,
        userId,
      ],
    );
    return rows[0].id;
  }

  async deleteEmployeeComponent(tx: PoolClient, id: string): Promise<void> {
    const { rowCount } = await tx.query(
      "DELETE FROM public.hr_employee_components WHERE id = $1::uuid",
      [id],
    );
    if (rowCount === 0) throw new NotFoundError("employee_component", id);
  }

  async employeeExists(tx: PoolClient, id: string): Promise<boolean> {
    const { rows } = await tx.query<{ exists: boolean }>(
      "SELECT EXISTS (SELECT 1 FROM public.hr_employees WHERE id = $1::uuid) AS exists",
      [id],
    );
    return rows[0]?.exists === true;
  }

  async assertUserLinkFree(
    tx: PoolClient,
    userId: string,
    exceptEmployeeId?: string,
  ): Promise<void> {
    const { rows } = await tx.query<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM public.hr_employees
          WHERE user_id = $1::uuid AND ($2::uuid IS NULL OR id <> $2::uuid)
       ) AS exists`,
      [userId, exceptEmployeeId ?? null],
    );
    if (rows[0]?.exists) {
      throw new ConflictError("هذا المستخدم مرتبط بموظف آخر بالفعل.");
    }
  }
}

export interface EmployeePayload {
  full_name_ar: string;
  full_name_en: string | null;
  national_id: string | null;
  birth_date: string | null;
  gender: string | null;
  marital_status: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  emergency_contact: string | null;
  branch_id: string | null;
  department_id: string | null;
  position_id: string | null;
  user_id: string | null;
  hire_date: string;
  termination_date: string | null;
  status: string;
  bank_name: string | null;
  bank_account: string | null;
  iban: string | null;
  salary_secret: boolean;
  basic_salary?: number | null;
  notes: string | null;
}

export interface ContractPayload {
  employee_id: string;
  contract_type: string;
  status: string;
  start_date: string;
  end_date: string | null;
  probation_end_date: string | null;
  notice_days: number | null;
  pay_frequency: string;
  basic_salary: number;
  currency: string;
  weekly_hours: number | null;
  signed_date: string | null;
  notes: string | null;
}

export interface ComponentPayload {
  code: string;
  name_ar: string;
  name_en: string | null;
  type: string;
  calc: string;
  rate: number;
  amount: number;
  account_code: string | null;
  is_taxable: boolean;
  is_statutory: boolean;
  is_active: boolean;
  sort_order: number;
  notes: string | null;
}

export interface AssignPayload {
  employee_id: string;
  component_id: string;
  amount: number | null;
  rate: number | null;
  effective_from: string;
  effective_to: string | null;
  notes: string | null;
}
