import { Injectable } from "@nestjs/common";
import { TransactionRunner } from "../../../core/database/transaction-runner";
import { ServerSession } from "../../../core/auth/session-context";
import {
  BusinessRuleError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from "../../../core/errors/domain-error";
import { HrAuthService } from "./hr-auth.service";
import { LeaveRepository } from "../infrastructure/leave.repository";
import {
  UpsertLeaveTypeDto,
  UpsertLeaveBalanceDto,
  RunAccrualDto,
  BalanceListDto,
  UpsertLeaveRequestDto,
  DecideLeaveRequestDto,
  CancelLeaveRequestDto,
  LeaveRequestListDto,
} from "../dto/leave.dto";

/** يحسب عدد الأيام بين تاريخين شاملاً الطرفين. */
function inclusiveDays(start: string, end: string): number {
  const s = Date.parse(`${start}T00:00:00Z`);
  const e = Date.parse(`${end}T00:00:00Z`);
  if (!Number.isFinite(s) || !Number.isFinite(e)) return 0;
  return Math.round((e - s) / 86_400_000) + 1;
}

@Injectable()
export class LeaveService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly repo: LeaveRepository,
    private readonly hrAuth: HrAuthService,
  ) { }

  /* ============================ الأنواع ============================ */

  async listTypes(session: ServerSession) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.leave.request");
      return { types: await this.repo.listTypes(tx) };
    });
  }

  async saveType(session: ServerSession, input: UpsertLeaveTypeDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.settings.manage");

      if (!input.code?.trim()) throw new ValidationError("رمز نوع الإجازة مطلوب");
      if (!input.name_ar?.trim()) throw new ValidationError("اسم نوع الإجازة مطلوب");

      const duplicate = await this.repo.typeCodeExists(tx, input.code.trim(), input.id);
      if (duplicate) throw new ConflictError("رمز نوع الإجازة مستخدم بالفعل");

      const payload = {
        code: input.code.trim(),
        name_ar: input.name_ar.trim(),
        name_en: input.name_en?.trim() || null,
        is_paid: input.is_paid,
        accrual_method: input.accrual_method,
        accrual_days: input.accrual_days,
        max_carry_forward: input.max_carry_forward,
        requires_attachment: input.requires_attachment,
        is_active: input.is_active,
        sort_order: input.sort_order,
        notes: input.notes?.trim() || null,
      };

      let id: string;
      if (input.id) {
        await this.repo.updateType(tx, input.id, payload);
        id = input.id;
      } else {
        id = await this.repo.insertType(tx, session.userId, payload);
      }
      return { ok: true as const, id };
    });
  }

  async deleteType(session: ServerSession, id: string) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.settings.manage");
      const used = await this.repo.typeInUse(tx, id);
      if (used) {
        throw new ConflictError(
          "نوع الإجازة مستخدم في طلبات أو أرصدة. عطّله بدل حذفه للحفاظ على التاريخ.",
        );
      }
      await this.repo.deleteType(tx, id);
      return { ok: true as const };
    });
  }

  /* ============================ الأرصدة ============================ */

  async listBalances(session: ServerSession, filters: BalanceListDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.leave.request");
      const balances = await this.repo.listBalances(tx, {
        year: filters.year,
        employeeId: filters.employee_id,
        leaveTypeId: filters.leave_type_id,
      });
      return { balances };
    });
  }

  async saveBalance(session: ServerSession, input: UpsertLeaveBalanceDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.leave.approve");

      const exists = await this.repo.employeeExists(tx, input.employee_id);
      if (!exists) throw new NotFoundError("employee", input.employee_id);

      const id = await this.repo.upsertBalance(tx, session.userId, {
        employee_id: input.employee_id,
        leave_type_id: input.leave_type_id,
        year: input.year,
        entitled_days: input.entitled_days,
        carried_forward: input.carried_forward,
        notes: input.notes?.trim() || null,
      });
      return { ok: true as const, id };
    });
  }

  /**
   * تشغيل الاستحقاق — idempotent: الفترة تُسجَّل بمفتاح فريد، فإعادة التشغيل
   * لنفس الشهر لا تُضاعف الرصيد (بوابة المرحلة 4).
   */
  async runAccrual(session: ServerSession, input: RunAccrualDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.leave.approve");
      const inserted = await this.repo.runAccrual(
        tx,
        session.userId,
        input.period,
        input.employee_id ?? null,
      );
      await tx.query(
        `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
         VALUES ($1::uuid, 'hr.leave.accrual', 'hr_leave_ledger', NULL, $2::jsonb)`,
        [session.userId, JSON.stringify({ period: input.period, inserted })],
      );
      return { ok: true as const, inserted };
    });
  }

  /* ============================ الطلبات ============================ */

  async listRequests(session: ServerSession, filters: LeaveRequestListDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.leave.request");
      const requests = await this.repo.listRequests(tx, {
        status: filters.status,
        employeeId: filters.employee_id,
        leaveTypeId: filters.leave_type_id,
        from: filters.from,
        to: filters.to,
        limit: filters.limit ?? 200,
      });
      return { requests };
    });
  }

  async saveRequest(session: ServerSession, input: UpsertLeaveRequestDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.leave.request");

      if (input.end_date < input.start_date) {
        throw new ValidationError("تاريخ نهاية الإجازة لا يمكن أن يسبق بدايتها");
      }

      const exists = await this.repo.employeeExists(tx, input.employee_id);
      if (!exists) throw new NotFoundError("employee", input.employee_id);

      const type = await this.repo.leaveType(tx, input.leave_type_id);
      if (!type) throw new NotFoundError("leave_type", input.leave_type_id);

      const days = input.days ?? inclusiveDays(input.start_date, input.end_date);
      if (!Number.isFinite(days) || days <= 0) {
        throw new ValidationError("عدد أيام الإجازة يجب أن يكون أكبر من صفر");
      }

      const overlap = await this.repo.hasOverlap(
        tx,
        input.employee_id,
        input.start_date,
        input.end_date,
        input.id,
      );
      if (overlap) {
        throw new ConflictError("يوجد طلب إجازة آخر متداخل مع هذه الفترة لهذا الموظف");
      }

      const status = input.submit ? "SUBMITTED" : "DRAFT";
      const payload = {
        start_date: input.start_date,
        end_date: input.end_date,
        days,
        reason: input.reason?.trim() || null,
        status,
      };

      let id: string;
      if (input.id) {
        const current = await this.repo.getRequest(tx, input.id);
        if (current.status !== "DRAFT" && current.status !== "REJECTED") {
          throw new ConflictError("لا يمكن تعديل طلب إجازة بعد إرساله أو اعتماده");
        }
        await this.repo.updateRequest(tx, input.id, payload);
        id = input.id;
      } else {
        const number = await this.repo.nextRequestNumber(tx);
        id = await this.repo.insertRequest(tx, session.userId, number, {
          employee_id: input.employee_id,
          leave_type_id: input.leave_type_id,
          ...payload,
        });
      }
      return { ok: true as const, id, days };
    });
  }

  /**
   * الاعتماد:
   *  - يتحقق من كفاية الرصيد (للأنواع غير المدفوعة يُتسامح بالنقص لأنها بلا
   *    رصيد أصلاً).
   *  - يسجّل حركة USAGE سالبة مرة واحدة فقط (فهرس فريد على request_id).
   */
  async decideRequest(session: ServerSession, input: DecideLeaveRequestDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.leave.approve");

      const request = await this.repo.getRequest(tx, input.id);
      if (request.status === "APPROVED" || request.status === "REJECTED") {
        throw new ConflictError("تم اتخاذ قرار على هذا الطلب مسبقاً");
      }
      if (request.status === "CANCELLED") {
        throw new ConflictError("لا يمكن اعتماد طلب ملغى");
      }
      if (!input.approve && !input.reason?.trim()) {
        throw new ValidationError("سبب الرفض مطلوب");
      }

      if (input.approve) {
        const year = Number(request.start_date.slice(0, 4));
        const balance = await this.repo.balanceFor(
          tx,
          request.employee_id,
          request.leave_type_id,
          year,
        );
        const type = await this.repo.leaveType(tx, request.leave_type_id);
        if (type?.is_paid && balance < request.days) {
          throw new BusinessRuleError(
            `الرصيد غير كافٍ: المتاح ${balance.toFixed(2)} يوم والمطلوب ${request.days.toFixed(2)} يوم`,
          );
        }
      }

      await this.repo.decideRequest(
        tx,
        input.id,
        input.approve,
        session.userId,
        input.reason?.trim() || null,
      );

      if (input.approve) {
        const year = Number(request.start_date.slice(0, 4));
        await this.repo.insertUsageLedger(tx, session.userId, {
          employee_id: request.employee_id,
          leave_type_id: request.leave_type_id,
          year,
          period_key: request.start_date.slice(0, 7),
          days: -request.days,
          request_id: request.id,
          entry_type: "USAGE",
        });
      }

      await tx.query(
        `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
         VALUES ($1::uuid, $2, 'hr_leave_request', $3::uuid, $4::jsonb)`,
        [
          session.userId,
          input.approve ? "hr.leave.approved" : "hr.leave.rejected",
          input.id,
          JSON.stringify({ days: request.days, reason: input.reason ?? null }),
        ],
      );

      return { ok: true as const };
    });
  }

  /**
   * الإلغاء: طلب معتمد يُعيد الرصيد بحركة USAGE_REVERSAL موجبة.
   * لا حذف للحركات أبداً.
   */
  async cancelRequest(session: ServerSession, input: CancelLeaveRequestDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.leave.request");

      const request = await this.repo.getRequest(tx, input.id);
      if (request.status === "CANCELLED") {
        throw new ConflictError("الطلب ملغى بالفعل");
      }

      if (request.status === "APPROVED") {
        const year = Number(request.start_date.slice(0, 4));
        const alreadyReversed = await this.repo.reversalExists(tx, request.id);
        if (!alreadyReversed) {
          await this.repo.insertUsageLedger(tx, session.userId, {
            employee_id: request.employee_id,
            leave_type_id: request.leave_type_id,
            year,
            period_key: request.start_date.slice(0, 7),
            days: request.days,
            request_id: request.id,
            entry_type: "USAGE_REVERSAL",
          });
        }
      }

      await this.repo.cancelRequest(tx, input.id, input.reason?.trim() || null);

      await tx.query(
        `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
         VALUES ($1::uuid, 'hr.leave.cancelled', 'hr_leave_request', $2::uuid, $3::jsonb)`,
        [session.userId, input.id, JSON.stringify({ days: request.days })],
      );

      return { ok: true as const };
    });
  }

  async deleteRequest(session: ServerSession, id: string) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.leave.request");
      const request = await this.repo.getRequest(tx, id);
      if (request.status !== "DRAFT" && request.status !== "REJECTED") {
        throw new ConflictError("لا يمكن حذف طلب بعد إرساله. استخدم الإلغاء بدل الحذف.");
      }
      const usage = await this.repo.usageExists(tx, id);
      if (usage) throw new ConflictError("للطلب حركة رصيد مسجلة؛ لا يمكن حذفه");
      await this.repo.deleteRequest(tx, id);
      return { ok: true as const };
    });
  }
}
