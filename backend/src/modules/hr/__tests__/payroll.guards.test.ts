import assert from "node:assert/strict";
import test from "node:test";
import type { ServerSession } from "../../../core/auth/session-context";
import { BusinessRuleError } from "../../../core/errors/domain-error";
import { PayrollService } from "../services/payroll.service";
import { PayrollPostingService } from "../services/payroll-posting.service";

const session: ServerSession = {
  userId: "33333333-3333-4333-8333-333333333333",
  role: "owner",
  claims: {},
};
const RUN_ID = "11111111-1111-4111-8111-111111111111";

test("H6: PayrollService.approveRun rejects runs containing negative net pay lines", async () => {
  const txRunner = {
    withTransaction: (_opts: unknown, fn: (tx: any) => Promise<any>) =>
      fn({
        query: async () => ({ rows: [{ allow_owner_self_approval: true }] }),
      }),
  };
  const payrollRepo = {
    getRun: async () => ({
      id: RUN_ID,
      status: "REVIEWED",
      total_net: 1000,
      total_earnings: 1500,
      employee_count: 2,
      calculated_at: "2027-01-01T00:00:00Z",
    }),
    listLines: async () => [
      { employee_name: "أحمد", earnings: 1000, deductions: 1200 },
      { employee_name: "سارة", earnings: 500, deductions: 0 },
    ],
  };

  const service = new PayrollService(
    txRunner as never,
    payrollRepo as never,
    {} as never,
    { assert: async () => undefined, can: async () => true } as never,
  );

  await assert.rejects(
    () => service.approveRun(session, { id: RUN_ID }),
    (err: unknown) => err instanceof BusinessRuleError && err.message.includes("صافي سالب"),
  );
});

test("H6: PayrollPostingService.postRun rejects runs containing negative net pay lines", async () => {
  const txRunner = {
    withTransaction: (fn: (tx: any) => Promise<any>) =>
      fn({
        query: async () => ({ rows: [] }),
      }),
  };
  const accountingRepo = {
    getRunAccounting: async () => ({
      id: RUN_ID,
      run_number: "PAY-1",
      period_code: "2027-01",
      status: "APPROVED",
      period_status: "OPEN",
      total_net: 1000,
      total_earnings: 1500,
      total_employer_contributions: 0,
      journal_entry_id: null,
    }),
    accrualLines: async () => [
      {
        employeeId: "e1",
        employeeName: "أحمد",
        employeeCode: "E1",
        costCenterId: null,
        departmentName: null,
        earnings: 1000,
        deductions: 1250,
        netPay: 0,
        loansRecovered: 0,
        taxAmount: 0,
        socialEmployee: 0,
        socialEmployer: 0,
      },
    ],
  };

  const service = new PayrollPostingService(
    txRunner as never,
    {} as never,
    accountingRepo as never,
    { assert: async () => undefined } as never,
  );

  await assert.rejects(
    () => service.postRun(session, { id: RUN_ID }),
    (err: unknown) => err instanceof BusinessRuleError && err.message.includes("صافي سالب"),
  );
});
