/**
 * Pure Trial Balance (ميزان المراجعة) accounting engine.
 *
 * - Single source of truth: General Ledger (`journal_lines` + `journal_entries` + `accounts`).
 * - Precision: `decimal.js-light` for all additions, subtractions, and balance checks.
 * - Period split:
 *     Opening  = net balance from posted/reversed entries strictly before `fromDate` (`entry_date < fromDate`)
 *     Movement = sum of debits and credits within `[fromDate, toDate]`
 *     Closing  = Opening Net + Movement Debit - Movement Credit (placed in Debit or Credit by sign)
 * - Hierarchy:
 *     Rolls up child accounts into parent accounts for display without ever double-counting
 *     in grand totals (grand totals sum direct/unrolled account amounts only).
 */
import Decimal from "decimal.js-light";

export type AccountType = "ASSET" | "LIABILITY" | "EQUITY" | "REVENUE" | "EXPENSE";

export interface TrialBalanceAccountInput {
  id: string;
  code: string;
  name_ar: string;
  account_type: AccountType | string;
  parent_id?: string | null;
  parent_code?: string | null;
  is_postable?: boolean | null;
  is_active?: boolean | null;
}

export interface TrialBalanceJournalLineInput {
  account_id: string;
  debit: number | string | null;
  credit: number | string | null;
  entry_date: string;
  status: string;
  source_type?: string | null;
  cost_center_id?: string | null;
}

export interface TrialBalanceComputeOptions {
  /** Inclusive start date (YYYY-MM-DD). Entries before this date form Opening Balance. */
  fromDate?: string | null;
  /** Inclusive end date (YYYY-MM-DD). Entries after this date are excluded. */
  toDate?: string | null;
  /** Filter lines to a specific cost center (`journal_lines.cost_center_id`). */
  costCenterId?: string | null;
  /** Exclude `fiscal_year_close` and `fiscal_year_close_reversal` entries (default: false). */
  excludeClosingEntries?: boolean;
  /** Currency decimal precision for balance tolerance (default: 2). */
  precisionDecimals?: number;
}

export interface TrialBalanceNode {
  id: string;
  code: string;
  name_ar: string;
  account_type: AccountType | string;
  parent_id: string | null;
  parent_code: string | null;
  level: number;
  is_postable: boolean;
  is_summary: boolean;
  has_children: boolean;
  has_direct_postings: boolean;
  has_direct_postings_on_summary: boolean;
  children_codes: string[];

  // Rolled-up amounts (equal to direct amounts for leaf accounts)
  opening_debit: number;
  opening_credit: number;
  movement_debit: number;
  movement_credit: number;
  closing_debit: number;
  closing_credit: number;
  /** Signed closing balance (Debit - Credit). */
  closing_net: number;
  /** Natural balance based on account_type (positive = normal side). */
  natural_balance: number;

  // Direct (unrolled) amounts on this specific account
  direct_opening_debit: number;
  direct_opening_credit: number;
  direct_movement_debit: number;
  direct_movement_credit: number;
  direct_closing_debit: number;
  direct_closing_credit: number;

  has_movement: boolean;
  has_opening: boolean;
  has_closing: boolean;
  is_zero_all: boolean;
}

export interface BalanceCheckResult {
  debit: number;
  credit: number;
  difference: number;
  isBalanced: boolean;
}

export interface TrialBalanceTotals {
  opening: BalanceCheckResult;
  movement: BalanceCheckResult;
  closing: BalanceCheckResult;
  isAllBalanced: boolean;
  tolerance: number;
  /** Count of leaf/direct accounts with any activity or balance. */
  activePostableCount: number;
  /** Count of all accounts in the tree. */
  totalAccountCount: number;
  /** True if any summary (non-postable / parent) account received direct journal postings. */
  hasDirectPostingsOnSummary: boolean;
}

export interface TrialBalanceResult {
  /** All accounts in code-sorted tree order (including parents and leaves). */
  nodes: TrialBalanceNode[];
  /** Lookup by account code. */
  byCode: Map<string, TrialBalanceNode>;
  /** Grand totals computed strictly from direct (non-rolled-up) account balances. */
  totals: TrialBalanceTotals;
}

export interface TrialBalanceFilterOptions {
  search?: string;
  accountType?: string;
  /** Root/group account code: restricts to this account and all its descendants. */
  accountScopeCodes?: Set<string> | null;
  onlyWithMovement?: boolean;
  onlyWithBalance?: boolean;
  hideZeroRows?: boolean;
  /** "ALL" | "POSTABLE" | "SUMMARY" */
  accountLevel?: "ALL" | "POSTABLE" | "SUMMARY";
}

const VALID_JOURNAL_STATUSES = new Set(["POSTED", "REVERSED"]);
const CLOSING_SOURCE_TYPES = new Set(["fiscal_year_close", "fiscal_year_close_reversal"]);

function toDecimal(val: number | string | null | undefined): Decimal {
  if (val === null || val === undefined || val === "") return new Decimal(0);
  if (typeof val === "number" && !Number.isFinite(val)) return new Decimal(0);
  try {
    return new Decimal(val);
  } catch {
    return new Decimal(0);
  }
}

function roundDecimal(d: Decimal, decimals: number): number {
  return Number(d.toDecimalPlaces(decimals).toFixed(decimals));
}

function normalizeDigits(text: string): string {
  return text
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .toLowerCase()
    .trim();
}

function inferStandardParentCode(code: string): string | null {
  const clean = code.trim();
  if (!clean) return null;
  if (["1000", "2000", "3000", "4000", "5000"].includes(clean)) return null;
  if (clean.length === 4 && clean.endsWith("00")) return `${clean[0]}000`;
  if (clean.length === 4) return `${clean.slice(0, 2)}00`;
  if (clean.length > 4) return clean.slice(0, 4);
  return null;
}

function naturalSign(accountType: string): 1 | -1 {
  return accountType === "ASSET" || accountType === "EXPENSE" ? 1 : -1;
}

/**
 * Computes the complete hierarchical Trial Balance from accounts and journal lines.
 */
export function computeTrialBalance(
  accounts: readonly TrialBalanceAccountInput[],
  lines: readonly TrialBalanceJournalLineInput[],
  options: TrialBalanceComputeOptions = {},
): TrialBalanceResult {
  const fromDate = options.fromDate?.trim() || null;
  const toDate = options.toDate?.trim() || null;
  const costCenterId = options.costCenterId?.trim() || null;
  const excludeClosing = options.excludeClosingEntries ?? false;
  const decimals = Math.max(0, Math.min(6, options.precisionDecimals ?? 2));
  const tolerance = new Decimal(10).pow(-decimals).div(2);

  // 1. Index active accounts by id and code
  const activeAccounts = accounts.filter((a) => a.is_active !== false);
  const byId = new Map<string, TrialBalanceAccountInput>();
  const byCode = new Map<string, TrialBalanceAccountInput>();
  for (const acc of activeAccounts) {
    byId.set(acc.id, acc);
    byCode.set(acc.code.trim(), acc);
  }

  // 2. Accumulate direct opening & movement per account_id using Decimal
  interface DirectAccum {
    openingNet: Decimal;
    movementDebit: Decimal;
    movementCredit: Decimal;
    hasLines: boolean;
  }
  const directByAccountId = new Map<string, DirectAccum>();

  for (const line of lines) {
    if (!VALID_JOURNAL_STATUSES.has(line.status)) continue;
    if (excludeClosing && line.source_type && CLOSING_SOURCE_TYPES.has(line.source_type)) continue;
    if (costCenterId && line.cost_center_id !== costCenterId) continue;

    const entryDate = line.entry_date?.slice(0, 10) ?? "";
    if (!entryDate) continue;
    if (toDate && entryDate > toDate) continue;

    const debit = toDecimal(line.debit);
    const credit = toDecimal(line.credit);
    if (debit.isZero() && credit.isZero()) continue;

    let acc = directByAccountId.get(line.account_id);
    if (!acc) {
      acc = {
        openingNet: new Decimal(0),
        movementDebit: new Decimal(0),
        movementCredit: new Decimal(0),
        hasLines: false,
      };
      directByAccountId.set(line.account_id, acc);
    }
    acc.hasLines = true;

    if (fromDate && entryDate < fromDate) {
      acc.openingNet = acc.openingNet.plus(debit).minus(credit);
    } else {
      acc.movementDebit = acc.movementDebit.plus(debit);
      acc.movementCredit = acc.movementCredit.plus(credit);
    }
  }

  // 3. Build parent-child relationships
  const resolvedParentCode = new Map<string, string | null>();
  const childrenByCode = new Map<string, string[]>();

  for (const acc of activeAccounts) {
    const code = acc.code.trim();
    let pCode: string | null = null;
    if (acc.parent_id && byId.has(acc.parent_id)) {
      pCode = byId.get(acc.parent_id)!.code.trim();
    } else if (acc.parent_code && byCode.has(acc.parent_code.trim())) {
      pCode = acc.parent_code.trim();
    } else if (!acc.parent_id && !acc.parent_code) {
      const inferred = inferStandardParentCode(code);
      if (inferred && byCode.has(inferred)) {
        pCode = inferred;
      }
    }
    if (pCode === code) pCode = null;
    resolvedParentCode.set(code, pCode);
    if (pCode) {
      const list = childrenByCode.get(pCode) ?? [];
      list.push(code);
      childrenByCode.set(pCode, list);
    }
  }

  for (const list of childrenByCode.values()) {
    list.sort((a, b) => a.localeCompare(b));
  }

  // Compute tree depth with cycle guard
  const levelByCode = new Map<string, number>();
  const computeLevel = (code: string, stack = new Set<string>()): number => {
    if (levelByCode.has(code)) return levelByCode.get(code)!;
    if (stack.has(code)) return 1;
    stack.add(code);
    const pCode = resolvedParentCode.get(code) ?? null;
    const lvl = pCode ? computeLevel(pCode, stack) + 1 : 1;
    levelByCode.set(code, lvl);
    return lvl;
  };
  for (const acc of activeAccounts) {
    computeLevel(acc.code.trim());
  }

  // 4. Compute direct figures and grand totals (NEVER double-count parents)
  let grandOpeningDebit = new Decimal(0);
  let grandOpeningCredit = new Decimal(0);
  let grandMovementDebit = new Decimal(0);
  let grandMovementCredit = new Decimal(0);
  let grandClosingDebit = new Decimal(0);
  let grandClosingCredit = new Decimal(0);

  interface DirectAmounts {
    openingDebit: Decimal;
    openingCredit: Decimal;
    movementDebit: Decimal;
    movementCredit: Decimal;
    closingDebit: Decimal;
    closingCredit: Decimal;
    closingNet: Decimal;
    hasDirectPostings: boolean;
  }

  const directAmountsByCode = new Map<string, DirectAmounts>();
  let activePostableCount = 0;

  for (const acc of activeAccounts) {
    const code = acc.code.trim();
    const raw = directByAccountId.get(acc.id);
    const openingNet = raw ? raw.openingNet : new Decimal(0);
    const openingDebit = openingNet.gt(0) ? openingNet : new Decimal(0);
    const openingCredit = openingNet.lt(0) ? openingNet.neg() : new Decimal(0);

    const movementDebit = raw ? raw.movementDebit : new Decimal(0);
    const movementCredit = raw ? raw.movementCredit : new Decimal(0);

    const closingNet = openingNet.plus(movementDebit).minus(movementCredit);
    const closingDebit = closingNet.gt(0) ? closingNet : new Decimal(0);
    const closingCredit = closingNet.lt(0) ? closingNet.neg() : new Decimal(0);

    const hasDirectPostings = Boolean(raw?.hasLines);

    directAmountsByCode.set(code, {
      openingDebit,
      openingCredit,
      movementDebit,
      movementCredit,
      closingDebit,
      closingCredit,
      closingNet,
      hasDirectPostings,
    });

    grandOpeningDebit = grandOpeningDebit.plus(openingDebit);
    grandOpeningCredit = grandOpeningCredit.plus(openingCredit);
    grandMovementDebit = grandMovementDebit.plus(movementDebit);
    grandMovementCredit = grandMovementCredit.plus(movementCredit);
    grandClosingDebit = grandClosingDebit.plus(closingDebit);
    grandClosingCredit = grandClosingCredit.plus(closingCredit);

    if (
      !openingDebit.isZero() ||
      !openingCredit.isZero() ||
      !movementDebit.isZero() ||
      !movementCredit.isZero() ||
      !closingDebit.isZero() ||
      !closingCredit.isZero()
    ) {
      activePostableCount++;
    }
  }

  // 5. Roll up children into parents (post-order with cycle guard)
  interface RolledAmounts {
    openingDebit: Decimal;
    openingCredit: Decimal;
    movementDebit: Decimal;
    movementCredit: Decimal;
    closingDebit: Decimal;
    closingCredit: Decimal;
    closingNet: Decimal;
  }
  const rolledByCode = new Map<string, RolledAmounts>();

  const rollUp = (code: string, visiting = new Set<string>()): RolledAmounts => {
    if (rolledByCode.has(code)) return rolledByCode.get(code)!;
    const direct = directAmountsByCode.get(code)!;
    if (visiting.has(code)) {
      return {
        openingDebit: direct.openingDebit,
        openingCredit: direct.openingCredit,
        movementDebit: direct.movementDebit,
        movementCredit: direct.movementCredit,
        closingDebit: direct.closingDebit,
        closingCredit: direct.closingCredit,
        closingNet: direct.closingNet,
      };
    }
    visiting.add(code);

    let openingDebit = direct.openingDebit;
    let openingCredit = direct.openingCredit;
    let movementDebit = direct.movementDebit;
    let movementCredit = direct.movementCredit;
    let closingDebit = direct.closingDebit;
    let closingCredit = direct.closingCredit;
    let closingNet = direct.closingNet;

    for (const childCode of childrenByCode.get(code) ?? []) {
      const child = rollUp(childCode, visiting);
      openingDebit = openingDebit.plus(child.openingDebit);
      openingCredit = openingCredit.plus(child.openingCredit);
      movementDebit = movementDebit.plus(child.movementDebit);
      movementCredit = movementCredit.plus(child.movementCredit);
      closingDebit = closingDebit.plus(child.closingDebit);
      closingCredit = closingCredit.plus(child.closingCredit);
      closingNet = closingNet.plus(child.closingNet);
    }

    const res: RolledAmounts = {
      openingDebit,
      openingCredit,
      movementDebit,
      movementCredit,
      closingDebit,
      closingCredit,
      closingNet,
    };
    rolledByCode.set(code, res);
    return res;
  };

  let hasDirectPostingsOnSummary = false;
  const nodes: TrialBalanceNode[] = [];
  const nodeByCode = new Map<string, TrialBalanceNode>();

  const sortedAccounts = [...activeAccounts].sort((a, b) =>
    a.code.trim().localeCompare(b.code.trim()),
  );

  for (const acc of sortedAccounts) {
    const code = acc.code.trim();
    const direct = directAmountsByCode.get(code)!;
    const rolled = rollUp(code);
    const childrenCodes = childrenByCode.get(code) ?? [];
    const hasChildren = childrenCodes.length > 0;
    const isPostable = acc.is_postable !== false;
    const isSummary = !isPostable || hasChildren;
    const directOnSummary = isSummary && direct.hasDirectPostings;
    if (directOnSummary) hasDirectPostingsOnSummary = true;

    const openingD = roundDecimal(rolled.openingDebit, decimals);
    const openingC = roundDecimal(rolled.openingCredit, decimals);
    const movD = roundDecimal(rolled.movementDebit, decimals);
    const movC = roundDecimal(rolled.movementCredit, decimals);
    const closeD = roundDecimal(rolled.closingDebit, decimals);
    const closeC = roundDecimal(rolled.closingCredit, decimals);
    const closeNet = roundDecimal(rolled.closingNet, decimals);
    const natBal = roundDecimal(rolled.closingNet.times(naturalSign(acc.account_type)), decimals);

    const hasOpening =
      !rolled.openingDebit.abs().lte(tolerance) || !rolled.openingCredit.abs().lte(tolerance);
    const hasMovement =
      !rolled.movementDebit.abs().lte(tolerance) || !rolled.movementCredit.abs().lte(tolerance);
    const hasClosing =
      !rolled.closingDebit.abs().lte(tolerance) || !rolled.closingCredit.abs().lte(tolerance);

    const node: TrialBalanceNode = {
      id: acc.id,
      code,
      name_ar: acc.name_ar,
      account_type: acc.account_type,
      parent_id: acc.parent_id ?? null,
      parent_code: resolvedParentCode.get(code) ?? null,
      level: levelByCode.get(code) ?? 1,
      is_postable: isPostable,
      is_summary: isSummary,
      has_children: hasChildren,
      has_direct_postings: direct.hasDirectPostings,
      has_direct_postings_on_summary: directOnSummary,
      children_codes: childrenCodes,

      opening_debit: openingD,
      opening_credit: openingC,
      movement_debit: movD,
      movement_credit: movC,
      closing_debit: closeD,
      closing_credit: closeC,
      closing_net: closeNet,
      natural_balance: natBal,

      direct_opening_debit: roundDecimal(direct.openingDebit, decimals),
      direct_opening_credit: roundDecimal(direct.openingCredit, decimals),
      direct_movement_debit: roundDecimal(direct.movementDebit, decimals),
      direct_movement_credit: roundDecimal(direct.movementCredit, decimals),
      direct_closing_debit: roundDecimal(direct.closingDebit, decimals),
      direct_closing_credit: roundDecimal(direct.closingCredit, decimals),

      has_movement: hasMovement,
      has_opening: hasOpening,
      has_closing: hasClosing,
      is_zero_all: !hasOpening && !hasMovement && !hasClosing,
    };

    nodes.push(node);
    nodeByCode.set(code, node);
  }

  const makeCheck = (d: Decimal, c: Decimal): BalanceCheckResult => {
    const diff = d.minus(c).abs();
    return {
      debit: roundDecimal(d, decimals),
      credit: roundDecimal(c, decimals),
      difference: roundDecimal(diff, decimals),
      isBalanced: diff.lt(tolerance),
    };
  };

  const openingCheck = makeCheck(grandOpeningDebit, grandOpeningCredit);
  const movementCheck = makeCheck(grandMovementDebit, grandMovementCredit);
  const closingCheck = makeCheck(grandClosingDebit, grandClosingCredit);

  return {
    nodes,
    byCode: nodeByCode,
    totals: {
      opening: openingCheck,
      movement: movementCheck,
      closing: closingCheck,
      isAllBalanced: openingCheck.isBalanced && movementCheck.isBalanced && closingCheck.isBalanced,
      tolerance: tolerance.toNumber(),
      activePostableCount,
      totalAccountCount: nodes.length,
      hasDirectPostingsOnSummary,
    },
  };
}

/**
 * Filters Trial Balance nodes while preserving parent ancestors in tree mode
 * when a descendant matches, or returning flat filtered list.
 */
export function filterTrialBalanceNodes(
  nodes: readonly TrialBalanceNode[],
  byCode: ReadonlyMap<string, TrialBalanceNode>,
  filters: TrialBalanceFilterOptions,
): TrialBalanceNode[] {
  const query = normalizeDigits(filters.search ?? "");
  const typeFilter =
    filters.accountType && filters.accountType !== "ALL" ? filters.accountType : null;
  const scopeCodes =
    filters.accountScopeCodes && filters.accountScopeCodes.size > 0
      ? filters.accountScopeCodes
      : null;
  const levelFilter = filters.accountLevel ?? "ALL";

  const matchesSelf = (n: TrialBalanceNode): boolean => {
    if (typeFilter && n.account_type !== typeFilter) return false;
    if (scopeCodes && !scopeCodes.has(n.code)) return false;
    if (levelFilter === "POSTABLE" && !n.is_postable) return false;
    if (levelFilter === "SUMMARY" && !n.is_summary) return false;
    if (filters.onlyWithMovement && !n.has_movement) return false;
    if (filters.onlyWithBalance && !n.has_closing) return false;
    if (filters.hideZeroRows && n.is_zero_all) return false;
    if (query) {
      const codeNorm = normalizeDigits(n.code);
      const nameNorm = normalizeDigits(n.name_ar);
      if (!codeNorm.includes(query) && !nameNorm.includes(query)) return false;
    }
    return true;
  };

  // When searching or filtering to POSTABLE only, show matching nodes directly.
  // Otherwise, also include ancestors of matching nodes if they pass hideZero/type/scope,
  // so the tree hierarchy remains intact.
  const directMatches = new Set<string>();
  for (const n of nodes) {
    if (matchesSelf(n)) {
      directMatches.add(n.code);
    }
  }

  if (levelFilter === "POSTABLE") {
    return nodes.filter((n) => directMatches.has(n.code));
  }

  const visible = new Set<string>(directMatches);
  for (const code of directMatches) {
    let curr = byCode.get(code);
    const guard = new Set<string>();
    while (curr?.parent_code && !guard.has(curr.parent_code)) {
      guard.add(curr.parent_code);
      const parent = byCode.get(curr.parent_code);
      if (!parent) break;
      if (!typeFilter || parent.account_type === typeFilter) {
        if (!scopeCodes || scopeCodes.has(parent.code)) {
          visible.add(parent.code);
        }
      }
      curr = parent;
    }
  }

  return nodes.filter((n) => visible.has(n.code));
}

/**
 * Computes totals for a filtered list of Trial Balance nodes without double-counting
 * parent and child rows.
 * - When `levelFilter === "SUMMARY"`, sums only top-most visible nodes (whose parent is not in the list).
 * - Otherwise, sums `direct_*` fields across the visible nodes.
 */
export function computeVisibleTotals(
  filteredNodes: readonly TrialBalanceNode[],
  options: { levelFilter?: "ALL" | "POSTABLE" | "SUMMARY"; precisionDecimals?: number } = {},
): {
  opening: BalanceCheckResult;
  movement: BalanceCheckResult;
  closing: BalanceCheckResult;
} {
  const decimals = Math.max(0, Math.min(6, options.precisionDecimals ?? 2));
  const tolerance = new Decimal(10).pow(-decimals).div(2);
  const visibleCodes = new Set(filteredNodes.map((n) => n.code));

  let opD = new Decimal(0);
  let opC = new Decimal(0);
  let mvD = new Decimal(0);
  let mvC = new Decimal(0);
  let clD = new Decimal(0);
  let clC = new Decimal(0);

  for (const n of filteredNodes) {
    if (options.levelFilter === "SUMMARY") {
      if (n.parent_code && visibleCodes.has(n.parent_code)) continue;
      opD = opD.plus(n.opening_debit);
      opC = opC.plus(n.opening_credit);
      mvD = mvD.plus(n.movement_debit);
      mvC = mvC.plus(n.movement_credit);
      clD = clD.plus(n.closing_debit);
      clC = clC.plus(n.closing_credit);
    } else {
      opD = opD.plus(n.direct_opening_debit);
      opC = opC.plus(n.direct_opening_credit);
      mvD = mvD.plus(n.direct_movement_debit);
      mvC = mvC.plus(n.direct_movement_credit);
      clD = clD.plus(n.direct_closing_debit);
      clC = clC.plus(n.direct_closing_credit);
    }
  }

  const make = (d: Decimal, c: Decimal): BalanceCheckResult => {
    const diff = d.minus(c).abs();
    return {
      debit: roundDecimal(d, decimals),
      credit: roundDecimal(c, decimals),
      difference: roundDecimal(diff, decimals),
      isBalanced: diff.lt(tolerance),
    };
  };

  return {
    opening: make(opD, opC),
    movement: make(mvD, mvC),
    closing: make(clD, clC),
  };
}

/**
 * Applies tree collapse state: hides descendants of any collapsed node.
 */
export function applyTreeCollapse(
  nodes: readonly TrialBalanceNode[],
  collapsedCodes: ReadonlySet<string>,
  byCode: ReadonlyMap<string, TrialBalanceNode>,
): TrialBalanceNode[] {
  if (collapsedCodes.size === 0) return [...nodes];
  return nodes.filter((node) => {
    let curr: TrialBalanceNode | undefined = node;
    const guard = new Set<string>();
    while (curr?.parent_code && !guard.has(curr.parent_code)) {
      if (collapsedCodes.has(curr.parent_code)) return false;
      guard.add(curr.parent_code);
      curr = byCode.get(curr.parent_code);
    }
    return true;
  });
}
