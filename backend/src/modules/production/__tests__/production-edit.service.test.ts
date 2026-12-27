/**
 * اختبارات وحدة تعديل تشغيلات الإنتاج (ProductionService.getOrderEditContext / updateProductionOrder).
 * التشغيل: npx tsx backend/src/modules/production/__tests__/production-edit.service.test.ts
 */
import assert from "node:assert/strict";
import { ProductionService } from "../services/production.service";
import {
  AuthorizationError,
  BusinessRuleError,
  NotFoundError,
  ValidationError,
} from "../../../core/errors/domain-error";
import type { ServerSession } from "../../../core/auth/session-context";

let failures = 0;
async function check(label: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    console.log(`✓ ${label}`);
  } catch (err) {
    failures++;
    console.error(`✗ ${label}\n  ${(err as Error).stack ?? (err as Error).message}`);
  }
}

const session: ServerSession = {
  userId: "11111111-1111-4111-8111-111111111111",
  role: "authenticated",
  claims: {},
};

const ORDER_ID = "22222222-2222-4222-8222-222222222222";
const WH_ID = "33333333-3333-4333-8333-333333333333";
const RAW_PROD_ID = "44444444-4444-4444-8444-444444444444";
const FIN_PROD_ID = "55555555-5555-4555-8555-555555555555";
const UOM_KG = "66666666-6666-4666-8666-666666666666";
const EXP_CAT_ID = "77777777-7777-4777-8777-777777777777";
const EXP_LINE_NEW_ID = "88888888-8888-4888-8888-888888888888";
const EXP_ENTRY_OLD_ID = "99999999-9999-4999-8999-999999999999";
const EXP_ENTRY_NEW_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ALLOC_NEW_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function buildServiceFixture(overrides?: {
  roles?: string[];
  header?: Record<string, any> | null;
  blockers?: string[];
  postFailAfterGuc?: boolean;
}) {
  const calls: Array<{ name: string; args?: any }> = [];
  const roles = new Set(overrides?.roles ?? ["accountant"]);

  let currentRevision = overrides?.header ? Number(overrides.header.revision_count ?? 1) : 1;

  const mockHeader =
    overrides?.header === null
      ? null
      : {
          id: ORDER_ID,
          order_number: "PO-00042",
          status: "POSTED",
          warehouse_id: WH_ID,
          cost_center_id: null,
          production_date: "2026-04-01",
          material_cost: "1000.00",
          conversion_cost: "200.00",
          total_cost: "1200.00",
          output_cost: "1200.00",
          abnormal_loss_cost: "0.00",
          notes: "تشغيلة أولى",
          completed_at: "2026-04-01T10:00:00.000Z",
          created_at: "2026-04-01T09:50:00.000Z",
          revision_count: currentRevision,
          last_edited_at: null,
          last_edited_by: null,
          last_edit_reason: null,
          ...overrides?.header,
        };

  let seq = 0;
  const fakeTx = {
    query: async (sql: string, params?: any[]) => {
      calls.push({ name: "tx.query", args: { sql: sql.trim().split("\n")[0], params } });

      if (sql.includes("set_config('app.production_edit'")) {
        return { rows: [] };
      }
      if (sql.includes("FROM public.stock_movements") && sql.includes("production_material")) {
        return {
          rows: [{ id: "mov-mat-new", total_cost: "1500.00", unit_cost: "100.00" }],
        };
      }
      if (sql.includes("FROM public.stock_movements") && sql.includes("production_output")) {
        return { rows: [{ id: "mov-out-new", total_cost: "1750.00" }] };
      }
      if (sql.includes("FROM public.expense_categories c")) {
        return {
          rows: [{ id: EXP_CAT_ID, label: "أجور عمال", account_code: "5251" }],
        };
      }
      if (sql.includes("INSERT INTO public.expense_entries")) {
        return { rows: [{ id: EXP_ENTRY_NEW_ID }] };
      }
      if (sql.includes("INSERT INTO public.expense_lines")) {
        return { rows: [{ id: EXP_LINE_NEW_ID }] };
      }
      if (sql.includes("INSERT INTO public.audit_logs")) {
        return { rows: [] };
      }
      return { rows: [] };
    },
  };

  const txRunner = {
    withTransaction: async <T>(cb: (tx: any) => Promise<T>): Promise<T> => cb(fakeTx),
  } as any;

  const identityRepo = {
    hasRole: async (_tx: any, _userId: string, role: string) => roles.has(role),
  } as any;

  const periodChecks: string[] = [];
  const reversedJournals: Array<{ entryId: string; reason: string }> = [];
  const createdJournals: Array<{
    sourceType: string;
    memo: string;
    debitTotal: number;
    lines: any[];
  }> = [];

  const accountingService = {
    assertPeriodOpen: async (_tx: any, date: string | null) => {
      if (date) periodChecks.push(date);
    },
    reverseJournalEntryInner: async (
      _tx: any,
      _session: ServerSession,
      input: { entryId: string; reason: string },
    ) => {
      seq++;
      reversedJournals.push({ entryId: input.entryId, reason: input.reason });
      return { reversalId: `rev-je-${seq}`, reversalNumber: `JV-REV-${seq}` };
    },
    createJournalEntryInner: async (_tx: any, _session: ServerSession, input: any) => {
      seq++;
      const debitTotal = (input.lines ?? []).reduce(
        (s: number, l: any) => s + Number(l.debit ?? 0),
        0,
      );
      createdJournals.push({
        sourceType: input.sourceType,
        memo: input.memo,
        debitTotal,
        lines: input.lines ?? [],
      });
      return { entryId: `new-je-${seq}`, entryNumber: `JV-${seq}` };
    },
  } as any;

  const stockDeltas: Array<{ signedQty: number; unitCost: number | null; sourceType: string }> = [];
  const stockEngine = {
    postStockDelta: async (_tx: any, input: any) => {
      stockDeltas.push({
        signedQty: input.signedQty,
        unitCost: input.unitCost,
        sourceType: input.sourceType,
      });
      const unitCost = Number(input.unitCost ?? 0);
      const layerDelta =
        Math.round((Number(input.signedQty) * unitCost + Number.EPSILON) * 100) / 100;
      return { unitCost, totalCost: Math.abs(layerDelta), layerDelta };
    },
  } as any;

  const stockRepo = {
    lockInventoryQty: async () => 500,
    productCostPrice: async () => 100,
  } as any;

  const expensesRepo = {
    nextExpenseNumber: async () => "EXP-0099",
    resolveVesselAccountCode: async () => "1101",
  } as any;

  const productionRepo = {
    getBaseCurrency: async () => "YER",
    lockProductionOrderForEdit: async () =>
      mockHeader ? { ...mockHeader, revision_count: currentRevision } : null,
    getOrderMaterialsSnapshot: async () => [
      {
        id: "mat-old-1",
        product_id: RAW_PROD_ID,
        product_name: "قمح بلدي",
        entered_quantity: "10",
        uom_id: UOM_KG,
        base_uom_id: UOM_KG,
        uom_conversion_factor: "1",
        base_quantity: "10",
        mass_kg: "10",
        unit_cost: "100",
        total_cost: "1000",
        inventory_account_code: "1311",
        stock_movement_id: "mov-mat-old-1",
        batches: [],
      },
    ],
    getOrderOutputsSnapshot: async () => [
      {
        id: "out-old-1",
        product_id: FIN_PROD_ID,
        product_name: "دقيق فاخر",
        item_class: "FINISHED_GOOD",
        entered_quantity: "8",
        uom_id: UOM_KG,
        base_uom_id: UOM_KG,
        uom_conversion_factor: "1",
        base_quantity: "8",
        mass_kg: "8",
        allocation_value_per_base: "1",
        allocated_cost: "1200",
        actual_stock_cost: "1200",
        unit_cost: "150",
        inventory_account_code: "1313",
        batch_id: "batch-out-old-1",
        batch_number: "PO-00042-01",
        expiry_date: null,
        stock_movement_id: "mov-out-old-1",
      },
    ],
    getOrderAllocationsSnapshot: async () => [
      {
        id: "alloc-old-1",
        expense_line_id: "exp-line-old-1",
        expense_entry_id: EXP_ENTRY_OLD_ID,
        category_id: EXP_CAT_ID,
        category_name: "أجور عمال",
        reference: "EXP-0050",
        expense_date: "2026-04-01",
        account_code: "5251",
        account_name_ar: "أجور عمال",
        description: "أجر وردية",
        net_amount: "200",
        available_amount: "0",
        amount: "200",
        allocation_basis: "تحميل مباشر",
        note: null,
        journal_entry_id: "je-alloc-old-1",
        is_direct_cost: true,
        vessel_account_code: "1101",
        cashbox_id: null,
        bank_account_id: null,
        payment_method_id: "cash",
        payment_method: "cash",
      },
    ],
    getOrderLossesSnapshot: async () => [],
    getOrderJournalsSnapshot: async () => [],
    getOrderRevisions: async () => [],
    checkProductionOrderBlockers: async () => overrides?.blockers ?? [],
    findAllOrderJournalEntriesToReverse: async () => [
      {
        id: "je-comp-old",
        entry_date: "2026-04-01",
        source_type: "production_completion",
        source_id: ORDER_ID,
      },
      {
        id: "je-alloc-old",
        entry_date: "2026-04-01",
        source_type: "production_expense_allocation",
        source_id: "alloc-old-1",
      },
      {
        id: "je-mat-old",
        entry_date: "2026-04-01",
        source_type: "production_material_issue",
        source_id: ORDER_ID,
      },
    ],
    findInlineDirectCostEntries: async () => [
      {
        expense_entry_id: EXP_ENTRY_OLD_ID,
        reference: "EXP-0050",
        je_id: "je-dc-pay-old",
        je_date: "2026-04-01",
      },
    ],
    markProductionMovementsSuperseded: async (_tx: any, orderId: string, movementIds: string[]) => {
      calls.push({ name: "markProductionMovementsSuperseded", args: { orderId, movementIds } });
    },
    restoreBatchesAndDeleteOrderDetails: async (_tx: any, orderId: string) => {
      calls.push({ name: "restoreBatchesAndDeleteOrderDetails", args: { orderId } });
    },
    markDirectCostExpensesReversed: async (_tx: any, expenseEntryIds: string[]) => {
      calls.push({ name: "markDirectCostExpensesReversed", args: { expenseEntryIds } });
    },
    updateOrderHeaderForEdit: async (_tx: any, args: any) => {
      calls.push({ name: "updateOrderHeaderForEdit", args });
      currentRevision = args.revisionCount;
      if (overrides?.postFailAfterGuc) {
        throw new Error("simulated DB error mid-repost");
      }
    },
    loadBatchSettings: async () => ({ strategy: "FEFO", preventExpired: true }),
    loadDefaultDieselProductId: async () => null,
    getProduct: async (_tx: any, id: string) => {
      if (id === RAW_PROD_ID) {
        return {
          id: RAW_PROD_ID,
          name: "Wheat",
          name_ar: "قمح بلدي",
          item_class: "RAW_MATERIAL",
          item_nature: "STOCK",
          inventory_policy: "TRACKED",
          tracking: "NONE",
          is_custody_item: false,
          base_uom_id: UOM_KG,
          unit_id: UOM_KG,
          inventory_account_code: "1311",
        };
      }
      if (id === FIN_PROD_ID) {
        return {
          id: FIN_PROD_ID,
          name: "Flour",
          name_ar: "دقيق فاخر",
          item_class: "FINISHED_GOOD",
          item_nature: "STOCK",
          inventory_policy: "TRACKED",
          tracking: "BATCH",
          is_custody_item: false,
          base_uom_id: UOM_KG,
          unit_id: UOM_KG,
          inventory_account_code: "1313",
        };
      }
      return null;
    },
    toBaseUnits: async (_tx: any, _productId: string, qty: number) => qty,
    calculateMassKg: async (_tx: any, _productId: string, baseQty: number) => baseQty,
    insertProductionMaterial: async () => "mat-new-1",
    updateMaterialCostAndMovement: async () => {},
    findExpenseLineForAllocation: async () => ({
      lineId: EXP_LINE_NEW_ID,
      entryId: EXP_ENTRY_NEW_ID,
      entryReference: "EXP-0099",
      expenseDate: "2026-04-02",
      costCenterId: null,
      status: "PAID",
      accountCode: "5251",
      netAmount: 250,
      availableAmount: 250,
    }),
    insertCostAllocation: async () => ALLOC_NEW_ID,
    updateAllocationJournal: async () => {},
    findDefaultMassUomId: async () => UOM_KG,
    insertProductionLoss: async (_tx: any, l: any) => {
      calls.push({ name: "insertProductionLoss", args: l });
    },
    insertProductionOutput: async () => "out-new-1",
    insertOutputBatch: async () => "batch-out-new-1",
    updateOutputCostAndMovement: async () => {},
    updateOrderPosted: async (_tx: any, args: any) => {
      calls.push({ name: "updateOrderPosted", args });
    },
    insertOrderRevision: async (_tx: any, args: any) => {
      calls.push({ name: "insertOrderRevision", args });
      return "rev-row-1";
    },
  } as any;

  const service = new ProductionService(
    txRunner,
    productionRepo,
    expensesRepo,
    stockRepo,
    stockEngine,
    identityRepo,
    accountingService,
  );

  return { service, calls, periodChecks, reversedJournals, createdJournals, stockDeltas };
}

const validDto = {
  warehouseId: WH_ID,
  costCenterId: null,
  productionDate: "2026-04-02",
  notes: "تعديل الكمية والتكلفة",
  editReason: "تصحيح كمية المواد المصروفة",
  expectedRevision: 1,
  materials: [{ product_id: RAW_PROD_ID, quantity: 15, uom_id: UOM_KG, batch_id: null }],
  outputs: [
    {
      product_id: FIN_PROD_ID,
      quantity: 12,
      uom_id: UOM_KG,
      allocation_value_per_base: 1,
      batch_number: "PO-00042-01",
      expiry_date: null,
    },
  ],
  expenses: [],
  directCosts: [
    {
      category_id: EXP_CAT_ID,
      amount: 250,
      payment_method: "cash",
      payment_method_id: "cash",
      note: "أجر إضافي",
    },
  ],
  losses: [
    {
      loss_type: "NORMAL" as const,
      quantity: 1,
      uom_id: null,
      product_id: FIN_PROD_ID,
      reason: "فاقد تعبئة عادي",
    },
  ],
};

async function main() {
  await check("1. مستخدم المستودع (warehouse) ممنوع من التعديل أو فتح سياق التعديل", async () => {
    const { service } = buildServiceFixture({ roles: ["warehouse"] });
    await assert.rejects(() => service.getOrderEditContext(session, ORDER_ID), AuthorizationError);
    await assert.rejects(
      () => service.updateProductionOrder(session, ORDER_ID, validDto as any),
      AuthorizationError,
    );
  });

  await check("2. المحاسب والمدير والمالك مسموح لهم بفتح سياق التعديل", async () => {
    for (const r of ["owner", "manager", "accountant"]) {
      const { service } = buildServiceFixture({ roles: [r] });
      const ctx = await service.getOrderEditContext(session, ORDER_ID);
      assert.equal(ctx.canEdit, true);
      assert.equal(ctx.order.order_number, "PO-00042");
    }
  });

  await check("3. التحقق من صحة المدخلات (السبب، الصرف الذاتي، وجود الأمر)", async () => {
    const { service } = buildServiceFixture();
    await assert.rejects(
      () =>
        service.updateProductionOrder(session, ORDER_ID, { ...validDto, editReason: "  " } as any),
      ValidationError,
    );
    await assert.rejects(
      () =>
        service.updateProductionOrder(session, ORDER_ID, {
          ...validDto,
          outputs: [{ ...validDto.outputs[0], product_id: RAW_PROD_ID }],
        } as any),
      BusinessRuleError,
    );
    const { service: notFoundSvc } = buildServiceFixture({ header: null });
    await assert.rejects(
      () => notFoundSvc.updateProductionOrder(session, ORDER_ID, validDto as any),
      NotFoundError,
    );
  });

  await check("4. رفض التعديل عند تعارض النسخة (Optimistic Locking)", async () => {
    const { service } = buildServiceFixture({ header: { revision_count: 3 } });
    await assert.rejects(
      () =>
        service.updateProductionOrder(session, ORDER_ID, {
          ...validDto,
          expectedRevision: 2,
        } as any),
      (err: any) => err instanceof BusinessRuleError && err.message.includes("النسخة الحالية 3"),
    );
  });

  await check("5. رفض التعديل عند وجود مانع تشغيلي (Blocker)", async () => {
    const { service } = buildServiceFixture({
      blockers: ["تم صرف أو بيع جزء من دفعة الناتج بعد الترحيل"],
    });
    const ctx = await service.getOrderEditContext(session, ORDER_ID);
    assert.equal(ctx.canEdit, false);
    assert.equal(ctx.blockers.length, 1);
    await assert.rejects(
      () => service.updateProductionOrder(session, ORDER_ID, validDto as any),
      (err: any) => err instanceof BusinessRuleError && err.message.includes("دفعة الناتج"),
    );
  });

  await check(
    "6. التنفيذ الذري الكامل للتعديل: عكس القيود والمخزون ثم إعادة الترحيل وحفظ المراجعة",
    async () => {
      const { service, calls, periodChecks, reversedJournals, createdJournals, stockDeltas } =
        buildServiceFixture();

      const result = await service.updateProductionOrder(session, ORDER_ID, validDto as any);

      assert.equal(result.orderNumber, "PO-00042");
      assert.equal(result.revisionNumber, 2);
      assert.equal(result.materialCost, 1500);
      assert.equal(result.conversionCost, 250);
      assert.equal(result.totalCost, 1750);
      assert.equal(result.outputCost, 1750);

      // تم فحص الفترات المالية لكل من التاريخ الأصلي والتاريخ الجديد
      assert.deepEqual(periodChecks, ["2026-04-01", "2026-04-02"]);

      // تم عكس 3 قيود تشغيلة + 1 قيد سداد تكلفة مباشرة
      assert.equal(reversedJournals.length, 4);
      assert.ok(reversedJournals.every((j) => j.reason.includes("مراجعة 2")));

      // تم تفعيل وإطفاء app.production_edit داخل المعاملة
      const gucCalls = calls.filter(
        (c) => c.name === "tx.query" && c.args.sql.includes("set_config('app.production_edit'"),
      );
      assert.equal(gucCalls.length, 2);

      // ترتيب الحذف قبل عكس expense_entries
      const idxDelete = calls.findIndex((c) => c.name === "restoreBatchesAndDeleteOrderDetails");
      const idxRevExp = calls.findIndex((c) => c.name === "markDirectCostExpensesReversed");
      assert.ok(
        idxDelete > 0 && idxRevExp > idxDelete,
        "يجب حذف التخصيصات قبل عكس مصروف التكلفة المباشرة",
      );

      // عكس المخزون بالدقة المحاسبية: إرجاع المواد أولاً (10 بتكلفة 100) ثم سحب الناتج (8 بتكلفة 150)
      // — الشوال المسترد قد صُرف مادة تعبئة في التشغيلة نفسها، فسحبه قبل إعادته يُسقط رصيده تحت الصفر.
      assert.equal(stockDeltas[0].sourceType, "production_order_edit_reversal");
      assert.equal(stockDeltas[0].signedQty, 10);
      assert.equal(stockDeltas[0].unitCost, 100);
      assert.equal(stockDeltas[1].sourceType, "production_order_edit_reversal");
      assert.equal(stockDeltas[1].signedQty, -8);
      assert.equal(stockDeltas[1].unitCost, 150);

      // وسم الحركات القديمة كـ superseded
      const supCall = calls.find((c) => c.name === "markProductionMovementsSuperseded");
      assert.deepEqual(supCall?.args.movementIds, ["mov-mat-old-1", "mov-out-old-1"]);

      // الفاقد العددي حُلَّت وحدته دون null حتى لا يفشل قيد NOT NULL
      const lossCall = calls.find((c) => c.name === "insertProductionLoss");
      assert.equal(lossCall?.args.uomId, UOM_KG);

      // القيود الجديدة: صرف مواد + سداد تكلفة مباشرة + رسملة تكلفة + إقفال التشغيلة
      assert.deepEqual(
        createdJournals.map((j) => j.sourceType),
        [
          "production_material_issue",
          "production_direct_cost_payment",
          "production_expense_allocation",
          "production_completion",
        ],
      );

      // سداد التكلفة المباشرة: مدين حساب التكلفة (5251) لا 2221، فلا يبقى مستحق مدين معلّق
      const dcPay = createdJournals.find((j) => j.sourceType === "production_direct_cost_payment");
      assert.ok(dcPay, "قيد سداد التكلفة المباشرة موجود");
      assert.ok(
        dcPay.lines.some((l: any) => l.account_code === "5251" && Number(l.debit) > 0),
        "مدين 5251",
      );
      assert.ok(!dcPay.lines.some((l: any) => l.account_code === "2221"), "بلا 2221");

      // لقطة المراجعة في invoice_revisions + سجل التدقيق audit_logs
      const revInsert = calls.find((c) => c.name === "insertOrderRevision");
      assert.equal(revInsert?.args.documentNumber, "PO-00042");
      assert.equal(revInsert?.args.revisionNumber, 2);
      assert.ok(revInsert?.args.beforeSnapshot.order);
      assert.ok(revInsert?.args.afterSnapshot.order);

      const auditCall = calls.find(
        (c) => c.name === "tx.query" && c.args.sql.includes("INSERT INTO public.audit_logs"),
      );
      assert.ok(auditCall, "يجب تسجيل حدث التعديل في audit_logs");
    },
  );

  await check("7. إطفاء app.production_edit حتى عند حدوث خطأ أثناء إعادة الترحيل", async () => {
    const { service, calls } = buildServiceFixture({ postFailAfterGuc: true });
    await assert.rejects(
      () => service.updateProductionOrder(session, ORDER_ID, validDto as any),
      /simulated DB error/,
    );
    const gucCalls = calls.filter(
      (c) => c.name === "tx.query" && c.args.sql.includes("set_config('app.production_edit'"),
    );
    assert.equal(
      gucCalls.length,
      2,
      "يجب استدعاء set_config('app.production_edit','off',true) في finally",
    );
  });

  if (failures > 0) {
    console.error(`\n${failures} production edit test(s) failed`);
    process.exit(1);
  }
  console.log("\nAll 7 production edit tests passed!");
}

void main();
