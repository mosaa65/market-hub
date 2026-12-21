import assert from "node:assert/strict";
import test from "node:test";
import { ValidationError } from "../../../core/errors/domain-error";
import type { ServerSession } from "../../../core/auth/session-context";
import { SalesService } from "./sales.service";

function makeSession(): ServerSession {
  return {
    userId: "u-owner",
    role: "owner",
    email: "owner@example.com",
    claims: { sub: "u-owner" },
  } as unknown as ServerSession;
}

test("(M3) SalesService.createSale rejects discount greater than subtotal", async () => {
  const txRunner = {
    withTransaction: async (fn: (tx: unknown) => Promise<unknown>) => fn({}),
  };
  const identityRepo = {
    hasRole: async () => true,
  };
  const salesRepo = {
    getLineUomSnapshot: async () => null,
    findZeroCostProducts: async () => [],
  };
  const service = new SalesService(
    txRunner as never,
    salesRepo as never,
    {} as never,
    identityRepo as never,
    { assertPeriodOpen: async () => undefined } as never,
    {} as never,
  );

  await assert.rejects(
    () =>
      service.createSale(makeSession(), {
        warehouseId: "11111111-1111-4111-8111-111111111111",
        paymentMethod: "cash",
        discount: 105,
        paid: 0,
        items: [
          {
            productId: "22222222-2222-4222-8222-222222222222",
            quantity: 1,
            unitPrice: 100,
            taxRate: 15,
          },
        ],
      } as never),
    ValidationError,
  );
});

test("SalesService.createSale rejects a line sold at zero price", async () => {
  const service = new SalesService(
    { withTransaction: async (fn: (tx: unknown) => Promise<unknown>) => fn({}) } as never,
    { getLineUomSnapshot: async () => null, findZeroCostProducts: async () => [] } as never,
    {} as never,
    { hasRole: async () => true } as never,
    { assertPeriodOpen: async () => undefined } as never,
    {} as never,
  );

  await assert.rejects(
    () =>
      service.createSale(makeSession(), {
        warehouseId: "11111111-1111-4111-8111-111111111111",
        paymentMethod: "cash",
        paid: 0,
        items: [
          {
            productId: "22222222-2222-4222-8222-222222222222",
            quantity: 1,
            unitPrice: 0,
            name: "سكر",
          },
        ],
      } as never),
    (err: unknown) => err instanceof ValidationError && /سعر صفر/.test(err.message),
  );
});

test("SalesService.createSale rejects a product whose recorded cost is zero", async () => {
  const service = new SalesService(
    { withTransaction: async (fn: (tx: unknown) => Promise<unknown>) => fn({}) } as never,
    { getLineUomSnapshot: async () => null, findZeroCostProducts: async () => ["أرز"] } as never,
    {} as never,
    { hasRole: async () => true } as never,
    { assertPeriodOpen: async () => undefined } as never,
    {} as never,
  );

  await assert.rejects(
    () =>
      service.createSale(makeSession(), {
        warehouseId: "11111111-1111-4111-8111-111111111111",
        paymentMethod: "cash",
        paid: 0,
        items: [
          {
            productId: "22222222-2222-4222-8222-222222222222",
            quantity: 1,
            unitPrice: 50,
          },
        ],
      } as never),
    (err: unknown) =>
      err instanceof ValidationError && /التكلفة صفر/.test(err.message) && /أرز/.test(err.message),
  );
});
