import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { AuthorizationError } from "../../../core/errors/domain-error";
import { ServerSession } from "../../../core/auth/session-context";
import { IdentityRepository } from "../../identity/infrastructure/identity.repository";
import { HrRepository } from "../infrastructure/hr.repository";
import type { HrCapability } from "../dto/hr.dto";

/**
 * HrAuthService — فرض القدرات في الباك إند (ADR-005).
 *
 * لا يُضاف دور HR إلى تعداد app_role (يُستنزف عالمياً). بدلاً من ذلك:
 *  1) الأدوار الافتراضية تمنح القدرة الأساسية.
 *  2) جدول hr_role_grants يمنح قدرات إضافية/مخصّصة.
 *
 * كل فحص يحصل داخل معاملة تحمل هوية المستخدم، فتبقى RLS مطبَّقة.
 */

const ROLE_DEFAULTS: Record<HrCapability, ReadonlyArray<string>> = {
  "hr.employee.view": ["owner", "manager"],
  "hr.employee.manage": ["owner", "manager"],
  "hr.salary.view": ["owner", "manager", "accountant"],
  "hr.salary.manage": ["owner"],
  "hr.attendance.record": ["owner", "manager", "warehouse"],
  "hr.attendance.approve": ["owner", "manager"],
  "hr.leave.request": ["owner", "manager"],
  "hr.leave.approve": ["owner", "manager"],
  "hr.payroll.prepare": ["owner", "accountant"],
  "hr.payroll.approve": ["owner"],
  "hr.payroll.post": ["owner", "accountant"],
  "hr.payroll.pay": ["owner", "accountant"],
  "hr.payroll.reverse": ["owner"],
  "hr.loan.manage": ["owner", "accountant"],
  "hr.termination.manage": ["owner"],
  "hr.settings.manage": ["owner"],
  "hr.reports.view": ["owner", "manager", "accountant"],
};

const ALL_ROLES = ["owner", "manager", "accountant", "cashier", "warehouse"] as const;

@Injectable()
export class HrAuthService {
  constructor(
    private readonly identityRepo: IdentityRepository,
    private readonly hrRepo: HrRepository,
  ) { }

  /** الأدوار الفعلية للمستخدم — تُقرأ عبر has_role (مصدر الحقيقة الوحيد). */
  async roles(tx: PoolClient, userId: string): Promise<string[]> {
    const found: string[] = [];
    for (const role of ALL_ROLES) {
      if (await this.identityRepo.hasRole(tx, userId, role)) found.push(role);
    }
    return found;
  }

  /**
   * هل الجلسة تملك القدرة؟ المالك يملك كل شيء دائماً، ويُحترم حجب الملفات غير النشطة.
   */
  async can(tx: PoolClient, session: ServerSession, capability: HrCapability): Promise<boolean> {
    if (!session.userId) return false;
    const isActive = await this.identityRepo.isProfileActive(tx, session.userId);
    if (!isActive) return false;

    const roleAllowed = ROLE_DEFAULTS[capability];
    for (const role of roleAllowed) {
      if (await this.identityRepo.hasRole(tx, session.userId, role)) return true;
    }

    const grants = await this.hrRepo.grantedCapabilities(tx, session.userId);
    return grants.includes(capability);
  }

  /** يرمي AuthorizationError برسالة عربية واضحة عند الرفض. */
  async assert(tx: PoolClient, session: ServerSession, capability: HrCapability): Promise<void> {
    const allowed = await this.can(tx, session, capability);
    if (!allowed) {
      throw new AuthorizationError("ليست لديك صلاحية لهذا الإجراء في الموارد البشرية.", {
        capability,
      });
    }
  }
}
