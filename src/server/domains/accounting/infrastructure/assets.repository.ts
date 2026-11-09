/**
 * مستودع الأصول الثابتة والعقود المقدمة — المرحلة 13.2 (جزء 2-ب / 9b).
 * يعيد إنتاج دوال 011 الأصلية حرفيًا: activate_fixed_asset،
 * activate_prepaid_contract، run_depreciation، run_batch_depreciation،
 * run_contract_amortization، run_batch_amortization، dispose_fixed_asset.
 *
 * كلها كانت SECURITY DEFINER بفحص (owner/manager/accountant) و`auth.uid()`؛
 * الفحص صار في Use Case، والقيود عبر محرك المرحلة 9 (createJournalEntryInner).
 */
import type { PoolClient } from "pg";
import { roundN } from "@/server/domains/stock/infrastructure/stock.repository";

export interface FixedAssetRow {
  id: string;
  asset_code: string;
  name_ar: string;
  status: string;
  purchase_cost: number;
  salvage_value: number;
  useful_life_months: number;
  asset_account_code: string;
  accumulated_depreciation_account_code: string;
  depreciation_expense_account_code: string;
  accumulated_depreciation: number;
  current_book_value: number;
}

function toAsset(r: Record<string, unknown>): FixedAssetRow {
  return {
    id: String(r.id),
    asset_code: String(r.asset_code),
    name_ar: String(r.name_ar ?? ""),
    status: String(r.status),
    purchase_cost: Number(r.purchase_cost ?? 0),
    salvage_value: Number(r.salvage_value ?? 0),
    useful_life_months: Number(r.useful_life_months ?? 0),
    asset_account_code: String(r.asset_account_code ?? ""),
    accumulated_depreciation_account_code: String(r.accumulated_depreciation_account_code ?? ""),
    depreciation_expense_account_code: String(r.depreciation_expense_account_code ?? ""),
    accumulated_depreciation: Number(r.accumulated_depreciation ?? 0),
    current_book_value: Number(r.current_book_value ?? 0),
  };
}

export async function lockFixedAsset(
  tx: PoolClient,
  assetId: string,
): Promise<FixedAssetRow | null> {
  const { rows } = await tx.query(
    "SELECT * FROM public.fixed_assets WHERE id = $1::uuid FOR UPDATE",
    [assetId],
  );
  return rows[0] ? toAsset(rows[0]) : null;
}

export async function setFixedAssetStatus(
  tx: PoolClient,
  assetId: string,
  status: string,
): Promise<void> {
  await tx.query("UPDATE public.fixed_assets SET status = $2 WHERE id = $1::uuid", [
    assetId,
    status,
  ]);
}

export async function markAssetDepreciated(
  tx: PoolClient,
  args: {
    assetId: string;
    accumulated: number;
    bookValue: number;
    date: string;
    status: string;
  },
): Promise<void> {
  await tx.query(
    `UPDATE public.fixed_assets
        SET accumulated_depreciation = $2::numeric,
            current_book_value        = $3::numeric,
            last_depreciation_date    = $4::date,
            status                    = $5
      WHERE id = $1::uuid`,
    [args.assetId, args.accumulated, args.bookValue, args.date, args.status],
  );
}

export async function markAssetDisposed(
  tx: PoolClient,
  args: { assetId: string; date: string; amount: number },
): Promise<void> {
  await tx.query(
    `UPDATE public.fixed_assets
        SET status = 'DISPOSED', disposal_date = $2::date, disposal_amount = $3::numeric
      WHERE id = $1::uuid`,
    [args.assetId, args.date, args.amount],
  );
}

export async function hasDepreciationOn(
  tx: PoolClient,
  assetId: string,
  date: string,
): Promise<boolean> {
  const { rows } = await tx.query<{ ok: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM public.asset_depreciation_lines
        WHERE asset_id = $1::uuid AND depreciation_date = $2::date
     ) AS ok`,
    [assetId, date],
  );
  return rows[0]?.ok === true;
}

export async function insertDepreciationLine(
  tx: PoolClient,
  args: {
    assetId: string;
    date: string;
    amount: number;
    bookBefore: number;
    bookAfter: number;
    entryId: string;
  },
): Promise<void> {
  await tx.query(
    `INSERT INTO public.asset_depreciation_lines (
       asset_id, depreciation_date, depreciation_amount, book_value_before,
       book_value_after, journal_entry_id
     ) VALUES ($1::uuid, $2::date, $3::numeric, $4::numeric, $5::numeric, $6::uuid)`,
    [args.assetId, args.date, args.amount, args.bookBefore, args.bookAfter, args.entryId],
  );
}

export async function activeAssetIds(tx: PoolClient): Promise<string[]> {
  const { rows } = await tx.query<{ id: string }>(
    "SELECT id::text AS id FROM public.fixed_assets WHERE status = 'ACTIVE' ORDER BY purchase_date ASC",
  );
  return rows.map((r) => r.id);
}

/* ───────────────────────── prepaid contracts ───────────────────────── */

export interface PrepaidContractRow {
  id: string;
  contract_number: string;
  title: string;
  contract_type: string;
  status: string;
  total_amount: number;
  total_periods: number;
  amortized_amount: number;
  remaining_amount: number;
  balance_account_code: string;
  target_account_code: string;
}

function toContract(r: Record<string, unknown>): PrepaidContractRow {
  return {
    id: String(r.id),
    contract_number: String(r.contract_number),
    title: String(r.title ?? ""),
    contract_type: String(r.contract_type),
    status: String(r.status),
    total_amount: Number(r.total_amount ?? 0),
    total_periods: Number(r.total_periods ?? 0),
    amortized_amount: Number(r.amortized_amount ?? 0),
    remaining_amount: Number(r.remaining_amount ?? 0),
    balance_account_code: String(r.balance_account_code ?? ""),
    target_account_code: String(r.target_account_code ?? ""),
  };
}

export async function lockPrepaidContract(
  tx: PoolClient,
  contractId: string,
): Promise<PrepaidContractRow | null> {
  const { rows } = await tx.query(
    "SELECT * FROM public.prepaid_and_deferred_contracts WHERE id = $1::uuid FOR UPDATE",
    [contractId],
  );
  return rows[0] ? toContract(rows[0]) : null;
}

export async function setContractStatus(
  tx: PoolClient,
  contractId: string,
  status: string,
): Promise<void> {
  await tx.query(
    "UPDATE public.prepaid_and_deferred_contracts SET status = $2 WHERE id = $1::uuid",
    [contractId, status],
  );
}

export async function hasAmortizationOn(
  tx: PoolClient,
  contractId: string,
  date: string,
): Promise<boolean> {
  const { rows } = await tx.query<{ ok: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM public.amortization_lines
        WHERE contract_id = $1::uuid AND period_date = $2::date
     ) AS ok`,
    [contractId, date],
  );
  return rows[0]?.ok === true;
}

export async function applyAmortization(
  tx: PoolClient,
  args: {
    contractId: string;
    date: string;
    amount: number;
    newAmortized: number;
    newRemaining: number;
    entryId: string;
  },
): Promise<void> {
  await tx.query(
    `INSERT INTO public.amortization_lines (
       contract_id, period_date, amount, remaining_after, journal_entry_id
     ) VALUES ($1::uuid, $2::date, $3::numeric, $4::numeric, $5::uuid)`,
    [args.contractId, args.date, args.amount, args.newRemaining, args.entryId],
  );
  await tx.query(
    `UPDATE public.prepaid_and_deferred_contracts
        SET amortized_amount       = $2::numeric,
            remaining_amount       = $3::numeric,
            last_amortization_date = $4::date,
            status                 = CASE WHEN $3::numeric <= 0 THEN 'COMPLETED' ELSE 'ACTIVE' END
      WHERE id = $1::uuid`,
    [args.contractId, args.newAmortized, args.newRemaining, args.date],
  );
}

export async function activeContractIds(tx: PoolClient): Promise<string[]> {
  const { rows } = await tx.query<{ id: string }>(
    `SELECT id::text AS id FROM public.prepaid_and_deferred_contracts
      WHERE status = 'ACTIVE' ORDER BY start_date ASC`,
  );
  return rows.map((r) => r.id);
}

/* ─────────────────────────────── helpers ───────────────────────────── */

/** دقة منزلتين بنفس سلوك round(numeric,2) في PostgreSQL. */
export function round2(value: number): number {
  return roundN(value, 2);
}
