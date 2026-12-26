import assert from "node:assert/strict";
import test from "node:test";
import { AuthorizationError, BusinessRuleError } from "../../../core/errors/domain-error";
import type { ServerSession } from "../../../core/auth/session-context";
import { createJournalEntrySchema } from "../dto/journal-entry.dto";
import { AccountingService } from "./accounting.service";

function makeSession(userId: string, role = "cashier"): ServerSession {
  return {
    userId,
    role,
    email: `${role}@example.com`,
    claims: { sub: userId, app_metadata: { role } },
  } as unknown as ServerSession;
}

test("(C1) createJournalEntrySchema strips internal isSystem and isReversal flags", () => {
  const parsed = createJournalEntrySchema.parse({
    memo: "تزوير محتمل",
    entryDate: "2025-01-31",
    isSystem: true,
    isReversal: true,
    lines: [
      { account_code: "1101", debit: 100, credit: 0 },
      { account_code: "4111", debit: 0, credit: 100 },
    ],
  }) as Record<string, unknown>;

  assert.equal("isSystem" in parsed, false);
  assert.equal("isReversal" in parsed, false);
});

test("(C1) createJournalEntry rejects non-accounting users even when caller attempts forged flags", async () => {
  const txRunner = {
    withTransaction: async (fn: (tx: unknown) => Promise<unknown>) => fn({}),
  };
  const accountingRepo = {
    getBaseCurrency: async () => "YER",
    assertPeriodOpen: async () => {
      throw new Error("Should never reach period check for unauthorized role");
    },
  };
  const identityRepo = {
    hasRole: async () => false,
  };

  const service = new AccountingService(
    txRunner as never,
    accountingRepo as never,
    identityRepo as never,
  );

  await assert.rejects(
    () =>
      service.createJournalEntry(makeSession("u-cashier", "cashier"), {
        memo: "قيد يدوي",
        entryDate: "2026-12-01",
        isSystem: true,
        isReversal: true,
        lines: [
          { account_code: "1101", debit: 100, credit: 0 },
          { account_code: "4111", debit: 0, credit: 100 },
        ],
      } as never),
    AuthorizationError,
  );
});

test("(C1) createJournalEntry always forces isSystem=false and checks period even with forged flags", async () => {
  let periodChecked = false;
  let insertedIsSystem: boolean | undefined;

  const txRunner = {
    withTransaction: async (fn: (tx: unknown) => Promise<unknown>) => fn({}),
  };
  const accountingRepo = {
    getBaseCurrency: async () => "YER",
    assertPeriodOpen: async () => {
      periodChecked = true;
    },
    nextJournalNumber: async () => "JE-2026-0001",
    insertJournalEntry: async (_tx: unknown, row: { isSystem: boolean }) => {
      insertedIsSystem = row.isSystem;
      return "entry-1";
    },
    insertJournalLines: async () => 2,
    finalizeEntry: async () => undefined,
    insertAudit: async () => undefined,
  };
  const identityRepo = {
    hasRole: async (_tx: unknown, _uid: string, role: string) => role === "accountant",
  };

  const service = new AccountingService(
    txRunner as never,
    accountingRepo as never,
    identityRepo as never,
  );

  await service.createJournalEntry(makeSession("u-acc", "accountant"), {
    memo: "قيد يدوي صحيح",
    entryDate: "2026-12-01",
    isSystem: true,
    isReversal: true,
    lines: [
      { account_code: "1101", debit: 100, credit: 0 },
      { account_code: "4111", debit: 0, credit: 100 },
    ],
  } as never);

  assert.equal(periodChecked, true);
  assert.equal(insertedIsSystem, false);
});

test("(M1) createJournalEntryInner rejects when any account code is inactive or non-postable", async () => {
  const accountingRepo = {
    getBaseCurrency: async () => "YER",
    assertPeriodOpen: async () => undefined,
    nextJournalNumber: async () => "JE-2026-0002",
    insertJournalEntry: async () => "entry-2",
    // Only 1 line inserted because the second account code failed active/postable filter
    insertJournalLines: async () => 1,
    finalizeEntry: async () => undefined,
    insertAudit: async () => undefined,
  };
  const identityRepo = {
    hasRole: async () => true,
  };

  const service = new AccountingService(
    {} as never,
    accountingRepo as never,
    identityRepo as never,
  );

  await assert.rejects(
    () =>
      service.createJournalEntryInner({} as never, makeSession("u-acc", "accountant"), {
        memo: "حساب رئيسي غير مرحل",
        entryDate: "2026-12-01",
        isSystem: false,
        isReversal: false,
        lines: [
          { account_code: "1101", debit: 50, credit: 0 },
          { account_code: "1100", debit: 0, credit: 50 },
        ],
      }),
    BusinessRuleError,
  );
});

test("(M2) reverseJournalEntry blocks reversing system-generated entries", async () => {
  const txRunner = {
    withTransaction: async (fn: (tx: unknown) => Promise<unknown>) => fn({}),
  };
  const accountingRepo = {
    getBaseCurrency: async () => "YER",
    lockEntry: async () => ({
      id: "entry-sys-1",
      entry_number: "JE-2026-0099",
      entry_date: "2026-12-01",
      status: "POSTED",
      is_system: true,
    }),
  };
  const identityRepo = {
    hasRole: async (_tx: unknown, _uid: string, role: string) => role === "owner",
  };

  const service = new AccountingService(
    txRunner as never,
    accountingRepo as never,
    identityRepo as never,
  );

  await assert.rejects(
    () =>
      service.reverseJournalEntry(makeSession("u-owner", "owner"), {
        entryId: "11111111-1111-4111-8111-111111111111",
        reason: "محاولة عكس قيد نظامي",
      }),
    BusinessRuleError,
  );
});
