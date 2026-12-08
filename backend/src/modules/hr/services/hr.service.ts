import { Injectable } from "@nestjs/common";
import { TransactionRunner } from "../../../core/database/transaction-runner";
import { ServerSession } from "../../../core/auth/session-context";
import { BusinessRuleError, ConflictError, ValidationError } from "../../../core/errors/domain-error";
import { HrRepository } from "../infrastructure/hr.repository";
import { HrAuthService } from "./hr-auth.service";
import {
  UpsertDepartmentDto,
  UpsertPositionDto,
  UpdateHrSettingsDto,
} from "../dto/hr.dto";

@Injectable()
export class HrService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly hrRepo: HrRepository,
    private readonly hrAuth: HrAuthService,
  ) { }

  /* ============================ الإدارات ============================ */

  async listDepartments(session: ServerSession) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.employee.view");
      return this.hrRepo.listDepartments(tx);
    });
  }

  async saveDepartment(session: ServerSession, input: UpsertDepartmentDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.employee.manage");

      const nameAr = input.name_ar.trim();
      if (!nameAr) throw new ValidationError("اسم الإدارة مطلوب");

      const parentId = input.parent_id ?? null;
      if (input.id && parentId) {
        if (parentId === input.id) {
          throw new BusinessRuleError("لا يمكن أن تكون الإدارة أباً لنفسها");
        }
        const cycles = await this.hrRepo.isDescendant(tx, input.id, parentId);
        if (cycles) {
          throw new BusinessRuleError("لا يمكن نقل الإدارة تحت إحدى إداراتها الفرعية");
        }
      }

      const payload = {
        code: input.code?.trim() || null,
        name_ar: nameAr,
        name_en: input.name_en?.trim() || null,
        parent_id: parentId,
        cost_center_id: input.cost_center_id ?? null,
        is_active: input.is_active ?? true,
        sort_order: input.sort_order ?? 100,
        notes: input.notes?.trim() || null,
      };

      let id: string;
      if (input.id) {
        await this.hrRepo.updateDepartment(tx, input.id, payload);
        id = input.id;
      } else {
        id = await this.hrRepo.insertDepartment(tx, session.userId, payload);
      }
      return { ok: true as const, id };
    });
  }

  async deleteDepartment(session: ServerSession, id: string) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.employee.manage");
      const inUse = await this.hrRepo.departmentInUse(tx, id);
      if (inUse) {
        throw new ConflictError(
          "لا يمكن حذف إدارة مرتبطة بإدارات فرعية أو وظائف. عطّلها أو انقل مكوّناتها أولاً.",
        );
      }
      await this.hrRepo.deleteDepartment(tx, id);
      return { ok: true as const };
    });
  }

  /* ============================ الوظائف ============================ */

  async listPositions(session: ServerSession) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.employee.view");
      return this.hrRepo.listPositions(tx);
    });
  }

  async savePosition(session: ServerSession, input: UpsertPositionDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.employee.manage");

      const titleAr = input.title_ar.trim();
      if (!titleAr) throw new ValidationError("اسم الوظيفة مطلوب");
      if (input.reports_to_position_id && input.id && input.reports_to_position_id === input.id) {
        throw new BusinessRuleError("لا يمكن أن تكون الوظيفة مسؤولة عن نفسها");
      }

      const payload = {
        code: input.code?.trim() || null,
        title_ar: titleAr,
        title_en: input.title_en?.trim() || null,
        department_id: input.department_id ?? null,
        grade: input.grade?.trim() || null,
        default_basic_salary: input.default_basic_salary ?? null,
        reports_to_position_id: input.reports_to_position_id ?? null,
        is_active: input.is_active ?? true,
        sort_order: input.sort_order ?? 100,
        notes: input.notes?.trim() || null,
      };

      let id: string;
      if (input.id) {
        await this.hrRepo.updatePosition(tx, input.id, payload);
        id = input.id;
      } else {
        id = await this.hrRepo.insertPosition(tx, session.userId, payload);
      }
      return { ok: true as const, id };
    });
  }

  async deletePosition(session: ServerSession, id: string) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.employee.manage");
      await this.hrRepo.deletePosition(tx, id);
      return { ok: true as const };
    });
  }

  /* ============================ الإعدادات ============================ */

  async getSettings(session: ServerSession) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.employee.view");
      return this.hrRepo.getSettings(tx);
    });
  }

  async updateSettings(session: ServerSession, input: UpdateHrSettingsDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.settings.manage");
      await this.hrRepo.updateSettings(tx, session.userId, input as Record<string, unknown>);
      return this.hrRepo.getSettings(tx);
    });
  }

  /* ============================ القدرات ============================ */

  async listGrants(session: ServerSession) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.settings.manage");
      return this.hrRepo.listGrants(tx);
    });
  }

  async grantCapability(session: ServerSession, userId: string, capability: string) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.settings.manage");
      await this.hrRepo.grant(tx, userId, capability, session.userId);
      return { ok: true as const };
    });
  }

  async revokeCapability(session: ServerSession, userId: string, capability: string) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.settings.manage");
      await this.hrRepo.revoke(tx, userId, capability);
      return { ok: true as const };
    });
  }
}
