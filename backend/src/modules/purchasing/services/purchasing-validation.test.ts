import assert from "node:assert/strict";
import test from "node:test";
import { ValidationError } from "../../../core/errors/domain-error";
import type { ServerSession } from "../../../core/auth/session-context";
import { PurchasingService } from "./purchasing.service";

function makeSession(): ServerSession {
  return {
    userId: "u-owner",
    role: "owner",
    email: "owner@example.com",
    claims: { sub: "u-owner" },
  } as unknown as ServerSession;
}

test("(M3) PurchasingService.createPurchase rejects discount greater than subtotal", async () => {
  const txRunner = {
    withTransaction: async (fn: (tx: unknown) => Promise<unknown>) => fn({}),
  };
  const identityRepo = {
    hasRole: async () => true,
  };
  const purchasingRepo = {
    getLineUomSnapshot: async () => null,
  };
  const service = new PurchasingService(
    txRunner as never,
    purchasingRepo as never,
    {} as never,
    identityRepo as never,
    { assertPeriodOpen: async () => undefined } as never,
  );

  await assert.rejects(
    () =>
      service.createPurchase(makeSession(), {
        warehouseId: "11111111-1111-4111-8111-111111111111",
        supplierId: "33333333-3333-4333-8333-333333333333",
        paymentMethod: "cash",
        discount: 120,
        paid: 0,
        items: [
          {
            productId: "22222222-2222-4222-8222-222222222222",
            quantity: 1,
            unitCost: 100,
            taxRate: 15,
          },
        ],
      } as never),
    ValidationError,
  );
});

test("PurchasingService.createPurchase rejects a line bought at zero cost", async () => {
  const service = new PurchasingService(
    { withTransaction: async (fn: (tx: unknown) => Promise<unknown>) => fn({}) } as never,
    { getLineUomSnapshot: async () => null } as never,
    {} as never,
    { hasRole: async () => true } as never,
    { assertPeriodOpen: async () => undefined } as never,
  );

  await assert.rejects(
    () =>
      service.createPurchase(makeSession(), {
        warehouseId: "11111111-1111-4111-8111-111111111111",
        supplierId: "33333333-3333-4333-8333-333333333333",
        paymentMethod: "cash",
        paid: 0,
        items: [
          {
            productId: "22222222-2222-4222-8222-222222222222",
            quantity: 2,
            unitCost: 0,
          },
        ],
      } as never),
    (err: unknown) => err instanceof ValidationError && /سعر صفر/.test(err.message),
  );
});
