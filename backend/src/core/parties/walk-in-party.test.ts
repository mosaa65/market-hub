import { test } from "node:test";
import assert from "node:assert/strict";
import { assertWalkInFullyPaid, normalizeWalkInName, resolveWalkInParty } from "./walk-in-party";

function fakeTx(rows: unknown[]) {
  return { query: async () => ({ rows }) } as never;
}

test("normalizes walk-in names: trims, collapses spaces, caps length", () => {
  assert.equal(normalizeWalkInName("  أبو   أحمد  "), "أبو أحمد");
  assert.equal(normalizeWalkInName("   "), null);
  assert.equal(normalizeWalkInName(null), null);
  assert.equal(normalizeWalkInName("x".repeat(120))?.length, 80);
});

test("walk-in documents must be fully paid", () => {
  assert.doesNotThrow(() =>
    assertWalkInFullyPaid("customers", { remaining: 0, paymentMethod: "cash" }),
  );
  assert.throws(() => assertWalkInFullyPaid("customers", { remaining: 10, paymentMethod: "cash" }));
  assert.throws(() =>
    assertWalkInFullyPaid("suppliers", { remaining: 0, paymentMethod: "credit" }),
  );
});

test("walk-in names attach only to the system cash party", async () => {
  assert.equal(await resolveWalkInParty(fakeTx([{ is_system: true }]), "customers", "c1"), "c1");
  await assert.rejects(resolveWalkInParty(fakeTx([{ is_system: false }]), "customers", "c2"));
  assert.equal(await resolveWalkInParty(fakeTx([{ id: "cash" }]), "suppliers", null), "cash");
});
