import assert from "node:assert/strict";
import test from "node:test";
import { AuthorizationError } from "../../../core/errors/domain-error";
import type { ServerSession } from "../../../core/auth/session-context";
import { ReportsService } from "./reports.service";

function makeSession(userId: string): ServerSession {
  return {
    userId,
    role: "authenticated",
    email: "user@example.com",
    claims: { sub: userId },
  } as unknown as ServerSession;
}

test("getFinancialReconciliation rejects users without accountant/manager/owner role", async () => {
  const repo = {
    canViewFinancialReconciliation: async () => false,
  };
  const service = new ReportsService(repo as never, {} as never);

  await assert.rejects(
    () => service.getFinancialReconciliation(makeSession("cashier-1")),
    AuthorizationError,
  );
});

test("getFinancialReconciliation reports matched status when GL, subledgers, cost layers, and vessels align", async () => {
  const repo = {
    canViewFinancialReconciliation: async () => true,
    getFinancialReconciliationRaw: async () => ({
      customersBalance: 1500.25,
      customerLedgerBalance: 1500.25,
      receivablesGlBalance: 1500.25,
      suppliersBalance: 820.5,
      supplierLedgerBalance: 820.5,
      payablesGlBalance: 820.5,
      inventoryAccounts: [
        {
          accountCode: "1311",
          accountNameAr: "مخزون المواد الأولية",
          layersValue: 5000,
          glBalance: 5000,
        },
        {
          accountCode: "1313",
          accountNameAr: "مخزون البضائع",
          layersValue: 3200.4,
          glBalance: 3200.4,
        },
      ],
      treasuryVessels: [
        {
          kind: "cashbox" as const,
          id: "cb-1",
          code: "MAIN",
          nameAr: "الصندوق الرئيسي",
          isActive: true,
          isDefault: true,
          accountId: "acc-1101",
          accountCode: "1101",
          accountNameAr: "الصندوق الرئيسي",
          accountActive: true,
          accountPostable: true,
          glBalance: 1200,
        },
        {
          kind: "bank" as const,
          id: "ba-1",
          code: "BNK-1",
          nameAr: "بنك الكريمي",
          isActive: true,
          isDefault: true,
          accountId: "acc-1102",
          accountCode: "1102",
          accountNameAr: "البنك",
          accountActive: true,
          accountPostable: true,
          glBalance: 9400,
        },
      ],
    }),
  };

  const service = new ReportsService(repo as never, {} as never);
  const report = await service.getFinancialReconciliation(makeSession("acc-1"));

  assert.equal(report.overallStatus, "matched");
  assert.equal(report.mismatchCount, 0);
  assert.equal(report.parties.receivables.status, "matched");
  assert.equal(report.parties.payables.status, "matched");
  assert.equal(report.inventory.status, "matched");
  assert.equal(report.inventory.totalDelta, 0);
  assert.equal(report.treasury.status, "healthy");
});

test("getFinancialReconciliation flags subledger mismatches and unhealthy/shared treasury vessels", async () => {
  const repo = {
    canViewFinancialReconciliation: async () => true,
    getFinancialReconciliationRaw: async () => ({
      customersBalance: 1000,
      customerLedgerBalance: 1000,
      receivablesGlBalance: 1000,
      suppliersBalance: 500,
      supplierLedgerBalance: 900,
      payablesGlBalance: 900,
      inventoryAccounts: [
        { accountCode: "1311", accountNameAr: "مواد خام", layersValue: 2000, glBalance: 2150 },
      ],
      treasuryVessels: [
        {
          kind: "cashbox" as const,
          id: "cb-1",
          code: "CB1",
          nameAr: "صندوق 1",
          isActive: true,
          isDefault: true,
          accountId: "acc-shared",
          accountCode: "1101",
          accountNameAr: "النقدية",
          accountActive: true,
          accountPostable: true,
          glBalance: 300,
        },
        {
          kind: "cashbox" as const,
          id: "cb-2",
          code: "CB2",
          nameAr: "صندوق 2",
          isActive: true,
          isDefault: false,
          accountId: "acc-shared",
          accountCode: "1101",
          accountNameAr: "النقدية",
          accountActive: true,
          accountPostable: true,
          glBalance: 300,
        },
        {
          kind: "bank" as const,
          id: "ba-broken",
          code: "BNK-X",
          nameAr: "بنك غير مربوط",
          isActive: true,
          isDefault: false,
          accountId: null,
          accountCode: null,
          accountNameAr: null,
          accountActive: false,
          accountPostable: false,
          glBalance: 0,
        },
      ],
    }),
  };

  const service = new ReportsService(repo as never, {} as never);
  const report = await service.getFinancialReconciliation(makeSession("owner-1"));

  assert.equal(report.overallStatus, "attention_required");
  assert.equal(report.parties.receivables.status, "matched");
  assert.equal(report.parties.payables.status, "mismatch");
  assert.equal(report.parties.payables.deltaSubledgerVsGl, -400);
  assert.equal(report.inventory.status, "mismatch");
  assert.equal(report.inventory.accounts[0].delta, -150);
  assert.equal(report.treasury.status, "warning");
  assert.deepEqual(report.treasury.vessels[0].issueFlags, ["SHARED_GL_ACCOUNT"]);
  assert.deepEqual(report.treasury.vessels[2].issueFlags, ["MISSING_ACCOUNT"]);
  // 1 payables mismatch + 1 inventory mismatch + 3 active vessels with warnings = 5
  assert.equal(report.mismatchCount, 5);
});
