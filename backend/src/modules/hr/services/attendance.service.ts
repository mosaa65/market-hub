import { Injectable } from "@nestjs/common";
import { TransactionRunner } from "../../../core/database/transaction-runner";
import { ServerSession } from "../../../core/auth/session-context";
import {
  BusinessRuleError,
  ConflictError,
  ValidationError,
} from "../../../core/errors/domain-error";
import { HrAuthService } from "./hr-auth.service";
import { AttendanceRepository } from "../infrastructure/attendance.repository";
import {
  UpsertShiftDto,
  AssignShiftDto,
  UpsertHolidayDto,
  AttendanceListDto,
  SaveAttendanceDto,
  ImportAttendanceDto,
  UpsertOvertimeDto,
  DecideOvertimeDto,
} from "../dto/attendance.dto";

type AttendanceInput = SaveAttendanceDto["rows"][number];

@Injectable()
export class AttendanceService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly repo: AttendanceRepository,
    private readonly hrAuth: HrAuthService,
  ) {}

  /* ============================ الورديات ============================ */

  async listShifts(session: ServerSession) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.attendance.record");
      return { shifts: await this.repo.listShifts(tx) };
    });
  }

  async saveShift(session: ServerSession, input: UpsertShiftDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.attendance.approve");

      if (!input.code?.trim()) throw new ValidationError("رمز الوردية مطلوب");
      if (!input.name_ar?.trim()) throw new ValidationError("اسم الوردية مطلوب");

      const duplicate = await this.repo.shiftCodeExists(tx, input.code.trim(), input.id);
      if (duplicate) throw new ConflictError("رمز الوردية مستخدم بالفعل");

      const payload = {
        code: input.code.trim(),
        name_ar: input.name_ar.trim(),
        name_en: input.name_en?.trim() || null,
        start_time: input.start_time,
        end_time: input.end_time,
        break_minutes: input.break_minutes,
        grace_minutes: input.grace_minutes,
        cross_midnight: input.cross_midnight,
        is_active: input.is_active,
        notes: input.notes?.trim() || null,
      };

      let id: string;
      if (input.id) {
        await this.repo.updateShift(tx, input.id, payload);
        id = input.id;
      } else {
        id = await this.repo.insertShift(tx, session.userId, payload);
      }
      return { ok: true as const, id };
    });
  }

  async deleteShift(session: ServerSession, id: string) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.attendance.approve");
      const used = await this.repo.shiftInUse(tx, id);
      if (used) {
        throw new ConflictError("الوردية مُسندة إلى موظفين. عطّلها بدل حذفها.");
      }
      await this.repo.deleteShift(tx, id);
      return { ok: true as const };
    });
  }

  /* ============================ إسناد الورديات ============================ */

  async listShiftAssignments(
    session: ServerSession,
    filters: { employee_id?: string; shift_id?: string; active_on?: string },
  ) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.attendance.record");
      const rows = await this.repo.listShiftAssignments(tx, {
        employeeId: filters.employee_id,
        shiftId: filters.shift_id,
        activeOn: filters.active_on,
      });
      return { assignments: rows };
    });
  }

  async assignShift(session: ServerSession, input: AssignShiftDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.attendance.approve");

      if (input.effective_to && input.effective_to < input.effective_from) {
        throw new ValidationError("تاريخ نهاية الإسناد لا يمكن أن يسبق بدايته");
      }

      const overlaps = await this.repo.shiftAssignmentOverlaps(tx, {
        employeeId: input.employee_id,
        effectiveFrom: input.effective_from,
        effectiveTo: input.effective_to ?? null,
      });
      if (overlaps) {
        throw new ConflictError("يوجد إسناد وردية آخر يتقاطع مع الفترة المحددة لهذا الموظف");
      }

      const id = await this.repo.insertShiftAssignment(tx, session.userId, {
        employee_id: input.employee_id,
        shift_id: input.shift_id,
        effective_from: input.effective_from,
        effective_to: input.effective_to ?? null,
        notes: input.notes?.trim() || null,
      });

      await tx.query(
        `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
         VALUES ($1::uuid, 'hr.shift.assigned', 'hr_shift_assignment', $2::uuid, $3::jsonb)`,
        [
          session.userId,
          id,
          JSON.stringify({
            employee_id: input.employee_id,
            shift_id: input.shift_id,
            from: input.effective_from,
            to: input.effective_to ?? null,
          }),
        ],
      );

      return { ok: true as const, id };
    });
  }

  async deleteShiftAssignment(session: ServerSession, id: string) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.attendance.approve");
      await this.repo.deleteShiftAssignment(tx, id);
      return { ok: true as const };
    });
  }

  /* ============================ العطلات ============================ */

  async listHolidays(session: ServerSession, year?: number) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.attendance.record");
      return { holidays: await this.repo.listHolidays(tx, year) };
    });
  }

  async saveHoliday(session: ServerSession, input: UpsertHolidayDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.attendance.approve");
      if (!input.name_ar?.trim()) throw new ValidationError("اسم العطلة مطلوب");

      const payload = {
        holiday_date: input.holiday_date,
        name_ar: input.name_ar.trim(),
        name_en: input.name_en?.trim() || null,
        branch_id: input.branch_id ?? null,
        is_paid: input.is_paid,
        notes: input.notes?.trim() || null,
      };

      let id: string;
      if (input.id) {
        await this.repo.updateHoliday(tx, input.id, payload);
        id = input.id;
      } else {
        id = await this.repo.insertHoliday(tx, session.userId, payload);
      }
      return { ok: true as const, id };
    });
  }

  async deleteHoliday(session: ServerSession, id: string) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.attendance.approve");
      await this.repo.deleteHoliday(tx, id);
      return { ok: true as const };
    });
  }

  /* ============================ الحضور ============================ */

  async listAttendance(session: ServerSession, filters: AttendanceListDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.attendance.record");
      if (filters.from > filters.to) {
        throw new ValidationError("تاريخ البداية يجب أن يسبق تاريخ النهاية");
      }
      const days = await this.repo.listAttendance(tx, {
        from: filters.from,
        to: filters.to,
        employeeId: filters.employee_id,
        departmentId: filters.department_id,
        status: filters.status,
        limit: filters.limit ?? 1000,
      });
      return { days };
    });
  }

  /**
   * الحفظ الجماعي: صفوف متعددة في معاملة واحدة.
   * لا يُسمح بتعديل حضور يوم عطلة رسمية إلى "حاضر" بلا سبب موثّق — يُترك
   * للمستخدم بقرار صريح عبر تغيير الحالة، مع تسجيل المصدر MANUAL.
   */
  async saveAttendance(session: ServerSession, input: SaveAttendanceDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.attendance.record");

      for (const row of input.rows) {
        if (row.status === "PRESENT" && row.worked_minutes === 0) {
          throw new BusinessRuleError(
            `سطر ${row.work_date}: الحضور بحاجة إلى دقائق عمل أكبر من صفر`,
          );
        }
        if (row.check_in && row.check_out && row.worked_minutes === 0) {
          throw new BusinessRuleError(`سطر ${row.work_date}: يوجد دخول وخروج بلا دقائق عمل محتسبة`);
        }
      }

      const affected = await this.repo.upsertAttendanceRows(tx, session.userId, input.rows);

      await tx.query(
        `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
         VALUES ($1::uuid, 'hr.attendance.saved', 'hr_attendance', NULL, $2::jsonb)`,
        [
          session.userId,
          JSON.stringify({ rows: input.rows.length, affected, from: input.rows[0]?.work_date }),
        ],
      );

      return { ok: true as const, affected };
    });
  }

  /* ============================ استيراد الحضور ============================ */

  /**
   * استيراد دفعة حضور (صنف CSV في الواجهة). يعيد ملخص الاستيراد وأسباب فشل كل صف:
   *   - employee_code غير موجود
   *   - الحالة غير منطقية (حضور بصفر دقائق)
   * لا يفشل الطلب كلّه بسبب صفّ واحد غير صالح (متطلب التصدير الجماعي).
   */
  async importAttendance(session: ServerSession, input: ImportAttendanceDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.attendance.record");

      const valid: AttendanceInput[] = [];
      const errors: Array<{
        row: number;
        employee_code: string;
        work_date: string;
        reason: string;
      }> = [];
      const seen = new Set<string>();
      const codeCache = new Map<string, string | null>();

      for (let i = 0; i < input.rows.length; i++) {
        const r = input.rows[i];
        const line = i + 2; // +1 للعنوان، +1 لأن الصفوف تبدأ من 1
        const key = `${r.employee_code}::${r.work_date}`;
        if (seen.has(key)) {
          errors.push({
            row: line,
            employee_code: r.employee_code,
            work_date: r.work_date,
            reason: "صف مكرر لنفس الموظف والتاريخ",
          });
          continue;
        }
        seen.add(key);

        let employeeId = codeCache.get(r.employee_code);
        if (employeeId === undefined) {
          employeeId = await this.repo.employeeIdByCode(tx, r.employee_code);
          codeCache.set(r.employee_code, employeeId);
        }
        if (!employeeId) {
          errors.push({
            row: line,
            employee_code: r.employee_code,
            work_date: r.work_date,
            reason: "رمز الموظف غير موجود",
          });
          continue;
        }

        const worked = r.worked_minutes ?? 0;
        if (r.status === "PRESENT" && worked === 0) {
          errors.push({
            row: line,
            employee_code: r.employee_code,
            work_date: r.work_date,
            reason: "حالة حاضر بدون دقائق عمل",
          });
          continue;
        }

        valid.push({
          employee_id: employeeId,
          work_date: r.work_date,
          status: r.status,
          check_in: r.check_in ?? null,
          check_out: r.check_out ?? null,
          worked_minutes: worked,
          late_minutes: r.late_minutes ?? 0,
          early_minutes: r.early_minutes ?? 0,
          overtime_minutes: r.overtime_minutes ?? 0,
          notes: r.notes ?? null,
        });
      }

      const affected = valid.length
        ? await this.repo.upsertAttendanceRows(tx, session.userId, valid, "IMPORT")
        : 0;

      await tx.query(
        `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
         VALUES ($1::uuid, 'hr.attendance.imported', 'hr_attendance', NULL, $2::jsonb)`,
        [
          session.userId,
          JSON.stringify({ total: input.rows.length, imported: affected, failed: errors.length }),
        ],
      );

      return {
        ok: true as const,
        total: input.rows.length,
        imported: affected,
        failed: errors.length,
        errors: errors.slice(0, 200),
      };
    });
  }

  /* ============================ الوقت الإضافي ============================ */

  async listOvertime(
    session: ServerSession,
    filters: { from?: string; to?: string; status?: string },
  ) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.attendance.record");
      const rows = await this.repo.listOvertime(tx, { ...filters, limit: 500 });
      return { requests: rows };
    });
  }

  async saveOvertime(session: ServerSession, input: UpsertOvertimeDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.attendance.record");

      const status = input.submit ? "SUBMITTED" : "DRAFT";
      const payload = {
        minutes: input.minutes,
        multiplier: input.multiplier,
        reason: input.reason?.trim() || null,
        status,
      };

      let id: string;
      if (input.id) {
        const current = await this.repo.getOvertimeStatus(tx, input.id);
        if (current === "APPROVED" || current === "REJECTED") {
          throw new ConflictError("لا يمكن تعديل طلب وقت إضافي تم اعتماده أو رفضه");
        }
        await this.repo.updateOvertime(tx, input.id, payload);
        id = input.id;
      } else {
        id = await this.repo.insertOvertime(tx, session.userId, {
          employee_id: input.employee_id,
          work_date: input.work_date,
          minutes: input.minutes,
          multiplier: input.multiplier,
          reason: payload.reason,
          status,
        });
      }
      return { ok: true as const, id };
    });
  }

  async decideOvertime(session: ServerSession, input: DecideOvertimeDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.attendance.approve");

      const current = await this.repo.getOvertimeStatus(tx, input.id);
      if (!current) throw new ConflictError("طلب الوقت الإضافي غير موجود");
      if (current === "APPROVED" || current === "REJECTED") {
        throw new ConflictError("تم اتخاذ قرار على هذا الطلب مسبقاً");
      }
      if (!input.approve && !input.reason?.trim()) {
        throw new ValidationError("سبب الرفض مطلوب");
      }

      await this.repo.decideOvertime(
        tx,
        input.id,
        input.approve,
        session.userId,
        input.reason?.trim() || null,
      );

      await tx.query(
        `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
         VALUES ($1::uuid, $2, 'hr_overtime_request', $3::uuid, $4::jsonb)`,
        [
          session.userId,
          input.approve ? "hr.overtime.approved" : "hr.overtime.rejected",
          input.id,
          JSON.stringify({ reason: input.reason ?? null }),
        ],
      );

      return { ok: true as const };
    });
  }

  async deleteOvertime(session: ServerSession, id: string) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.attendance.record");
      const current = await this.repo.getOvertimeStatus(tx, id);
      if (current === "APPROVED") {
        throw new ConflictError("لا يمكن حذف طلب وقت إضافي معتمد");
      }
      await this.repo.deleteOvertime(tx, id);
      return { ok: true as const };
    });
  }
}
