import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { NotFoundError } from "../../../core/errors/domain-error";

function num(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export interface DocumentTypeRow {
  id: string;
  code: string;
  name_ar: string;
  name_en: string | null;
  requires_expiry: boolean;
  is_active: boolean;
  sort_order: number;
}

export interface EmployeeDocumentRow {
  id: string;
  employee_id: string;
  employee_code: string | null;
  employee_name: string;
  document_type_id: string;
  document_type_name: string;
  document_number: string | null;
  issued_date: string | null;
  expiry_date: string | null;
  days_to_expiry: number | null;
  file_path: string | null;
  notes: string | null;
}

export interface EmployeeAssetRow {
  id: string;
  employee_id: string;
  employee_code: string | null;
  employee_name: string;
  fixed_asset_id: string | null;
  asset_name: string;
  asset_code: string | null;
  assigned_date: string;
  returned_date: string | null;
  status: string;
  value: number | null;
  notes: string | null;
}

@Injectable()
export class DocumentsAssetsRepository {
  /* ------------------------------ أنواع المستندات ------------------------------ */

  async listTypes(tx: PoolClient): Promise<DocumentTypeRow[]> {
    const { rows } = await tx.query(
      `SELECT id, code, name_ar, name_en, requires_expiry, is_active, sort_order
         FROM public.hr_document_types
        ORDER BY sort_order, code`,
    );
    return rows as DocumentTypeRow[];
  }

  async upsertType(
    tx: PoolClient,
    input: {
      id?: string;
      code: string;
      name_ar: string;
      name_en: string | null;
      requires_expiry: boolean;
      is_active: boolean;
      sort_order: number;
    },
  ): Promise<string> {
    if (input.id) {
      const { rowCount } = await tx.query(
        `UPDATE public.hr_document_types
            SET code = $2, name_ar = $3, name_en = $4, requires_expiry = $5,
                is_active = $6, sort_order = $7
          WHERE id = $1::uuid`,
        [
          input.id,
          input.code,
          input.name_ar,
          input.name_en,
          input.requires_expiry,
          input.is_active,
          input.sort_order,
        ],
      );
      if (rowCount === 0) throw new NotFoundError("hr_document_type", input.id);
      return input.id;
    }
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.hr_document_types (code, name_ar, name_en, requires_expiry, is_active, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id`,
      [
        input.code,
        input.name_ar,
        input.name_en,
        input.requires_expiry,
        input.is_active,
        input.sort_order,
      ],
    );
    return rows[0].id;
  }

  async typeInUse(tx: PoolClient, id: string): Promise<boolean> {
    const { rows } = await tx.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM public.hr_employee_documents WHERE document_type_id = $1::uuid`,
      [id],
    );
    return Number(rows[0]?.n ?? 0) > 0;
  }

  /* ------------------------------ مستندات الموظفين ------------------------------ */

  async listDocuments(
    tx: PoolClient,
    filters: {
      employeeId?: string;
      documentTypeId?: string;
      expiringWithinDays?: number;
      limit: number;
    },
  ): Promise<EmployeeDocumentRow[]> {
    const where: string[] = ["1=1"];
    const values: unknown[] = [];
    if (filters.employeeId) {
      values.push(filters.employeeId);
      where.push(`d.employee_id = $${values.length}::uuid`);
    }
    if (filters.documentTypeId) {
      values.push(filters.documentTypeId);
      where.push(`d.document_type_id = $${values.length}::uuid`);
    }
    if (filters.expiringWithinDays !== undefined) {
      values.push(filters.expiringWithinDays);
      where.push(
        `d.expiry_date IS NOT NULL AND d.expiry_date <= (CURRENT_DATE + ($${values.length} || ' days')::interval)`,
      );
    }
    values.push(filters.limit);

    const { rows } = await tx.query(
      `SELECT d.id, d.employee_id, e.employee_code, e.full_name_ar AS employee_name,
              d.document_type_id, t.name_ar AS document_type_name, d.document_number,
              d.issued_date::text, d.expiry_date::text,
              CASE WHEN d.expiry_date IS NOT NULL THEN (d.expiry_date - CURRENT_DATE) END AS days_to_expiry,
              d.file_path, d.notes
         FROM public.hr_employee_documents d
         JOIN public.hr_employees e ON e.id = d.employee_id
         JOIN public.hr_document_types t ON t.id = d.document_type_id
        WHERE ${where.join(" AND ")}
        ORDER BY d.expiry_date NULLS LAST, e.full_name_ar
        LIMIT $${values.length}`,
      values,
    );
    return rows.map((r) => ({
      ...(r as unknown as EmployeeDocumentRow),
      days_to_expiry: num(r.days_to_expiry),
    }));
  }

  async upsertDocument(
    tx: PoolClient,
    userId: string,
    input: {
      id?: string;
      employee_id: string;
      document_type_id: string;
      document_number: string | null;
      issued_date: string | null;
      expiry_date: string | null;
      file_path: string | null;
      notes: string | null;
    },
  ): Promise<string> {
    if (input.id) {
      const { rowCount } = await tx.query(
        `UPDATE public.hr_employee_documents
            SET employee_id = $2::uuid, document_type_id = $3::uuid, document_number = $4,
                issued_date = $5::date, expiry_date = $6::date, file_path = $7, notes = $8,
                updated_at = now()
          WHERE id = $1::uuid`,
        [
          input.id,
          input.employee_id,
          input.document_type_id,
          input.document_number,
          input.issued_date,
          input.expiry_date,
          input.file_path,
          input.notes,
        ],
      );
      if (rowCount === 0) throw new NotFoundError("hr_employee_document", input.id);
      return input.id;
    }
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.hr_employee_documents
         (employee_id, document_type_id, document_number, issued_date, expiry_date, file_path, notes, created_by)
       VALUES ($1::uuid, $2::uuid, $3, $4::date, $5::date, $6, $7, $8::uuid)
       RETURNING id`,
      [
        input.employee_id,
        input.document_type_id,
        input.document_number,
        input.issued_date,
        input.expiry_date,
        input.file_path,
        input.notes,
        userId,
      ],
    );
    return rows[0].id;
  }

  async deleteDocument(tx: PoolClient, id: string): Promise<void> {
    const { rowCount } = await tx.query(
      `DELETE FROM public.hr_employee_documents WHERE id = $1::uuid`,
      [id],
    );
    if (rowCount === 0) throw new NotFoundError("hr_employee_document", id);
  }

  /* ---------------------------------- العهد ---------------------------------- */

  async listAssets(
    tx: PoolClient,
    filters: { employeeId?: string; status?: string; limit: number },
  ): Promise<EmployeeAssetRow[]> {
    const where: string[] = ["1=1"];
    const values: unknown[] = [];
    if (filters.employeeId) {
      values.push(filters.employeeId);
      where.push(`a.employee_id = $${values.length}::uuid`);
    }
    if (filters.status) {
      values.push(filters.status);
      where.push(`a.status = $${values.length}::public.hr_asset_status`);
    }
    values.push(filters.limit);

    const { rows } = await tx.query(
      `SELECT a.id, a.employee_id, e.employee_code, e.full_name_ar AS employee_name,
              a.fixed_asset_id, a.asset_name, a.asset_code, a.assigned_date::text,
              a.returned_date::text, a.status::text AS status, a.value::text, a.notes
         FROM public.hr_employee_assets a
         JOIN public.hr_employees e ON e.id = a.employee_id
        WHERE ${where.join(" AND ")}
        ORDER BY a.status, a.assigned_date DESC
        LIMIT $${values.length}`,
      values,
    );
    return rows.map((r) => ({ ...(r as unknown as EmployeeAssetRow), value: num(r.value) }));
  }

  async upsertAsset(
    tx: PoolClient,
    userId: string,
    input: {
      id?: string;
      employee_id: string;
      fixed_asset_id: string | null;
      asset_name: string;
      asset_code: string | null;
      assigned_date: string;
      value: number | null;
      notes: string | null;
    },
  ): Promise<string> {
    if (input.id) {
      const { rowCount } = await tx.query(
        `UPDATE public.hr_employee_assets
            SET employee_id = $2::uuid, fixed_asset_id = $3::uuid, asset_name = $4, asset_code = $5,
                assigned_date = $6::date, value = $7, notes = $8, updated_at = now()
          WHERE id = $1::uuid`,
        [
          input.id,
          input.employee_id,
          input.fixed_asset_id,
          input.asset_name,
          input.asset_code,
          input.assigned_date,
          input.value,
          input.notes,
        ],
      );
      if (rowCount === 0) throw new NotFoundError("hr_employee_asset", input.id);
      return input.id;
    }
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.hr_employee_assets
         (employee_id, fixed_asset_id, asset_name, asset_code, assigned_date, value, notes, created_by)
       VALUES ($1::uuid, $2::uuid, $3, $4, $5::date, $6, $7, $8::uuid)
       RETURNING id`,
      [
        input.employee_id,
        input.fixed_asset_id,
        input.asset_name,
        input.asset_code,
        input.assigned_date,
        input.value,
        input.notes,
        userId,
      ],
    );
    return rows[0].id;
  }

  async returnAsset(
    tx: PoolClient,
    id: string,
    input: { returned_date: string; status: string; notes: string | null },
  ): Promise<void> {
    const { rowCount } = await tx.query(
      `UPDATE public.hr_employee_assets
          SET status = $2::public.hr_asset_status, returned_date = $3::date,
              notes = COALESCE($4, notes), updated_at = now()
        WHERE id = $1::uuid AND status = 'ASSIGNED'`,
      [id, input.status, input.returned_date, input.notes],
    );
    if (rowCount === 0) throw new NotFoundError("hr_employee_asset", id);
  }

  /** العهد غير المُرجعة لموظف (تمنع المخالصة). */
  async outstandingAssets(tx: PoolClient, employeeId: string): Promise<number> {
    const { rows } = await tx.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM public.hr_employee_assets
        WHERE employee_id = $1::uuid AND status = 'ASSIGNED'`,
      [employeeId],
    );
    return Number(rows[0]?.n ?? 0);
  }
}
