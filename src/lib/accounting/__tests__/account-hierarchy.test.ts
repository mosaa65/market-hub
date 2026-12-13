/**
 * Account hierarchy expansion rules for General Ledger filtering.
 * Run: npx tsx src/lib/accounting/__tests__/account-hierarchy.test.ts
 */
import assert from "node:assert/strict";
import { resolveAccountFilterScope, type AccountHierarchyNode } from "../account-hierarchy";

const accounts: AccountHierarchyNode[] = [
  { id: "id-1000", code: "1000", parent_id: null, is_postable: false },
  { id: "id-1100", code: "1100", parent_id: "id-1000", is_postable: false },
  { id: "id-1101", code: "1101", parent_id: "id-1100", is_postable: true },
  { id: "id-1111", code: "1111", parent_id: "id-1100", is_postable: false },
  { id: "id-1111001", code: "1111001", parent_id: "id-1111", is_postable: true },
  { id: "id-1131", code: "1131", parent_id: "id-1100", is_postable: true },
  { id: "id-1200", code: "1200", parent_id: "id-1000", is_postable: false },
  // 1132 belongs explicitly to 1200 via parent_id despite starting with "11"
  { id: "id-1132", code: "1132", parent_id: "id-1200", is_postable: true },
  { id: "id-1211", code: "1211", parent_id: "id-1200", is_postable: true },
  { id: "id-5000", code: "5000", parent_id: null, is_postable: false },
  { id: "id-5100", code: "5100", parent_id: "id-5000", is_postable: false },
  { id: "id-5111", code: "5111", parent_id: "id-5100", is_postable: true },
  { id: "id-5200", code: "5200", parent_id: "id-5000", is_postable: false },
  { id: "id-5211", code: "5211", parent_id: "id-5200", is_postable: true },
  // 5250 belongs to 5100 (manufacturing direct cost group)
  { id: "id-5250", code: "5250", parent_id: "id-5100", is_postable: false },
  { id: "id-5251", code: "5251", parent_id: "id-5250", is_postable: true },
];

// 1. Filtering on 1100 (النقدية في الصندوق وما في حكمها) expands to all descendants
const cashGroup = resolveAccountFilterScope(accounts, "1100");
assert.equal(cashGroup.isSummary, true);
assert.equal(cashGroup.childCount, 4);
assert.deepEqual([...cashGroup.codes].sort(), ["1100", "1101", "1111", "1111001", "1131"]);
assert.equal(cashGroup.codes.has("1132"), false, "1132 belongs to 1200, not 1100");
assert.equal(cashGroup.ids.length, 5);

// 2. Filtering on root 1000 (الأصول) expands recursively through all levels
const assetsRoot = resolveAccountFilterScope(accounts, "1000");
assert.equal(assetsRoot.isSummary, true);
assert.deepEqual([...assetsRoot.codes].sort(), [
  "1000",
  "1100",
  "1101",
  "1111",
  "1111001",
  "1131",
  "1132",
  "1200",
  "1211",
]);

// 3. parent_id precedence: 5100 owns 5250 -> 5251, while 5200 owns only 5211
const cogsGroup = resolveAccountFilterScope(accounts, "5100");
assert.deepEqual([...cogsGroup.codes].sort(), ["5100", "5111", "5250", "5251"]);
const payrollGroup = resolveAccountFilterScope(accounts, "5200");
assert.deepEqual([...payrollGroup.codes].sort(), ["5200", "5211"]);

// 4. Leaf account returns only itself
const leaf = resolveAccountFilterScope(accounts, "1101");
assert.equal(leaf.isSummary, false);
assert.equal(leaf.childCount, 0);
assert.deepEqual([...leaf.codes], ["1101"]);
assert.deepEqual(leaf.ids, ["id-1101"]);

// 5. Fallback inference when parent_id is null
const partialTree: AccountHierarchyNode[] = [
  { id: "p-1", code: "1100", parent_id: null, is_postable: false },
  { id: "p-2", code: "1101", parent_id: null, is_postable: true },
  { id: "p-3", code: "1101001", parent_id: null, is_postable: true },
];
const inferred = resolveAccountFilterScope(partialTree, "1100");
assert.deepEqual([...inferred.codes].sort(), ["1100", "1101", "1101001"]);

// 6. Cycle safety
const cyclic: AccountHierarchyNode[] = [
  { id: "a", code: "A", parent_id: "b", is_postable: false },
  { id: "b", code: "B", parent_id: "a", is_postable: false },
];
const cycleScope = resolveAccountFilterScope(cyclic, "A");
assert.deepEqual([...cycleScope.codes].sort(), ["A", "B"]);

// 7. Empty code returns empty scope
const emptyScope = resolveAccountFilterScope(accounts, "");
assert.equal(emptyScope.codes.size, 0);
assert.equal(emptyScope.ids.length, 0);
assert.equal(emptyScope.isSummary, false);

console.log("All account-hierarchy checks passed");
