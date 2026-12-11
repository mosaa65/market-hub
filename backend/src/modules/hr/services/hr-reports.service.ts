import { Injectable } from "@nestjs/common";
import { TransactionRunner } from "../../../core/database/transaction-runner";
import { businessTodayKey } from "../../../core/database/business-time";
import { ServerSession } from "../../../core/auth/session-context";
import { ValidationError } from "../../../core/errors/domain-error";
import { HrAuthService } from "./hr-auth.service";
import { HrReportsRepository } from "../infrastructure/hr-reports.repository";
import { ReportsQueryDto } from "../dto/reports.dto";

/**
 * تقارير الموارد البشرية — المرحلة 7 (R-01…R-23).
 *
 * كل تقرير يُنفَّذ على الخادم (SQL في hr-reports.repository) ويُعاد كبيانات
 * منظمة؛ الواجهة تُصدّر CSV/PDF. لا حساب تقارير في المتصفح.
 */
@Injectable()
export class HrReportsService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly repo: HrReportsRepository,
    private readonly hrAuth: HrAuthService,
  ) {}

  async dashboard(session: ServerSession) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.reports.view");
      return { dashboard: await this.repo.dashboard(tx, businessTodayKey()) };
    });
  }

  async payrollRegister(session: ServerSession, q: ReportsQueryDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.reports.view");
      return {
        rows: await this.repo.payrollRegister(tx, {
          runId: q.run_id,
          departmentId: q.department_id,
          costCenterId: q.cost_center_id,
          limit: q.limit ?? 2000,
        }),
      };
    });
  }

  async payrollSummary(session: ServerSession, q: ReportsQueryDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.reports.view");
      if (!q.run_id) throw new ValidationError("حدّد التشغيلة لتقرير التوزيع");
      return { rows: await this.repo.payrollSummary(tx, { runId: q.run_id }) };
    });
  }

  async bankTransfer(session: ServerSession, q: ReportsQueryDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.reports.view");
      if (!q.run_id) throw new ValidationError("حدّد التشغيلة للملف البنكي");
      return { rows: await this.repo.bankTransfer(tx, q.run_id) };
    });
  }

  async attendance(session: ServerSession, q: ReportsQueryDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.reports.view");
      if (!q.from || !q.to) throw new ValidationError("حدّد نطاق التواريخ");
      return {
        rows: await this.repo.attendanceSummary(tx, {
          from: q.from,
          to: q.to,
          departmentId: q.department_id,
          limit: q.limit ?? 2000,
        }),
      };
    });
  }

  async leave(session: ServerSession, q: ReportsQueryDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.reports.view");
      return {
        rows: await this.repo.leaveReport(tx, {
          year: q.year ?? new Date().getFullYear(),
          departmentId: q.department_id,
          limit: q.limit ?? 2000,
        }),
      };
    });
  }

  async loans(session: ServerSession, q: ReportsQueryDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.reports.view");
      return { rows: await this.repo.loanAging(tx, q.limit ?? 500) };
    });
  }

  async headcount(session: ServerSession) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.reports.view");
      return { rows: await this.repo.headcount(tx) };
    });
  }

  async statutory(session: ServerSession, q: ReportsQueryDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.reports.view");
      if (!q.run_id) throw new ValidationError("حدّد التشغيلة لتقرير الالتزامات القانونية");
      return { totals: await this.repo.statutory(tx, q.run_id) };
    });
  }

  async eos(session: ServerSession) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.reports.view");
      return { rows: await this.repo.eosLiability(tx) };
    });
  }

  async reconciliation(session: ServerSession, q: ReportsQueryDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.reports.view");
      return { rows: await this.repo.reconciliation(tx, q.limit ?? 100) };
    });
  }

  /* ============ تقارير إضافية: R-05 / R-10 / R-11 / R-15 / R-17 / R-19…R-22 ============ */

  async payrollCostTrend(session: ServerSession, q: ReportsQueryDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.reports.view");
      return { rows: await this.repo.payrollCostTrend(tx, q.months ?? 12) };
    });
  }

  async latenessDetail(session: ServerSession, q: ReportsQueryDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.reports.view");
      if (!q.from || !q.to) throw new ValidationError("حدّد نطاق التواريخ");
      return {
        rows: await this.repo.latenessDetail(tx, {
          from: q.from,
          to: q.to,
          departmentId: q.department_id,
          limit: q.limit ?? 2000,
        }),
      };
    });
  }

  async overtimeReport(session: ServerSession, q: ReportsQueryDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.reports.view");
      if (!q.from || !q.to) throw new ValidationError("حدّد نطاق التواريخ");
      return {
        rows: await this.repo.overtimeReport(tx, {
          from: q.from,
          to: q.to,
          departmentId: q.department_id,
          limit: q.limit ?? 2000,
        }),
      };
    });
  }

  async advanceRegister(session: ServerSession, q: ReportsQueryDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.reports.view");
      return { rows: await this.repo.advanceRegister(tx, q.limit ?? 1000) };
    });
  }

  async turnover(session: ServerSession, q: ReportsQueryDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.reports.view");
      return { rows: await this.repo.turnoverReport(tx, q.year ?? new Date().getFullYear()) };
    });
  }

  async employeeCostStatement(session: ServerSession, q: ReportsQueryDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.reports.view");
      if (!q.employee_id) throw new ValidationError("حدّد الموظف لبيان تكلفته");
      return await this.repo.employeeCostStatement(tx, {
        employeeId: q.employee_id,
        year: q.year ?? new Date().getFullYear(),
      });
    });
  }

  async expiringContracts(session: ServerSession, q: ReportsQueryDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.reports.view");
      return { rows: await this.repo.expiringContracts(tx, q.window_days ?? 60) };
    });
  }

  async expiringDocuments(session: ServerSession, q: ReportsQueryDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.reports.view");
      return { rows: await this.repo.expiringDocuments(tx, q.window_days ?? 60) };
    });
  }

  async assetCustody(session: ServerSession, q: ReportsQueryDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.reports.view");
      return {
        rows: await this.repo.assetCustodyReport(tx, {
          status: q.status,
          limit: q.limit ?? 2000,
        }),
      };
    });
  }

  async expenseOverlap(session: ServerSession, q: ReportsQueryDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.reports.view");
      return { rows: await this.repo.expensePayrollOverlap(tx, q.limit ?? 500) };
    });
  }
}
