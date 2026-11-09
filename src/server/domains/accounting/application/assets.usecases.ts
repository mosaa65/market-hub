/**
 * Use Cases: الأصول الثابتة والعقود المقدمة — المرحلة 13.2 (جزء 2-ب / 9b).
 * نقل حرفي لدوال 011: activate_fixed_asset، activate_prepaid_contract،
 * run_depreciation، run_batch_depreciation، run_contract_amortization،
 * run_batch_amortization، dispose_fixed_asset.
 *
 * القيود عبر محرك المرحلة 9 (`createJournalEntryInner`) — لا اعتماد خلفي على
 * `create_journal_entry`. `assert_period_open` صار دالة في المستودع (المرحلة 9).
 */
import type { PoolClient } from "pg";
import { AuthorizationError, BusinessRuleError } from "@/server/shared/errors/domain-error";
import type { ServerSession } from "@/server/shared/auth/session";
import { withTransaction } from "@/server/shared/db/transaction";
import {
  activeAssetIds,
  activeContractIds,
  applyAmortization,
  hasAmortizationOn,
  hasDepreciationOn,
  insertDepreciationLine,
  lockFixedAsset,
  lockPrepaidContract,
  markAssetDepreciated,
  markAssetDisposed,
  round2,
  setContractStatus,
  setFixedAssetStatus,
} from "../infrastructure/assets.repository";
import { assertPeriodOpen, hasRole, insertAudit } from "../infrastructure/accounting.repository";
import { createJournalEntryInner } from "./accounting.usecases";

async function assertAccountingRole(tx: PoolClient, session: ServerSession, action: string) {
  for (const r of ["owner", "manager", "accountant"]) {
    if (await hasRole(tx, session.userId, r)) return;
  }
  throw new AuthorizationError(`Only an owner, manager or accountant may ${action}`);
}

/* ────────────────────────────── fixed assets ───────────────────────── */

export async function activateFixedAssetInner(
  tx: PoolClient,
  session: ServerSession,
  assetId: string,
): Promise<boolean> {
  await assertAccountingRole(tx, session, "activate fixed assets");
  const asset = await lockFixedAsset(tx, assetId);
  if (!asset) throw new BusinessRuleError("Fixed asset not found");
  if (asset.status !== "DRAFT") {
    throw new BusinessRuleError(`Asset ${asset.asset_code} is already in status ${asset.status}`);
  }
  await setFixedAssetStatus(tx, assetId, "ACTIVE");
  await insertAudit(tx, {
    actorId: session.userId,
    action: "fixed_asset.activated",
    entityType: "fixed_asset",
    entityId: assetId,
    payload: { asset_code: asset.asset_code, purchase_cost: asset.purchase_cost },
  });
  return true;
}

export function activateFixedAsset(
  session: ServerSession,
  assetId: string,
): Promise<{ ok: boolean }> {
  return withTransaction(async (tx) => ({
    ok: await activateFixedAssetInner(tx, session, assetId),
  }));
}

export async function runDepreciationInner(
  tx: PoolClient,
  session: ServerSession,
  assetId: string,
  date: string,
): Promise<string | null> {
  await assertAccountingRole(tx, session, "run asset depreciation");
  await assertPeriodOpen(tx, date);

  const asset = await lockFixedAsset(tx, assetId);
  if (!asset) throw new BusinessRuleError("Fixed asset not found");
  if (asset.status !== "ACTIVE") {
    throw new BusinessRuleError(
      `Asset ${asset.asset_code} is not active (status: ${asset.status})`,
    );
  }
  if (await hasDepreciationOn(tx, assetId, date)) {
    throw new BusinessRuleError(
      `Asset ${asset.asset_code} has already been depreciated on ${date}`,
    );
  }

  const depreciable = asset.purchase_cost - asset.salvage_value;
  const monthly = round2(depreciable / asset.useful_life_months);
  const remaining = round2(depreciable - asset.accumulated_depreciation);

  if (remaining <= 0) {
    await setFixedAssetStatus(tx, assetId, "FULLY_DEPRECIATED");
    return null;
  }

  const amount = Math.min(monthly, remaining);
  if (amount <= 0) return null;

  const newAcc = round2(asset.accumulated_depreciation + amount);
  const newBook = round2(asset.purchase_cost - newAcc);

  const memo = `إهلاك أصل ثابت ${asset.asset_code} (${asset.name_ar}) بتاريخ ${date}`;
  const entryId = await createJournalEntryInner(tx, session, {
    memo,
    entryDate: date,
    sourceType: "fixed_asset_depreciation",
    sourceId: assetId,
    isSystem: true,
    lines: [
      {
        account_code: asset.depreciation_expense_account_code,
        debit: amount,
        memo: `مصروف إهلاك — ${asset.name_ar}`,
      },
      {
        account_code: asset.accumulated_depreciation_account_code,
        credit: amount,
        memo: `مجمع إهلاك — ${asset.name_ar}`,
      },
    ],
  });

  await insertDepreciationLine(tx, {
    assetId,
    date,
    amount,
    bookBefore: asset.current_book_value,
    bookAfter: newBook,
    entryId,
  });

  await markAssetDepreciated(tx, {
    assetId,
    accumulated: newAcc,
    bookValue: newBook,
    date,
    status: newAcc >= depreciable ? "FULLY_DEPRECIATED" : "ACTIVE",
  });

  await insertAudit(tx, {
    actorId: session.userId,
    action: "fixed_asset.depreciated",
    entityType: "fixed_asset",
    entityId: assetId,
    payload: {
      asset_code: asset.asset_code,
      amount,
      journal_entry_id: entryId,
      new_book_value: newBook,
    },
  });

  return entryId;
}

export function runDepreciation(
  session: ServerSession,
  assetId: string,
  date: string,
): Promise<{ entryId: string | null }> {
  return withTransaction(async (tx) => ({
    entryId: await runDepreciationInner(tx, session, assetId, date),
  }));
}

/** الإهلاك الجماعي: يتخطى كل أصل يفشل (سجل موجود/غير نشط) كما في الأصل. */
export function runBatchDepreciation(
  session: ServerSession,
  date: string,
): Promise<{ date: string; depreciatedCount: number; skippedCount: number }> {
  return withTransaction(async (tx) => {
    await assertAccountingRole(tx, session, "run batch depreciation");
    let done = 0;
    let skipped = 0;
    for (const id of await activeAssetIds(tx)) {
      await tx.query("SAVEPOINT mh_depr");
      try {
        const entryId = await runDepreciationInner(tx, session, id, date);
        await tx.query("RELEASE SAVEPOINT mh_depr");
        if (entryId !== null) done++;
        else skipped++;
      } catch {
        await tx.query("ROLLBACK TO SAVEPOINT mh_depr");
        skipped++;
      }
    }
    return { date, depreciatedCount: done, skippedCount: skipped };
  });
}

export async function disposeFixedAssetInner(
  tx: PoolClient,
  session: ServerSession,
  args: {
    assetId: string;
    disposalDate: string;
    proceeds?: number | null;
    proceedsAccount?: string | null;
  },
): Promise<string> {
  await assertAccountingRole(tx, session, "dispose fixed assets");
  await assertPeriodOpen(tx, args.disposalDate);

  const asset = await lockFixedAsset(tx, args.assetId);
  if (!asset) throw new BusinessRuleError("Fixed asset not found");
  if (!["ACTIVE", "FULLY_DEPRECIATED"].includes(asset.status)) {
    throw new BusinessRuleError(
      `Asset ${asset.asset_code} cannot be disposed (current status: ${asset.status})`,
    );
  }

  const proceeds = args.proceeds ?? 0;
  const gainLoss = round2(proceeds - asset.current_book_value);
  const lines: Array<{
    account_code: string;
    debit?: number;
    credit?: number;
    memo?: string | null;
  }> = [];

  if (asset.accumulated_depreciation > 0) {
    lines.push({
      account_code: asset.accumulated_depreciation_account_code,
      debit: asset.accumulated_depreciation,
      memo: `إقفال مجمع إهلاك الأصل المستبعد — ${asset.name_ar}`,
    });
  }
  if (proceeds > 0) {
    lines.push({
      account_code: args.proceedsAccount ?? "1101",
      debit: proceeds,
      memo: `حصيلة بيع الأصل — ${asset.name_ar}`,
    });
  }
  if (gainLoss < 0) {
    lines.push({
      account_code: "5811",
      debit: -gainLoss,
      memo: `خسائر بيع/شطب أصل — ${asset.name_ar}`,
    });
  }
  lines.push({
    account_code: asset.asset_account_code,
    credit: asset.purchase_cost,
    memo: `استبعاد تكلفة الأصل — ${asset.name_ar}`,
  });
  if (gainLoss > 0) {
    lines.push({
      account_code: "4911",
      credit: gainLoss,
      memo: `أرباح بيع أصل رأسمالي — ${asset.name_ar}`,
    });
  }

  const entryId = await createJournalEntryInner(tx, session, {
    memo: `استبعاد وشطب الأصل الثابت ${asset.asset_code} — ${asset.name_ar}`,
    entryDate: args.disposalDate,
    sourceType: "fixed_asset_disposal",
    sourceId: args.assetId,
    isSystem: true,
    lines,
  });

  await markAssetDisposed(tx, {
    assetId: args.assetId,
    date: args.disposalDate,
    amount: proceeds,
  });

  await insertAudit(tx, {
    actorId: session.userId,
    action: "fixed_asset.disposed",
    entityType: "fixed_asset",
    entityId: args.assetId,
    payload: {
      asset_code: asset.asset_code,
      proceeds,
      gain_loss: gainLoss,
      entry_id: entryId,
    },
  });

  return entryId;
}

export function disposeFixedAsset(
  session: ServerSession,
  args: {
    assetId: string;
    disposalDate: string;
    proceeds?: number | null;
    proceedsAccount?: string | null;
  },
): Promise<{ entryId: string }> {
  return withTransaction(async (tx) => ({
    entryId: await disposeFixedAssetInner(tx, session, args),
  }));
}

/* ──────────────────────── prepaid / deferred contracts ─────────────── */

export async function activatePrepaidContractInner(
  tx: PoolClient,
  session: ServerSession,
  contractId: string,
): Promise<boolean> {
  await assertAccountingRole(tx, session, "activate prepaid contracts");
  const contract = await lockPrepaidContract(tx, contractId);
  if (!contract) throw new BusinessRuleError("Contract not found");
  if (contract.status !== "DRAFT") {
    throw new BusinessRuleError(
      `Contract ${contract.contract_number} is already in status ${contract.status}`,
    );
  }
  await setContractStatus(tx, contractId, "ACTIVE");
  await insertAudit(tx, {
    actorId: session.userId,
    action: "prepaid_contract.activated",
    entityType: "prepaid_contract",
    entityId: contractId,
    payload: { contract_number: contract.contract_number, total_amount: contract.total_amount },
  });
  return true;
}

export function activatePrepaidContract(
  session: ServerSession,
  contractId: string,
): Promise<{ ok: boolean }> {
  return withTransaction(async (tx) => ({
    ok: await activatePrepaidContractInner(tx, session, contractId),
  }));
}

export async function runContractAmortizationInner(
  tx: PoolClient,
  session: ServerSession,
  contractId: string,
  date: string,
): Promise<string | null> {
  await assertAccountingRole(tx, session, "amortize prepaid contracts");
  await assertPeriodOpen(tx, date);

  const contract = await lockPrepaidContract(tx, contractId);
  if (!contract) throw new BusinessRuleError("Contract not found");
  if (contract.status !== "ACTIVE") {
    throw new BusinessRuleError(
      `Contract ${contract.contract_number} is not active (status: ${contract.status})`,
    );
  }
  if (await hasAmortizationOn(tx, contractId, date)) {
    throw new BusinessRuleError(
      `Contract ${contract.contract_number} has already been amortized on ${date}`,
    );
  }

  if (contract.remaining_amount <= 0) {
    await setContractStatus(tx, contractId, "COMPLETED");
    return null;
  }

  const periodAmount = round2(contract.total_amount / contract.total_periods);
  const amount = Math.min(periodAmount, contract.remaining_amount);
  if (amount <= 0) return null;

  const newAmortized = round2(contract.amortized_amount + amount);
  const newRemaining = round2(contract.total_amount - newAmortized);

  const isExpense =
    contract.contract_type === "PREPAID_EXPENSE" || contract.contract_type === "DEFERRED_EXPENSE";

  const memo = isExpense
    ? `استهلاك قسط مصروف مقدم — ${contract.title} (${contract.contract_number})`
    : `اعتراف بقسط إيراد مؤجل — ${contract.title} (${contract.contract_number})`;

  const lines = isExpense
    ? [
        {
          account_code: contract.target_account_code,
          debit: amount,
          memo: `تحميل مصروف الفترة — ${contract.title}`,
        },
        {
          account_code: contract.balance_account_code,
          credit: amount,
          memo: `تخفيض المصروف المقدم — ${contract.title}`,
        },
      ]
    : [
        {
          account_code: contract.balance_account_code,
          debit: amount,
          memo: `تخفيض التزام الإيراد المؤجل — ${contract.title}`,
        },
        {
          account_code: contract.target_account_code,
          credit: amount,
          memo: `تحقق إيراد الفترة — ${contract.title}`,
        },
      ];

  const entryId = await createJournalEntryInner(tx, session, {
    memo,
    entryDate: date,
    sourceType: "prepaid_amortization",
    sourceId: contractId,
    isSystem: true,
    lines,
  });

  await applyAmortization(tx, {
    contractId,
    date,
    amount,
    newAmortized,
    newRemaining,
    entryId,
  });

  await insertAudit(tx, {
    actorId: session.userId,
    action: "prepaid_contract.amortized",
    entityType: "prepaid_contract",
    entityId: contractId,
    payload: {
      contract_number: contract.contract_number,
      amount,
      journal_entry_id: entryId,
      remaining: newRemaining,
    },
  });

  return entryId;
}

export function runContractAmortization(
  session: ServerSession,
  contractId: string,
  date: string,
): Promise<{ entryId: string | null }> {
  return withTransaction(async (tx) => ({
    entryId: await runContractAmortizationInner(tx, session, contractId, date),
  }));
}

export function runBatchAmortization(
  session: ServerSession,
  date: string,
): Promise<{ date: string; amortizedCount: number; skippedCount: number }> {
  return withTransaction(async (tx) => {
    await assertAccountingRole(tx, session, "run batch amortization");
    let done = 0;
    let skipped = 0;
    for (const id of await activeContractIds(tx)) {
      await tx.query("SAVEPOINT mh_amort");
      try {
        const entryId = await runContractAmortizationInner(tx, session, id, date);
        await tx.query("RELEASE SAVEPOINT mh_amort");
        if (entryId !== null) done++;
        else skipped++;
      } catch {
        await tx.query("ROLLBACK TO SAVEPOINT mh_amort");
        skipped++;
      }
    }
    return { date, amortizedCount: done, skippedCount: skipped };
  });
}
