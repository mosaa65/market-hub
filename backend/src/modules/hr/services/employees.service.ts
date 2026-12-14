import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { TransactionRunner } from "../../../core/database/transaction-runner";
import { ServerSession } from "../../../core/auth/session-context";
import {
  BusinessRuleError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from "../../../core/errors/domain-error";
import { HrAuthService } from "./hr-auth.service";
import {
  EmployeesRepository,
  type EmployeeRow,
  type ContractRow,
  type ComponentRow,
} from "../infrastructure/employees.repository";
import {
  UpsertEmployeeDto,
  EmployeeListDto,
  UpsertContractDto,
  UpsertComponentDto,
  AssignComponentDto,
} from "../dto/employee.dto";

/** يحذف حقول الراتب من الصف حين لا يملك المستخدم hr.salary.view. */
function stripSalary<T extends Record<string, unknown>>(row: T, canViewSalary: boolean): T {
  if (canViewSalary) return row;
  const copy = { ...row };
  delete copy.basic_salary;
  delete copy.salary_secret;
  delete copy.bank_account;
  delete copy.iban;
  delete copy.amount;
  delete copy.rate;
  return copy;
}

@Injectable()
export class EmployeesService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly repo: EmployeesRepository,
    private readonly hrAuth: HrAuthService,
  ) {}

  /** تسجيل قراءة بيانات الراتب حين يُفعّل الإعداد. */
  private async auditSalaryView(
    tx: PoolClient,
    session: ServerSession,
    entityId: string,
    action: string,
  ): Promise<void> {
    const { rows } = await tx.query<{ audit_salary_views: boolean }>(
      "SELECT audit_salary_views FROM public.hr_settings WHERE id = 1",
    );
    if (!rows[0]?.audit_salary_views) return;
    await tx.query(
      `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
       VALUES ($1::uuid, $2, 'hr_employee', $3::uuid, jsonb_build_object('source', 'hr.api'))`,
      [session.userId, action, entityId],
    );
  }

  /* ============================ الموظفون ============================ */

  async listEmployees(session: ServerSession, filters: EmployeeListDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.employee.view");
      const canViewSalary = await this.hrAuth.can(tx, session, "hr.salary.view");

      const rows = await this.repo.listEmployees(tx, {
        search: filters.search,
        status: filters.status,
        departmentId: filters.department_id,
        branchId: filters.branch_id,
        limit: filters.limit ?? 200,
      });

      return {
        employees: rows.map((r) =>
          stripSalary(r as unknown as Record<string, unknown>, canViewSalary),
        ),
        canViewSalary,
      };
    });
  }

  async getEmployee(session: ServerSession, id: string) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.employee.view");
      const canViewSalary = await this.hrAuth.can(tx, session, "hr.salary.view");
      const employee = await this.repo.getEmployee(tx, id);
      const contracts = await this.repo.listContracts(tx, id);
      const components = await this.repo.listEmployeeComponents(tx, id);

      if (canViewSalary) {
        await this.auditSalaryView(tx, session, id, "hr.salary.viewed");
      }

      return {
        employee: stripSalary(employee as unknown as Record<string, unknown>, canViewSalary),
        contracts: canViewSalary
          ? contracts
          : contracts.map((c) => stripSalary(c as unknown as Record<string, unknown>, false)),
        components: canViewSalary
          ? components
          : components.map((c) => stripSalary(c as unknown as Record<string, unknown>, false)),
        canViewSalary,
      };
    });
  }

  async saveEmployee(session: ServerSession, input: UpsertEmployeeDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.employee.manage");

      if (!input.full_name_ar?.trim()) throw new ValidationError("اسم الموظف مطلوب");
      if (input.termination_date && input.hire_date && input.termination_date < input.hire_date) {
        throw new BusinessRuleError("تاريخ الإنهاء لا يمكن أن يسبق تاريخ التعيين");
      }
      if (input.status === "TERMINATED" && !input.termination_date) {
        throw new BusinessRuleError("الموظف المُنهى يجب أن يحمل تاريخ إنهاء");
      }

      // سرية الراتب: من لا يملك hr.salary.manage لا يغيّر علم السرية.
      const canManageSalary = await this.hrAuth.can(tx, session, "hr.salary.manage");

      if (input.user_id) {
        await this.repo.assertUserLinkFree(tx, input.user_id, input.id);
      }

      let positionId = input.position_id ?? null;
      if (input.position_name !== undefined) {
        const title = input.position_name?.trim() || "";
        positionId = title
          ? await this.repo.resolvePositionByTitle(tx, session.userId, title)
          : null;
      }

      const payload = {
        full_name_ar: input.full_name_ar.trim(),
        full_name_en: input.full_name_en?.trim() || null,
        national_id: input.national_id?.trim() || null,
        birth_date: input.birth_date ?? null,
        gender: input.gender ?? null,
        marital_status: input.marital_status ?? null,
        phone: input.phone?.trim() || null,
        email: input.email?.trim() || null,
        address: input.address?.trim() || null,
        emergency_contact: input.emergency_contact?.trim() || null,
        branch_id: input.branch_id ?? null,
        department_id: input.department_id ?? null,
        position_id: positionId,
        user_id: input.user_id ?? null,
        hire_date: input.hire_date,
        termination_date: input.termination_date ?? null,
        status: input.status ?? "ACTIVE",
        bank_name: input.bank_name?.trim() || null,
        bank_account: input.bank_account?.trim() || null,
        iban: input.iban?.trim() || null,
        salary_secret: canManageSalary ? (input.salary_secret ?? false) : false,
        notes: input.notes?.trim() || null,
      };

      let id: string;
      if (input.id) {
        await this.repo.updateEmployee(tx, input.id, payload);
        id = input.id;
        await tx.query(
          `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
           VALUES ($1::uuid, 'hr.employee.updated', 'hr_employee', $2::uuid, $3::jsonb)`,
          [session.userId, id, JSON.stringify({ status: payload.status })],
        );
      } else {
        const code = await this.repo.nextEmployeeCode(tx);
        id = await this.repo.insertEmployee(tx, session.userId, code, payload);
        await tx.query(
          `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
           VALUES ($1::uuid, 'hr.employee.created', 'hr_employee', $2::uuid, $3::jsonb)`,
          [session.userId, id, JSON.stringify({ employee_code: code })],
        );
      }

      return { ok: true as const, id };
    });
  }

  /* ============================ العقود ============================ */

  async listContracts(session: ServerSession, employeeId: string) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.employee.view");
      const canViewSalary = await this.hrAuth.can(tx, session, "hr.salary.view");
      const contracts = await this.repo.listContracts(tx, employeeId);
      return {
        contracts: canViewSalary
          ? contracts
          : contracts.map((c) => stripSalary(c as unknown as Record<string, unknown>, false)),
        canViewSalary,
      };
    });
  }

  async saveContract(session: ServerSession, input: UpsertContractDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.employee.manage");

      const exists = await this.repo.employeeExists(tx, input.employee_id);
      if (!exists) throw new NotFoundError("employee", input.employee_id);

      if (input.end_date && input.end_date < input.start_date) {
        throw new BusinessRuleError("تاريخ نهاية العقد لا يمكن أن يسبق بدايته");
      }
      if (input.status === "ACTIVE") {
        const already = await this.repo.activeContractExists(tx, input.employee_id, input.id);
        if (already) {
          throw new ConflictError(
            "يوجد عقد نشط لهذا الموظف. أنهِ العقد الحالي أو اجعله مسودة قبل تنشيط عقد جديد.",
          );
        }
      }

      const payload = {
        employee_id: input.employee_id,
        contract_type: input.contract_type,
        status: input.status,
        start_date: input.start_date,
        end_date: input.end_date ?? null,
        probation_end_date: input.probation_end_date ?? null,
        notice_days: input.notice_days ?? null,
        pay_frequency: input.pay_frequency,
        basic_salary: input.basic_salary,
        currency: input.currency,
        weekly_hours: input.weekly_hours ?? null,
        signed_date: input.signed_date ?? null,
        notes: input.notes?.trim() || null,
      };

      let id: string;
      if (input.id) {
        await this.repo.updateContract(tx, input.id, payload);
        id = input.id;
      } else {
        const number = await this.repo.nextContractNumber(tx);
        id = await this.repo.insertContract(tx, session.userId, number, payload);
      }

      await tx.query(
        `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
         VALUES ($1::uuid, 'hr.contract.saved', 'hr_contract', $2::uuid, $3::jsonb)`,
        [
          session.userId,
          id,
          JSON.stringify({ employee_id: payload.employee_id, status: payload.status }),
        ],
      );

      return { ok: true as const, id };
    });
  }

  /* ======================== مكوّنات الراتب ======================== */

  async listComponents(session: ServerSession) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.salary.view");
      return { components: await this.repo.listComponents(tx) };
    });
  }

  async saveComponent(session: ServerSession, input: UpsertComponentDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.settings.manage");

      if (!input.code?.trim()) throw new ValidationError("رمز المكوّن مطلوب");
      if (!input.name_ar?.trim()) throw new ValidationError("اسم المكوّن مطلوب");

      const duplicate = await this.repo.componentCodeExists(tx, input.code.trim(), input.id);
      if (duplicate) throw new ConflictError("رمز المكوّن مستخدم بالفعل");

      // التحقق من كود الحساب قبل الحفظ بدل فشل الترحيل لاحقاً.
      if (input.account_code) {
        const ok = await this.repo.accountExists(tx, input.account_code);
        if (!ok) {
          throw new ValidationError(
            `كود الحساب ${input.account_code} غير موجود أو غير قابل للترحيل`,
          );
        }
      }

      const payload = {
        code: input.code.trim(),
        name_ar: input.name_ar.trim(),
        name_en: input.name_en?.trim() || null,
        type: input.type,
        calc: input.calc,
        rate: input.rate,
        amount: input.amount,
        account_code: input.account_code?.trim() || null,
        is_taxable: input.is_taxable,
        is_statutory: input.is_statutory,
        is_active: input.is_active,
        sort_order: input.sort_order,
        notes: input.notes?.trim() || null,
      };

      let id: string;
      if (input.id) {
        await this.repo.updateComponent(tx, input.id, payload);
        id = input.id;
      } else {
        id = await this.repo.insertComponent(tx, session.userId, payload);
      }
      return { ok: true as const, id };
    });
  }

  async deleteComponent(session: ServerSession, id: string) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.settings.manage");
      const used = await this.repo.componentInUse(tx, id);
      if (used) {
        throw new ConflictError("المكوّن مُسند إلى موظفين. عطّله بدل حذفه للحفاظ على التاريخ.");
      }
      await this.repo.deleteComponent(tx, id);
      return { ok: true as const };
    });
  }

  /* ===================== إسنادات الموظف ===================== */

  async listEmployeeComponents(session: ServerSession, employeeId: string) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.employee.view");
      const canViewSalary = await this.hrAuth.can(tx, session, "hr.salary.view");
      const rows = await this.repo.listEmployeeComponents(tx, employeeId);
      return {
        components: canViewSalary
          ? rows
          : rows.map((r) => stripSalary(r as unknown as Record<string, unknown>, false)),
        canViewSalary,
      };
    });
  }

  async assignComponent(session: ServerSession, input: AssignComponentDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.salary.manage");
      if (input.effective_to && input.effective_to < input.effective_from) {
        throw new BusinessRuleError("تاريخ نهاية السريان لا يمكن أن يسبق بدايته");
      }
      const id = await this.repo.insertEmployeeComponent(tx, session.userId, {
        employee_id: input.employee_id,
        component_id: input.component_id,
        amount: input.amount ?? null,
        rate: input.rate ?? null,
        effective_from: input.effective_from,
        effective_to: input.effective_to ?? null,
        notes: input.notes?.trim() || null,
      });
      return { ok: true as const, id };
    });
  }

  async removeEmployeeComponent(session: ServerSession, id: string) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.salary.manage");
      await this.repo.deleteEmployeeComponent(tx, id);
      return { ok: true as const };
    });
  }
}

export type { EmployeeRow, ContractRow, ComponentRow };
