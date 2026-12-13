/**
 * Account hierarchy helpers for General Ledger filtering.
 *
 * When a user filters the General Ledger by a summary / group account
 * (is_postable = false, e.g. 1100 «النقدية والأرصدة بالبنوك وما في حكمها»),
 * we expand the selection to include the account itself plus all descendant
 * sub-accounts in the chart-of-accounts tree.
 */

export interface AccountHierarchyNode {
  id?: string | null;
  code: string;
  parent_id?: string | null;
  parent_code?: string | null;
  is_postable?: boolean | null;
}

export interface AccountFilterScope {
  codes: Set<string>;
  ids: string[];
  isSummary: boolean;
  childCount: number;
}

/**
 * Fallback parent-code inference used ONLY when an account row has neither
 * `parent_id` nor `parent_code`. Keeps standard 4-digit / >4-digit COA
 * conventions working even on partially linked rows.
 */
export function inferStandardParentCode(code: string): string | null {
  const clean = code.trim();
  if (!clean) return null;
  if (["1000", "2000", "3000", "4000", "5000"].includes(clean)) {
    return null;
  }
  if (clean.length === 4 && clean.endsWith("00")) {
    return `${clean[0]}000`;
  }
  if (clean.length === 4) {
    return `${clean.slice(0, 2)}00`;
  }
  if (clean.length > 4) {
    return clean.slice(0, 4);
  }
  return null;
}

export function resolveAccountFilterScope(
  accounts: readonly AccountHierarchyNode[],
  selectedCode: string,
): AccountFilterScope {
  const target = selectedCode.trim();
  if (!target) {
    return { codes: new Set<string>(), ids: [], isSummary: false, childCount: 0 };
  }

  const byId = new Map<string, AccountHierarchyNode>();
  const byCode = new Map<string, AccountHierarchyNode>();

  for (const acc of accounts) {
    const code = acc.code.trim();
    if (!code) continue;
    byCode.set(code, acc);
    if (acc.id) {
      byId.set(acc.id, acc);
    }
  }

  const childrenByCode = new Map<string, Set<string>>();
  for (const acc of accounts) {
    const code = acc.code.trim();
    if (!code) continue;

    let parentCode: string | null = null;
    if (acc.parent_id && byId.has(acc.parent_id)) {
      parentCode = byId.get(acc.parent_id)!.code.trim();
    } else if (acc.parent_code && acc.parent_code.trim()) {
      parentCode = acc.parent_code.trim();
    } else if (!acc.parent_id && !acc.parent_code) {
      parentCode = inferStandardParentCode(code);
    }

    if (parentCode && parentCode !== code) {
      let children = childrenByCode.get(parentCode);
      if (!children) {
        children = new Set<string>();
        childrenByCode.set(parentCode, children);
      }
      children.add(code);
    }
  }

  const visited = new Set<string>([target]);
  const queue: string[] = [target];
  while (queue.length > 0) {
    const current = queue.shift()!;
    const children = childrenByCode.get(current);
    if (!children) continue;
    for (const childCode of children) {
      if (!visited.has(childCode)) {
        visited.add(childCode);
        queue.push(childCode);
      }
    }
  }

  const ids: string[] = [];
  for (const code of visited) {
    const node = byCode.get(code);
    if (node?.id) {
      ids.push(node.id);
    }
  }

  const selectedNode = byCode.get(target);
  const childCount = Math.max(0, visited.size - 1);
  const isSummary = selectedNode?.is_postable === false || childCount > 0;

  return { codes: visited, ids, isSummary, childCount };
}
