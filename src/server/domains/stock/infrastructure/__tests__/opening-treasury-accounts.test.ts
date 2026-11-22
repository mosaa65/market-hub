import assert from "node:assert/strict";
import type { PoolClient } from "pg";
import { BusinessRuleError } from "@/server/shared/errors/domain-error";
import { openingBankAccount, openingCashboxAccount } from "../stock.repository";

function mockClient<T extends Record<string, unknown>>(rows: T[]) {
  const queries: string[] = [];
  const tx = {
    query: async (sql: string) => {
      queries.push(sql);
      return { rows };
    },
  } as unknown as PoolClient;
  return { tx, queries };
}

async function main() {
  const cashbox = mockClient([{ name: "الصندوق الرئيسي", account_code: "1102" }]);
  const cash = await openingCashboxAccount(cashbox.tx, "cashbox-id");
  assert.equal(cash.accountCode, "1102", "posts to the account linked to the cashbox");
  assert.match(cashbox.queries[0], /JOIN public\.accounts a ON a\.id = c\.account_id/);
  assert.doesNotMatch(cashbox.queries[0], /ledger_account_code/);
  assert.match(cashbox.queries[0], /a\.is_postable = true/);

  const wallet = mockClient([
    {
      name: "المحفظة الرئيسية",
      bank_name: "مزود المحفظة",
      kind: "WALLET",
      account_code: "1135",
    },
  ]);
  const walletAccount = await openingBankAccount(wallet.tx, "wallet-id");
  assert.equal(walletAccount.accountCode, "1135", "posts to the account linked to the wallet");
  assert.equal(walletAccount.kind, "WALLET");
  assert.match(wallet.queries[0], /JOIN public\.accounts a ON a\.id = b\.account_id/);
  assert.match(wallet.queries[0], /b\.kind IN \('BANK', 'WALLET'\)/);
  assert.doesNotMatch(wallet.queries[0], /ledger_account_code/);
  assert.match(wallet.queries[0], /a\.is_postable = true/);

  const missing = mockClient([]);
  await assert.rejects(openingCashboxAccount(missing.tx, "inactive-cashbox-id"), BusinessRuleError);
  await assert.rejects(openingBankAccount(missing.tx, "inactive-wallet-id"), BusinessRuleError);

  console.log("Opening treasury account resolution tests passed.");
}

void main();
