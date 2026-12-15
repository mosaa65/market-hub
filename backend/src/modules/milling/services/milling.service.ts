import { Injectable } from "@nestjs/common";
import { TransactionRunner } from "../../../core/database/transaction-runner";
import { businessTodayKey } from "../../../core/database/business-time";
import { ServerSession } from "../../../core/auth/session-context";
import {
  AuthorizationError,
  BusinessRuleError,
  NotFoundError,
  ValidationError,
} from "../../../core/errors/domain-error";
import {
  resolveWritablePaymentMethod,
  assertNotCreditTender,
} from "../../../core/database/payment-method-resolver";
import { IdentityRepository } from "../../identity/infrastructure/identity.repository";
import { AccountingService } from "../../accounting/services/accounting.service";
import { CacheService } from "../../../core/cache/cache.service";
import { SalesRepository, round2 } from "../../sales/infrastructure/sales.repository";
import { StockEngine } from "../../stock/domain/stock-engine";
import { StockRepository, roundN } from "../../stock/infrastructure/stock.repository";
import { ExpensesRepository } from "../../expenses/infrastructure/expenses.repository";
import { CustodyRepository, CustodyDocumentRepository } from "../infrastructure/custody.repository";
import { MillingOperationsRepository } from "../infrastructure/milling-operations.repository";
import {
  CustodyIntakeDto,
  CustodyMillingDto,
  CustodyDeliveryDto,
  CustodyDeliveryBatchDto,
  CustodyIntakeMultiDto,
  CustodyMillingMultiDto,
  CustodyDeliveryMultiDto,
  CustodyAdjustmentDto,
  CustodyLinkInvoiceDto,
  MillingDocumentProcessDto,
  MillingServiceDocumentDto,
  UpdateMillingIntakeDto,
  UpdateMillingDeliveryDto,
  ReverseMillingOperationDto,
} from "../dto/milling.dto";

@Injectable()
export class MillingService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly custodyRepo: CustodyRepository,
    private readonly custodyDocRepo: CustodyDocumentRepository,
    private readonly identityRepo: IdentityRepository,
    private readonly accountingService: AccountingService,
    private readonly salesRepo: SalesRepository,
    private readonly cacheService: CacheService,
    private readonly millingOpsRepo: MillingOperationsRepository,
    private readonly stockEngine: StockEngine,
    private readonly stockRepo: StockRepository,
    private readonly expensesRepo: ExpensesRepository,
  ) {}

  private async assertMillingModeActive(tx: any): Promise<void> {
    const { rows } = await tx.query(
      `SELECT catalog_modules->>'millingMode' AS milling_mode
         FROM public.company_settings
        WHERE id = 1
        LIMIT 1`,
    );
    if (rows[0]?.milling_mode === "none") {
      throw new BusinessRuleError(
        "وظائف المطحنة معطّلة حالياً لأن المنشأة مضبوطة على نمط (منشأة تجارية عامة)",
      );
    }
  }

  private async assertMillingRole(session: ServerSession, tx: any): Promise<void> {
    await this.assertMillingModeActive(tx);
    for (const r of ["owner", "manager", "warehouse", "cashier"]) {
      if (await this.identityRepo.hasRole(tx, session.userId, r)) return;
    }
    throw new AuthorizationError("غير مصرح لك بإدارة أمانات وعمليات الطحن");
  }

  private async assertMillingEditRole(session: ServerSession, tx: any): Promise<void> {
    await this.assertMillingModeActive(tx);
    for (const r of ["owner", "manager", "accountant"]) {
      if (await this.identityRepo.hasRole(tx, session.userId, r)) return;
    }
    throw new AuthorizationError(
      "تعديل سندات المطحنة المعتمدة مقتصر على المالك أو المدير أو المحاسب",
    );
  }

  private async assertMillingViewRole(session: ServerSession, tx: any): Promise<void> {
    await this.assertMillingModeActive(tx);
    for (const r of ["owner", "manager", "accountant", "warehouse", "cashier"]) {
      if (await this.identityRepo.hasRole(tx, session.userId, r)) return;
    }
    throw new AuthorizationError("غير مصرح لك بعرض سجل تعديلات سندات المطحنة");
  }

  async custodyIntake(
    session: ServerSession,
    input: CustodyIntakeDto,
  ): Promise<{ entryId: string; receiptNumber: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertMillingRole(session, tx);

      const receiptNumber = await this.custodyRepo.nextCustodyReceiptNumber(tx);
      const entryId = await this.custodyRepo.insertCustodyMovement(tx, {
        customerId: input.customerId,
        warehouseId: input.warehouseId,
        itemId: input.itemId,
        movementType: "INTAKE",
        bags: input.bags,
        kg: input.kg,
        referenceNumber: receiptNumber,
        notes: input.notes ?? null,
        createdBy: session.userId,
      });

      return { entryId, receiptNumber };
    });
  }

  async custodyMilling(
    session: ServerSession,
    input: CustodyMillingDto,
  ): Promise<{ ok: boolean; referenceNumber: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertMillingRole(session, tx);

      const currentBalance = await this.custodyRepo.lockCustodyBalance(
        tx,
        input.customerId,
        input.warehouseId,
        input.grainItemId,
      );

      // B6: الحاجب بالوزن والأكياس معًا — يفشل إن لم يكن كلاهما كافياً.
      if (
        currentBalance.kg < input.kgIn ||
        (input.bagsIn > 0 && currentBalance.bags < input.bagsIn)
      ) {
        throw new BusinessRuleError(
          `رصيد أمانات الحبوب غير كافٍ للطحن: المتاح (${currentBalance.kg} كجم / ${currentBalance.bags} كيس)، المطلوب (${input.kgIn} كجم / ${input.bagsIn} كيس)`,
        );
      }

      const referenceNumber = await this.custodyRepo.nextCustodyReceiptNumber(tx);

      // 1. خروج الحبوب للطحن
      await this.custodyRepo.insertCustodyMovement(tx, {
        customerId: input.customerId,
        warehouseId: input.warehouseId,
        itemId: input.grainItemId,
        movementType: "MILLING_INPUT",
        bags: input.bagsIn,
        kg: input.kgIn,
        referenceNumber,
        notes: `صرف حبوب للطحن — ${input.notes ?? ""}`,
        createdBy: session.userId,
      });

      // 2. دخول النواتج (دقيق/ردة) في أمانات العميل
      await this.custodyRepo.insertCustodyMovement(tx, {
        customerId: input.customerId,
        warehouseId: input.warehouseId,
        itemId: input.outputItemId,
        movementType: "OUTPUT",
        bags: input.bagsOut,
        kg: input.kgOut,
        referenceNumber,
        notes: `ناتج طحن — ${input.notes ?? ""}`,
        createdBy: session.userId,
      });

      return { ok: true, referenceNumber };
    });
  }

  async custodyDelivery(
    session: ServerSession,
    input: CustodyDeliveryDto,
  ): Promise<{ entryId: string; deliveryNumber: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertMillingRole(session, tx);

      const currentBalance = await this.custodyRepo.lockCustodyBalance(
        tx,
        input.customerId,
        input.warehouseId,
        input.itemId,
      );

      const allowsNegative = await this.custodyRepo.companyAllowsNegativeCustodyDelivery(tx);

      // B6: الحاجب بالوزن والأكياس معًا — يفشل إن لم يكن كلاهما كافياً، إلا عند تفعيل التسليم السالب.
      if (
        !allowsNegative &&
        (currentBalance.kg < input.kg || (input.bags > 0 && currentBalance.bags < input.bags))
      ) {
        throw new BusinessRuleError(
          `رصيد الأمانات المتاح للتسليم غير كافٍ: المتاح (${currentBalance.kg} كجم / ${currentBalance.bags} كيس)، المطلوب (${input.kg} كجم / ${input.bags} كيس)`,
        );
      }

      const deliveryNumber = await this.custodyRepo.nextCustodyReceiptNumber(tx);
      const entryId = await this.custodyRepo.insertCustodyMovement(tx, {
        customerId: input.customerId,
        warehouseId: input.warehouseId,
        itemId: input.itemId,
        movementType: "DELIVERY",
        bags: input.bags,
        kg: input.kg,
        referenceNumber: deliveryNumber,
        notes: input.notes ?? null,
        createdBy: session.userId,
      });

      return { entryId, deliveryNumber };
    });
  }

  async custodyDeliveryBatch(
    session: ServerSession,
    input: CustodyDeliveryBatchDto,
  ): Promise<{ deliveryNumber: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertMillingRole(session, tx);

      const groupedLines = new Map<string, { itemId: string; bags: number; kg: number }>();
      for (const line of input.lines) {
        const existing = groupedLines.get(line.itemId);
        if (existing) {
          existing.bags += line.bags;
          existing.kg += line.kg;
        } else {
          groupedLines.set(line.itemId, {
            itemId: line.itemId,
            bags: line.bags ?? 0,
            kg: line.kg ?? 0,
          });
        }
      }

      const deliveryLines = [...groupedLines.values()].sort((left, right) =>
        left.itemId.localeCompare(right.itemId),
      );

      for (const line of deliveryLines) {
        const currentBalance = await this.custodyRepo.lockCustodyBalance(
          tx,
          input.customerId,
          input.warehouseId,
          line.itemId,
        );
        const allowsNegative = await this.custodyRepo.companyAllowsNegativeCustodyDelivery(tx);
        if (
          !allowsNegative &&
          (currentBalance.kg < line.kg || (line.bags > 0 && currentBalance.bags < line.bags))
        ) {
          throw new BusinessRuleError(
            `رصيد الأمانات المتاح للتسليم غير كافٍ لأحد الأصناف: المتاح (${currentBalance.kg} كجم / ${currentBalance.bags} كيس)، المطلوب (${line.kg} كجم / ${line.bags} كيس)`,
          );
        }
      }

      const deliveryNumber = await this.custodyRepo.nextCustodyReceiptNumber(tx);
      for (const line of deliveryLines) {
        await this.custodyRepo.insertCustodyMovement(tx, {
          customerId: input.customerId,
          warehouseId: input.warehouseId,
          itemId: line.itemId,
          movementType: "DELIVERY",
          bags: line.bags,
          kg: line.kg,
          referenceNumber: deliveryNumber,
          notes: input.notes ?? null,
          createdBy: session.userId,
          createdAt: input.documentDate ?? null,
        });
      }

      return { deliveryNumber };
    });
  }

  /**
   * B1: استلام أمانة متعدد الأصناف — سند واحد لكل أنواع الحبوب المستلمة.
   */
  async custodyIntakeMulti(
    session: ServerSession,
    input: CustodyIntakeMultiDto,
  ): Promise<{ ok: boolean; receiptNumber: string; entryIds: string[] }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertMillingRole(session, tx);

      const receiptNumber = await this.custodyRepo.nextCustodyReceiptNumber(tx);
      const entryIds: string[] = [];
      for (const line of input.lines) {
        entryIds.push(
          await this.custodyRepo.insertCustodyMovement(tx, {
            customerId: input.customerId,
            warehouseId: input.warehouseId,
            itemId: line.itemId,
            movementType: "INTAKE",
            bags: line.bags,
            kg: line.kg,
            referenceNumber: receiptNumber,
            notes: input.notes ?? null,
            createdBy: session.userId,
          }),
        );
      }
      return { ok: true, receiptNumber, entryIds };
    });
  }

  async getConsumablesLookups(session: ServerSession) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertMillingViewRole(session, tx);
      return this.millingOpsRepo.loadConsumablesLookups(tx);
    });
  }

  /**
   * B1+: طحن متعدد — عدة أنواع حبوب تُصرف وتدخل نواتج عدة في العملية نفسها،
   * مع دعم اختياري ذري ومحصّن ضد التكرار لخصم المواد التشغيلية (مثل الديزل) من مخزون المنشأة
   * وتكاليف عمالة/خدمة الطحن المباشرة (5351-5354).
   */
  async custodyMillingMulti(
    session: ServerSession,
    input: CustodyMillingMultiDto,
  ): Promise<{
    ok: boolean;
    referenceNumber: string;
    operationId: string;
    consumablesTotalCost: number;
    directCostsTotal: number;
    idempotentReplay?: boolean;
  }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertMillingRole(session, tx);

      const idempotencyKey = input.idempotencyKey?.trim() || null;
      if (idempotencyKey) {
        const existing = await this.millingOpsRepo.findByIdempotencyKey(tx, idempotencyKey);
        if (existing) {
          return {
            ok: true,
            referenceNumber: existing.reference_number,
            operationId: existing.id,
            consumablesTotalCost: existing.consumables_total_cost,
            directCostsTotal: existing.direct_costs_total,
            idempotentReplay: true,
          };
        }
      }

      const settings = await this.millingOpsRepo.getCompanyMillingSettings(tx);
      const consumables = (input.consumables ?? []).filter((c) => Number(c.quantity) > 0);
      const directCosts = (input.directCosts ?? []).filter((d) => Number(d.amount) > 0);

      if ((consumables.length > 0 || directCosts.length > 0) && !settings.millingTrackConsumables) {
        throw new BusinessRuleError(
          "ميزة تسجيل المواد التشغيلية وتكاليف الطحن المباشرة غير مفعّلة في إعدادات المنشأة",
        );
      }

      // حاجب مسبق لكل صنف حبوب قبل أي إدراج (ذرّية كاملة)
      for (const g of input.grains) {
        const balance = await this.custodyRepo.lockCustodyBalance(
          tx,
          input.customerId,
          input.warehouseId,
          g.itemId,
        );
        if (balance.kg < g.kg || (g.bags > 0 && balance.bags < g.bags)) {
          throw new BusinessRuleError(
            `رصيد أمانات الحبوب غير كافٍ للطحن: المتاح (${balance.kg} كجم / ${balance.bags} كيس)، المطلوب (${g.kg} كجم / ${g.bags} كيس)`,
          );
        }
      }

      const operationDate = input.operationDate?.trim().slice(0, 10) || businessTodayKey();
      if (consumables.length > 0 || directCosts.length > 0) {
        await this.accountingService.assertPeriodOpen(tx, operationDate);
      }

      const referenceNumber = await this.custodyRepo.nextCustodyReceiptNumber(tx);
      const totalGrainsBags = roundN(
        input.grains.reduce((s, g) => s + Number(g.bags || 0), 0),
        3,
      );
      const totalGrainsKg = roundN(
        input.grains.reduce((s, g) => s + Number(g.kg || 0), 0),
        3,
      );
      const totalOutputsBags = roundN(
        input.outputs.reduce((s, o) => s + Number(o.bags || 0), 0),
        3,
      );
      const totalOutputsKg = roundN(
        input.outputs.reduce((s, o) => s + Number(o.kg || 0), 0),
        3,
      );
      const lossKg = roundN(
        input.lossKg !== undefined
          ? Math.max(0, Number(input.lossKg))
          : Math.max(0, totalGrainsKg - totalOutputsKg),
        3,
      );

      const operationId = await this.millingOpsRepo.insertOperation(tx, {
        referenceNumber,
        idempotencyKey,
        customerId: input.customerId,
        warehouseId: input.warehouseId,
        operationDate,
        totalGrainsBags,
        totalGrainsKg,
        totalOutputsBags,
        totalOutputsKg,
        lossKg,
        notes: input.notes?.trim() || null,
        createdBy: session.userId,
      });

      for (const g of input.grains) {
        await this.custodyRepo.insertCustodyMovement(tx, {
          customerId: input.customerId,
          warehouseId: input.warehouseId,
          itemId: g.itemId,
          movementType: "MILLING_INPUT",
          bags: g.bags,
          kg: g.kg,
          referenceNumber,
          notes: `صرف حبوب للطحن — ${input.notes ?? ""}`,
          createdBy: session.userId,
          millingOperationId: operationId,
          createdAt: input.operationDate ?? null,
        });
      }
      for (const o of input.outputs) {
        await this.custodyRepo.insertCustodyMovement(tx, {
          customerId: input.customerId,
          warehouseId: input.warehouseId,
          itemId: o.itemId,
          movementType: "OUTPUT",
          bags: o.bags,
          kg: o.kg,
          referenceNumber,
          notes: `ناتج طحن — ${input.notes ?? ""}`,
          createdBy: session.userId,
          millingOperationId: operationId,
          createdAt: input.operationDate ?? null,
        });
      }

      // ── 1. خصم المواد التشغيلية (مثل الديزل/الوقود) من مخزون المنشأة ──
      let consumablesTotalCost = 0;
      let consumablesJournalEntryId: string | null = null;
      const preparedConsumables: Array<{
        warehouseId: string;
        productId: string;
        uomId: string | null;
        enteredQuantity: number;
        uomConversionFactor: number;
        baseQuantity: number;
        unitCost: number;
        totalCost: number;
        expenseAccountCode: "5352" | "5354";
        inventoryAccountCode: string;
        stockMovementId: string | null;
        note: string | null;
      }> = [];
      const debitByAccount = new Map<string, number>();
      const creditByAccount = new Map<string, number>();
      const itemLabelsForMemo: string[] = [];

      for (const c of consumables) {
        const targetWarehouseId = c.warehouseId ?? input.warehouseId;
        await this.millingOpsRepo.assertWarehouseActive(tx, targetWarehouseId);

        const fact = await this.millingOpsRepo.loadConsumableProductFact(tx, c.productId);
        const { resolvedUomId, factor } = await this.millingOpsRepo.resolveUomFactor(
          tx,
          fact.id,
          fact.unit_id,
          c.uomId ?? null,
        );
        const enteredQty = roundN(Number(c.quantity), 3);
        const baseQty = roundN(enteredQty * factor, 3);
        if (enteredQty <= 0 || baseQty <= 0) {
          throw new BusinessRuleError("الكمية المصروفة للمادة التشغيلية يجب أن تكون أكبر من صفر");
        }

        const availableQty = await this.stockRepo.lockInventoryQty(tx, {
          productId: fact.id,
          warehouseId: targetWarehouseId,
          ownerType: "COMPANY",
          ownerId: null,
        });
        if (!settings.allowNegativeSales && roundN(availableQty - baseQty, 3) < 0) {
          throw new BusinessRuleError(
            `الرصيد المخزني للصنف (${fact.name_ar || fact.name}) غير كافٍ في مستودع الصرف: المتاح (${availableQty.toFixed(3)})، المطلوب (${baseQty.toFixed(3)})`,
          );
        }

        const noteText =
          c.note?.trim() || `صرف مواد تشغيلية لعملية الطحن (${referenceNumber})`;
        const stockRes = await this.stockEngine.postStockDeltaDetailed(tx, {
          productId: fact.id,
          warehouseId: targetWarehouseId,
          ownerType: "COMPANY",
          ownerId: null,
          signedQty: -baseQty,
          unitCost: null,
          movementKind: "ISSUE",
          sourceType: "milling_consumption",
          sourceId: operationId,
          note: noteText,
          actorId: session.userId,
          movementTypeLegacy: null,
          allowNegativeIfCompanyPermits: true,
        });

        const lineTotalCost = round2(stockRes?.totalCost ?? 0);
        const lineUnitCost = stockRes?.unitCost ?? 0;
        const expenseAccountCode: "5352" | "5354" = c.expenseAccountCode ?? "5352";
        const inventoryAccountCode = fact.inventory_account_code;

        if (lineTotalCost > 0) {
          debitByAccount.set(
            expenseAccountCode,
            round2((debitByAccount.get(expenseAccountCode) ?? 0) + lineTotalCost),
          );
          creditByAccount.set(
            inventoryAccountCode,
            round2((creditByAccount.get(inventoryAccountCode) ?? 0) + lineTotalCost),
          );
          consumablesTotalCost = round2(consumablesTotalCost + lineTotalCost);
        }
        itemLabelsForMemo.push(`${fact.name_ar || fact.name} (${baseQty})`);

        preparedConsumables.push({
          warehouseId: targetWarehouseId,
          productId: fact.id,
          uomId: resolvedUomId,
          enteredQuantity: enteredQty,
          uomConversionFactor: factor,
          baseQuantity: baseQty,
          unitCost: lineUnitCost,
          totalCost: lineTotalCost,
          expenseAccountCode,
          inventoryAccountCode,
          stockMovementId: stockRes?.movementId ?? null,
          note: noteText,
        });
      }

      if (consumablesTotalCost > 0) {
        const glLines: Array<{
          account_code: string;
          debit?: number;
          credit?: number;
          memo?: string | null;
        }> = [];
        for (const [acct, amt] of debitByAccount.entries()) {
          if (amt > 0) {
            glLines.push({
              account_code: acct,
              debit: amt,
              memo: `صرف مواد تشغيلية لعملية الطحن ${referenceNumber}`,
            });
          }
        }
        for (const [acct, amt] of creditByAccount.entries()) {
          if (amt > 0) {
            glLines.push({
              account_code: acct,
              credit: amt,
              memo: `تخفيض مخزون المواد التشغيلية — عملية ${referenceNumber}`,
            });
          }
        }
        const je = await this.accountingService.createJournalEntryInner(tx, session, {
          memo: `صرف مواد تشغيلية للطحن (${referenceNumber}): ${itemLabelsForMemo.join("، ")}`,
          entryDate: operationDate,
          sourceType: "milling_operation",
          sourceId: operationId,
          isSystem: true,
          lines: glLines,
        });
        consumablesJournalEntryId = je.entryId;
      }

      for (const row of preparedConsumables) {
        await this.millingOpsRepo.insertConsumableRecord(tx, {
          operationId,
          millingReferenceNumber: referenceNumber,
          warehouseId: row.warehouseId,
          productId: row.productId,
          uomId: row.uomId,
          enteredQuantity: row.enteredQuantity,
          uomConversionFactor: row.uomConversionFactor,
          baseQuantity: row.baseQuantity,
          unitCost: row.unitCost,
          totalCost: row.totalCost,
          expenseAccountCode: row.expenseAccountCode,
          inventoryAccountCode: row.inventoryAccountCode,
          stockMovementId: row.stockMovementId,
          journalEntryId: consumablesJournalEntryId,
          note: row.note,
          createdBy: session.userId,
        });
      }

      // ── 2. تسجيل تكاليف العمالة وخدمة الطحن المباشرة (5351-5354) دون تكرار الوقود ──
      let directCostsTotal = 0;
      const usedFuelInventory = preparedConsumables.some(
        (c) => c.expenseAccountCode === "5352",
      );

      for (const dc of directCosts) {
        const amount = round2(Number(dc.amount));
        if (amount <= 0) continue;

        const { rows: catRows } = await tx.query<{
          id: string;
          label: string;
          account_code: string;
        }>(
          `SELECT c.id::text AS id,
                  coalesce(nullif(btrim(c.name_ar), ''), c.name, a.name_ar) AS label,
                  a.code AS account_code
             FROM public.expense_categories c
             JOIN public.accounts a ON a.id = c.account_id
            WHERE c.id = $1::uuid
              AND c.is_active = true
              AND a.costing_scope = 'MILLING_SERVICE'
              AND a.code IN ('5351', '5352', '5353', '5354')
              AND a.account_type::text = 'EXPENSE'
              AND a.is_active = true
              AND a.is_postable = true
            LIMIT 1`,
          [dc.categoryId],
        );
        const cat = catRows[0];
        if (!cat) {
          throw new BusinessRuleError(
            "تصنيف التكلفة المباشرة المختار غير مؤهل لخدمة الطحن أو غير مربوط بحساب مصروف نشط (5351–5354)",
          );
        }

        if (cat.account_code === "5352" && usedFuelInventory) {
          throw new BusinessRuleError(
            "تم خصم الوقود/الديزل بالفعل من المخزون على حساب 5352 في هذه العملية؛ لا يمكن تسجيل مصروف وقود يدوي مكرر.",
          );
        }

        const paymentMethod = await resolveWritablePaymentMethod(
          tx,
          dc.paymentMethodId ?? dc.paymentMethod ?? "cash",
          "expenses",
        );
        assertNotCreditTender(paymentMethod, "سداد تكلفة الطحن المباشرة");

        const vesselAccountCode = await this.expensesRepo.resolveVesselAccountCode(tx, {
          paymentMethodId: dc.paymentMethodId ?? null,
          bankAccountId: dc.bankAccountId ?? null,
          cashboxId: dc.cashboxId ?? null,
        });

        const entryNumber = await this.expensesRepo.nextExpenseNumber(tx);
        const description =
          dc.description?.trim() || `${cat.label} — عملية طحن ${referenceNumber}`;

        const { rows: entryRows } = await tx.query<{ id: string }>(
          `INSERT INTO public.expense_entries
             (reference, entry_type, status, source_kind, payee_type, expense_date, posting_date,
              warehouse_id, description, note, total_amount, line_count, currency,
              created_by, posted_by, posted_at)
           VALUES ($1, 'DIRECT'::public.expense_entry_type, 'POSTED'::public.expense_status,
                   'MANUAL'::public.expense_source_kind, 'NONE'::public.expense_payee_type, $2::date, $2::date,
                   $3::uuid, $4, $5, $6::numeric, 1, $7,
                   $8::uuid, $8::uuid, now())
           RETURNING id::text AS id`,
          [
            entryNumber,
            operationDate,
            input.warehouseId,
            description,
            dc.note?.trim() || null,
            String(amount),
            settings.currency || "YER",
            session.userId,
          ],
        );
        const expenseEntryId = entryRows[0].id;

        const { rows: lineRows } = await tx.query<{ id: string }>(
          `INSERT INTO public.expense_lines
             (entry_id, line_no, category_id, description, quantity, unit_price,
              tax_rate, tax_amount, net_amount, gross_amount)
           VALUES ($1::uuid, 1, $2::uuid, $3, 1, $4::numeric, 0, 0, $4::numeric, $4::numeric)
           RETURNING id::text AS id`,
          [expenseEntryId, cat.id, description, String(amount)],
        );
        const expenseLineId = lineRows[0].id;

        const expensePaymentId = await this.expensesRepo.insertExpensePayment(tx, {
          entryId: expenseEntryId,
          amount,
          paymentDate: operationDate,
          paymentMethod,
          paymentMethodId: dc.paymentMethodId ?? null,
          cashboxId: dc.cashboxId ?? null,
          bankAccountId: dc.bankAccountId ?? null,
          referenceNo: referenceNumber,
          notes: dc.note?.trim() || `صرف فوري لتكلفة طحن ${referenceNumber}`,
          createdBy: session.userId,
        });

        const dcJe = await this.accountingService.createJournalEntryInner(tx, session, {
          memo: `تكلفة طحن مباشرة (${cat.label}) — ${referenceNumber}`,
          entryDate: operationDate,
          sourceType: "milling_direct_cost",
          sourceId: expenseEntryId,
          isSystem: true,
          lines: [
            {
              account_code: cat.account_code,
              debit: amount,
              memo: `${cat.label} — عملية طحن ${referenceNumber}`,
            },
            {
              account_code: vesselAccountCode,
              credit: amount,
              memo: `صرف من حساب ${vesselAccountCode} لعملية ${referenceNumber}`,
            },
          ],
        });

        await this.millingOpsRepo.insertDirectCostRecord(tx, {
          operationId,
          millingReferenceNumber: referenceNumber,
          categoryId: cat.id,
          accountCode: cat.account_code,
          description,
          amount,
          paymentMethod,
          paymentMethodId: dc.paymentMethodId ?? null,
          cashboxId: dc.cashboxId ?? null,
          bankAccountId: dc.bankAccountId ?? null,
          expenseEntryId,
          expenseLineId,
          expensePaymentId,
          journalEntryId: dcJe.entryId,
          note: dc.note?.trim() || null,
          createdBy: session.userId,
        });

        directCostsTotal = round2(directCostsTotal + amount);
      }

      await this.millingOpsRepo.finalizeOperationTotals(
        tx,
        operationId,
        consumablesTotalCost,
        directCostsTotal,
        consumablesJournalEntryId,
      );

      return {
        ok: true,
        referenceNumber,
        operationId,
        consumablesTotalCost,
        directCostsTotal,
      };
    });
  }

  /**
   * B1: تسليم متعدد الأصناف من مستند (إذن صرف معتمد) — كل سطر يُحاجب برصيده.
   */
  async custodyDeliveryMulti(
    session: ServerSession,
    input: CustodyDeliveryMultiDto,
  ): Promise<{ ok: boolean; deliveryNumber: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertMillingRole(session, tx);

      const doc = await this.custodyDocRepo.getDocumentForUpdate(tx, input.documentId);
      if (!doc) throw new NotFoundError("مستند الطحن غير موجود");
      if (doc.status !== "RECEIVED" && doc.status !== "PROCESSED") {
        throw new BusinessRuleError(
          `التسليم مسموح فقط من مستند استلام/معالجة — الحالة الحالية: ${doc.status}`,
        );
      }
      // جميع السطور على نفس العميل — تحقق قبل أي إدراج
      if (input.lines.some((l) => false)) {
        // غير مطلوب حالياً: المستند يحدد العميل
      }

      const customerId = doc.customer_id;
      const allowsNegative = await this.custodyRepo.companyAllowsNegativeCustodyDelivery(tx);
      for (const line of input.lines) {
        const balance = await this.custodyRepo.lockCustodyBalance(
          tx,
          customerId,
          doc.warehouse_id,
          line.itemId,
        );
        if (
          !allowsNegative &&
          (balance.kg < line.kg || (line.bags > 0 && balance.bags < line.bags))
        ) {
          throw new BusinessRuleError(
            `رصيد الأمانات المتاح للتسليم غير كافٍ لأحد الأصناف: المتاح (${balance.kg} كجم / ${balance.bags} كيس)، المطلوب (${line.kg} كجم / ${line.bags} كيس)`,
          );
        }
      }

      const deliveryNumber = await this.custodyRepo.nextCustodyReceiptNumber(tx);
      for (const line of input.lines) {
        await this.custodyRepo.insertCustodyMovement(tx, {
          customerId,
          warehouseId: doc.warehouse_id,
          itemId: line.itemId,
          movementType: "DELIVERY",
          bags: line.bags,
          kg: line.kg,
          referenceNumber: deliveryNumber,
          notes: input.notes ?? `تسليم من مستند ${doc.document_number}`,
          createdBy: session.userId,
          millingDocumentId: input.documentId,
        });
      }

      // إغلاق المستند بعد التسليم
      await this.custodyDocRepo.updateDocumentStatus(tx, input.documentId, "DELIVERED");
      return { ok: true, deliveryNumber };
    });
  }

  /**
   * B1: تعديل أمانة (ADJUSTMENT) بإشارة صريحة — الفرق موجب = دخول، سالب = خروج.
   * السبب إلزامي (عقد القاعدة: adjustment_reason_required للـ stock، ونفس السياسة هنا).
   */
  async custodyAdjustment(
    session: ServerSession,
    input: CustodyAdjustmentDto,
  ): Promise<{ ok: boolean; entryId: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertMillingRole(session, tx);
      if (input.bagsDelta === 0 && input.kgDelta === 0) {
        throw new BusinessRuleError("التعديل يحتاج فرقاً غير صفري في الأكياس أو الكجم");
      }

      // للتعديل السالب: تحقق أن الرصيد يغطيه
      if (input.kgDelta < 0 || input.bagsDelta < 0) {
        const balance = await this.custodyRepo.lockCustodyBalance(
          tx,
          input.customerId,
          input.warehouseId,
          input.itemId,
        );
        if (balance.kg < Math.abs(input.kgDelta) || balance.bags < Math.abs(input.bagsDelta)) {
          throw new BusinessRuleError(
            `الرصيد لا يكفي لخصم التسوية: المتاح (${balance.kg} كجم / ${balance.bags} كيس)، المطلوب (${Math.abs(input.kgDelta)} كجم / ${Math.abs(input.bagsDelta)} كيس)`,
          );
        }
      }

      const receiptNumber = await this.custodyRepo.nextCustodyReceiptNumber(tx);
      const entryId = await this.custodyDocRepo.insertAdjustment(tx, {
        customerId: input.customerId,
        warehouseId: input.warehouseId,
        itemId: input.itemId,
        bagsDelta: input.bagsDelta,
        kgDelta: input.kgDelta,
        reason: input.reason.trim(),
        referenceNumber: receiptNumber,
        createdBy: session.userId,
      });
      return { ok: true, entryId };
    });
  }

  /**
   * B1: معالجة مستند خدمة مطحنة — صرف الحبوب + دخول النواتج ثم إغلاق المستند كمعالج.
   */
  async processMillingDocument(
    session: ServerSession,
    input: MillingDocumentProcessDto,
  ): Promise<{ ok: boolean; referenceNumber: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertMillingRole(session, tx);

      const doc = await this.custodyDocRepo.getDocumentForUpdate(tx, input.documentId);
      if (!doc) throw new NotFoundError("مستند الطحن غير موجود");
      if (doc.status !== "RECEIVED") {
        throw new BusinessRuleError(
          `المعالجة مسموحة فقط لاستلام معتمد — الحالة الحالية: ${doc.status}`,
        );
      }

      // حاجب رصيد الحبوب المستلمة
      const balance = await this.custodyRepo.lockCustodyBalance(
        tx,
        doc.customer_id,
        doc.warehouse_id,
        input.grainItemId,
      );
      if (balance.kg < input.kgOut || balance.bags < input.bagsOut) {
        // الحبوب تُصرف للطحن: الفاقد يُخصم من الأكياس/الوزن
        throw new BusinessRuleError(
          `رصيد الحبوب المستلمة غير كافٍ للمعالجة: المتاح (${balance.kg} كجم / ${balance.bags} كيس)، المطلوب (${input.kgOut} كجم / ${input.bagsOut} كيس)`,
        );
      }

      const referenceNumber = await this.custodyRepo.nextCustodyReceiptNumber(tx);
      // صرف الحبوب للطحن
      await this.custodyRepo.insertCustodyMovement(tx, {
        customerId: doc.customer_id,
        warehouseId: doc.warehouse_id,
        itemId: input.grainItemId,
        movementType: "MILLING_INPUT",
        bags: input.bagsOut,
        kg: input.kgOut,
        referenceNumber,
        notes: `معالجة مستند ${doc.document_number} — ${input.notes ?? ""}`,
        createdBy: session.userId,
      });
      // دخول النواتج
      for (const o of input.outputs) {
        await this.custodyRepo.insertCustodyMovement(tx, {
          customerId: doc.customer_id,
          warehouseId: doc.warehouse_id,
          itemId: o.itemId,
          movementType: "OUTPUT",
          bags: o.bags,
          kg: o.kg,
          referenceNumber,
          notes: `ناتج معالجة مستند ${doc.document_number} — ${input.notes ?? ""}`,
          createdBy: session.userId,
        });
      }

      await this.custodyDocRepo.updateDocumentStatus(tx, input.documentId, "PROCESSED");
      return { ok: true, referenceNumber };
    });
  }

  /**
   * B1: ربط مستند أمانة بفاتورة مبيعات رسمية (فاتورة خدمة الطحن)
   * يحدّث صفوف الدفتر المرتبطة بالمستند بـ service_invoice_id/unit_price/amount
   * (عقد القاعدة custody_ledger_invoice_only_money_check يطالب بذلك).
   */
  async linkCustodyInvoice(
    session: ServerSession,
    input: CustodyLinkInvoiceDto,
  ): Promise<{ ok: boolean }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertMillingRole(session, tx);

      const doc = await this.custodyDocRepo.getDocumentForUpdate(tx, input.documentId);
      if (!doc) throw new NotFoundError("مستند الطحن غير موجود");
      if (doc.sales_invoice_id) {
        throw new BusinessRuleError(`المستند مرتبط بالفعل بفاتورة رقم ${doc.sales_invoice_id}`);
      }

      await this.custodyDocRepo.linkInvoice(tx, {
        documentId: input.documentId,
        invoiceId: input.invoiceId,
      });
      return { ok: true };
    });
  }

  /**
   * B1: فاتورة خدمة مطحنة كاملة — الاستلام + فاتورة المبيعات + دفتر العميل
   * في معاملة واحدة (النقطة اللي كانت جسرًا وهمياً يعرض نجاح بلا أثر).
   */
  async createServiceDocument(
    session: ServerSession,
    input: MillingServiceDocumentDto,
  ): Promise<{
    ok: boolean;
    documentId: string;
    documentNumber: string;
    invoiceId: string | null;
    invoiceNumber: string | null;
    total: number;
    paid: number;
    advanceApplied: number;
    remaining: number;
  }> {
    return this.txRunner
      .withTransaction(async (tx) => {
        await this.assertMillingRole(session, tx);

        const gross = round2(input.serviceTotal ?? 0);
        const discount = round2(input.discount ?? 0);
        const total = round2(Math.max(0, gross - discount));
        // `paid` هنا هو النقد المحصَّل فعلياً فقط. الرصيد الدائن المسبق للعميل يُطبَّق
        // أدناه على الخادم — نفس عقد فاتورة المبيعات (SalesService.createSale).
        const paid = round2(Math.min(total, Math.max(0, input.paid ?? 0)));
        const remaining = round2(total - paid);

        if (input.paymentMethod === "credit" && paid > 0) {
          throw new BusinessRuleError(
            "فاتورة أجور بائتمان لا تقبل مبلغًا مدفوعًا — اترك المبلغ صفرًا أو اختر وسيلة دفع فعلية",
          );
        }

        // فحص الدفع المجزأ مبكراً (عقد القاعدة)
        const splits = (input.paymentSplits ?? []).filter((s) => Number(s.amount) > 0);
        if (input.paymentMethod === "split") {
          if (splits.length < 2) throw new BusinessRuleError("الدفع المجزأ يتطلب وسيطين على الأقل");
          const splitsTotal = round2(splits.reduce((a, s) => a + Number(s.amount), 0));
          if (splitsTotal !== paid) {
            throw new BusinessRuleError(
              `مجموع الأقساط (${splitsTotal.toFixed(2)}) لا يطابق المدفوع (${paid.toFixed(2)})`,
            );
          }
        }
        if (remaining > 0 && !input.customerId) {
          throw new BusinessRuleError("يجب تحديد عميل للمتبقي الآجل");
        }

        // تسوية الرصيد الدائن المسبق للعميل تلقائياً عند البيع بالآجل + فحص حد الائتمان.
        let advanceApplied = 0;
        if (remaining > 0) {
          await this.salesRepo.customerBalanceLock(tx, input.customerId);
          const { allowed, currentBalance, creditLimit } =
            await this.salesRepo.customerCreditLimitAllows(tx, input.customerId, remaining);
          if (!allowed) {
            throw new BusinessRuleError(
              `تجاوز حد الائتمان للعميل: الرصيد الحالي (${currentBalance}) + المتبقي (${remaining}) يتجاوز الحد (${creditLimit})`,
            );
          }
          if (currentBalance < 0) {
            advanceApplied = round2(Math.min(round2(-currentBalance), remaining));
          }
        }
        const effectivePaid = round2(paid + advanceApplied);
        const finalRemaining = round2(total - effectivePaid);
        const invoiceNote =
          [
            input.notes?.trim() || null,
            advanceApplied > 0 ? `[تسوية تلقائية من الرصيد الدائن: ${advanceApplied}]` : null,
          ]
            .filter(Boolean)
            .join(" — ") || null;

        // 1. فاتورة المبيعات لخدمة الطحن (تُنشأ أولاً — sales_invoice_id NOT NULL في المستند)
        const resolvedMethod = await resolveWritablePaymentMethod(
          tx,
          input.paymentMethod === "split"
            ? "split"
            : (input.paymentMethodId ?? input.paymentMethod),
          "sales",
        );
        const invoiceId = await this.salesRepo.insertSalesInvoice(tx, {
          invoiceNumber: await this.salesRepo.nextInvoiceNumber(tx),
          customerId: input.customerId,
          warehouseId: input.warehouseId,
          paymentMethod: resolvedMethod,
          cashboxId: input.cashboxId ?? null,
          bankAccountId: input.bankAccountId ?? null,
          paymentMethodId: input.paymentMethodId ?? null,
          subtotal: gross,
          tax: 0,
          discount,
          total,
          paid,
          status: "confirmed",
          note: invoiceNote,
          createdBy: session.userId,
          saleDate: input.documentDate ?? null,
        });
        const invoiceNumber = await this.salesRepo.getInvoiceNumber(tx, invoiceId);

        // يُطبَّق بعد الإدراج حتى لا يرفض مُشغّل الفاتورة الآجلة المدفوع عند الإدراج.
        if (advanceApplied > 0) {
          await this.salesRepo.applyAdvanceToSalesInvoice(tx, invoiceId, advanceApplied);
        }

        await this.salesRepo.insertSalesInvoiceItem(tx, {
          invoiceId,
          productId: input.serviceItemId,
          quantity: input.feeQuantity ?? 0,
          unitPrice: round2((input.feeQuantity ?? 0) > 0 ? gross / input.feeQuantity : gross),
          taxRate: 0,
          taxAmount: 0,
          total: gross,
          lineType: "SERVICE",
          stockEffect: "NONE",
        });

        // 2. إنشاء مستند خدمة مطحنة مرتبط بالفاتورة
        const { documentId, documentNumber } = await this.custodyDocRepo.insertServiceDocument(tx, {
          customerId: input.customerId,
          warehouseId: input.warehouseId,
          billingBasis: input.billingBasis,
          feePerUnit: round2((input.feeQuantity ?? 0) > 0 ? gross / input.feeQuantity : gross),
          feeQuantity: input.feeQuantity ?? 0,
          invoiceId,
          status: "RECEIVED",
          createdBy: session.userId,
          receivedAt: input.documentDate ?? null,
        });

        // 3. سطور استلام الحبوب في دفتر الأمانات مرتبطة بالمستند
        const receiptNumber = await this.custodyRepo.nextCustodyReceiptNumber(tx);
        for (const g of input.grains) {
          await this.custodyRepo.insertCustodyMovement(tx, {
            customerId: input.customerId,
            warehouseId: input.warehouseId,
            itemId: g.itemId,
            movementType: "INTAKE",
            bags: g.bags,
            kg: g.kg,
            referenceNumber: receiptNumber,
            notes: `استلام بموجب مستند ${documentNumber}`,
            createdBy: session.userId,
            createdAt: input.documentDate ?? null,
          });
        }
        await this.custodyDocRepo.linkMovementsToDocument(tx, {
          documentId,
          docNumber: receiptNumber,
        });

        // 4. دفتر العميل للمتبقي + القيد المحاسبي
        // يُسجَّل المتبقي كاملاً قبل خصم الرصيد الدائن (الرصيد الدائن مسجَّل مسبقاً كدائن في
        // دفتر العميل وفي 1211)، فيتقاصّ الطرفان داخل الحساب نفسه دون نقد وهمي.
        if (remaining > 0) {
          await this.salesRepo.insertCustomerLedgerEntry(tx, {
            customerId: input.customerId,
            entryType: "INVOICE",
            amount: remaining,
            referenceId: invoiceId,
            referenceType: "sales_invoice",
            notes:
              advanceApplied > 0
                ? `فاتورة خدمة مطحنة رقم: ${invoiceNumber} (مُسوّاة من رصيد دائن: ${advanceApplied})`
                : `فاتورة خدمة مطحنة آجلة رقم: ${invoiceNumber}`,
            createdAt: input.documentDate ?? null,
          });
          await this.salesRepo.recalculateCustomerBalance(tx, input.customerId);
        }

        const lines: Array<{
          account_code: string;
          debit?: number;
          credit?: number;
          memo?: string | null;
        }> = [];
        if (paid > 0) {
          if (input.paymentMethod === "split" && splits.length >= 2) {
            for (const s of splits) {
              const splitAccount = await this.salesRepo.resolveVesselAccountCode(tx, {
                paymentMethodId: s.paymentMethodId ?? s.payment_method_id ?? s.method,
                cashboxId: s.cashboxId,
                bankAccountId: s.bankAccountId,
              });
              lines.push({
                account_code: splitAccount,
                debit: Number(s.amount),
                memo: `تحصيل مجزأ — أجور طحن ${documentNumber}`,
              });
            }
          } else {
            const cashAccount = await this.salesRepo.resolveVesselAccountCode(tx, {
              paymentMethodId: input.paymentMethodId ?? input.paymentMethod,
              cashboxId: input.cashboxId,
              bankAccountId: input.bankAccountId,
            });
            lines.push({
              account_code: cashAccount,
              debit: paid,
              memo: `تحصيل أجور طحن ${documentNumber}`,
            });
          }
        }
        if (remaining > 0) {
          lines.push({
            account_code: "1211",
            debit: remaining,
            memo: `ذمم عميل — أجور طحن ${documentNumber}`,
          });
        }
        const netRevenue = round2(Math.max(0, gross - discount));
        if (netRevenue > 0) {
          lines.push({
            account_code: "4311",
            credit: netRevenue,
            memo:
              discount > 0
                ? `إيراد خدمة طحن صافي (بعد خصم ${discount.toFixed(2)}) — ${documentNumber}`
                : `إيراد خدمة طحن ${documentNumber}`,
          });
        }
        if (lines.length >= 2) {
          await this.accountingService.createJournalEntryInner(tx, session, {
            memo: `فاتورة خدمة مطحنة ${documentNumber}`,
            entryDate: input.documentDate ?? undefined,
            sourceType: "milling_service_document",
            sourceId: documentId,
            isSystem: true,
            lines,
          });
        }

        // 5. الدفع المجزأ: سطور customer_payment_splits
        if (input.paymentMethod === "split" && splits.length >= 2) {
          for (const s of splits) {
            const method = await resolveWritablePaymentMethod(
              tx,
              s.paymentMethodId ?? s.payment_method_id ?? s.method,
              "customer_collection",
            );
            assertNotCreditTender(method, "قسط الدفع المجزأ");
            await this.salesRepo.insertCustomerPaymentSplit(tx, {
              customerId: input.customerId,
              invoiceId,
              paymentMethod: method,
              paymentMethodId: s.paymentMethodId ?? s.payment_method_id ?? null,
              cashboxId: s.cashboxId ?? null,
              bankAccountId: s.bankAccountId ?? null,
              amount: Number(s.amount),
              reference: s.reference ?? null,
              createdBy: session.userId,
            });
          }
        }

        return {
          ok: true,
          documentId,
          documentNumber,
          invoiceId,
          invoiceNumber,
          total,
          paid: effectivePaid,
          advanceApplied,
          remaining: finalRemaining,
        };
      })
      .then((res) => {
        if (res.remaining > 0) this.cacheService.delete("catalog:customers");
        return res;
      });
  }

  /* ── التعديل الذري وسجل المراجعات لسندات المطحنة (استلام + تسليم) ── */

  async getIntakeEditContext(session: ServerSession, documentId: string) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertMillingEditRole(session, tx);

      const doc = await this.custodyDocRepo.lockMillingIntakeForEdit(tx, documentId);
      if (!doc) throw new NotFoundError("milling_service_document", documentId);

      const invoice = doc.sales_invoice_id
        ? await this.salesRepo.lockSalesInvoiceForEdit(tx, doc.sales_invoice_id)
        : null;

      const [grains, invoiceItems, paymentSplits, editability, invoiceNetLedgerDebit, revisions] =
        await Promise.all([
          this.custodyDocRepo.getMillingIntakeCustodyLines(tx, documentId),
          doc.sales_invoice_id
            ? this.salesRepo.getSalesInvoiceItemsSnapshot(tx, doc.sales_invoice_id)
            : Promise.resolve([]),
          doc.sales_invoice_id
            ? this.salesRepo.getSalesPaymentSplitsSnapshot(tx, doc.sales_invoice_id)
            : Promise.resolve([]),
          this.custodyDocRepo.evaluateMillingIntakeEditability(tx, documentId, doc, invoice),
          invoice?.id
            ? this.custodyDocRepo.getInvoiceNetCustomerLedgerDebit(tx, invoice.id, doc.customer_id)
            : Promise.resolve(0),
          this.custodyDocRepo.getMillingRevisions(tx, "milling_intake", documentId),
        ]);

      return {
        document: doc,
        invoice,
        grains,
        invoiceItems,
        paymentSplits,
        editMode: editability.editMode,
        blockers: editability.blockers,
        custodyLockedReasons: editability.custodyLockedReasons,
        invoiceNetLedgerDebit,
        revisions,
      };
    });
  }

  async getIntakeRevisions(session: ServerSession, documentId: string) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertMillingViewRole(session, tx);
      return this.custodyDocRepo.getMillingRevisions(tx, "milling_intake", documentId);
    });
  }

  async updateIntake(
    session: ServerSession,
    documentId: string,
    input: UpdateMillingIntakeDto,
  ): Promise<{
    ok: boolean;
    documentId: string;
    documentNumber: string;
    invoiceId: string;
    invoiceNumber: string;
    revisionNumber: number;
    total: number;
    paid: number;
    advanceApplied: number;
    remaining: number;
    reversedJournalEntryId: string | null;
    newJournalEntryId: string | null;
  }> {
    return this.txRunner
      .withTransaction(async (tx) => {
        await this.assertMillingEditRole(session, tx);

        if (!input.grains || input.grains.length === 0) {
          throw new ValidationError("يجب أن يحتوي سند الاستلام على صنف حبوب واحد على الأقل");
        }

        const doc = await this.custodyDocRepo.lockMillingIntakeForEdit(tx, documentId);
        if (!doc) throw new NotFoundError("milling_service_document", documentId);

        const currentRevision = Number(doc.revision_count ?? 1);
        if (input.expectedRevision != null && input.expectedRevision !== currentRevision) {
          throw new BusinessRuleError(
            `تم تعديل هذا السند مسبقاً من مستخدم آخر (النسخة الحالية ${currentRevision}). أعد فتح السند قبل الحفظ.`,
          );
        }

        const invoice = doc.sales_invoice_id
          ? await this.salesRepo.lockSalesInvoiceForEdit(tx, doc.sales_invoice_id)
          : null;
        if (!invoice) {
          throw new BusinessRuleError("لا توجد فاتورة أجور مرتبطة بهذا السند");
        }

        const editability = await this.custodyDocRepo.evaluateMillingIntakeEditability(
          tx,
          documentId,
          doc,
          invoice,
        );
        if (editability.editMode === "blocked") {
          throw new BusinessRuleError(editability.blockers[0] ?? "لا يمكن تعديل هذا السند");
        }
        const isFeeOnly = editability.editMode === "fee_only";

        const originalDate = (invoice.sale_date || doc.received_at || "").slice(0, 10);
        const targetDate = input.documentDate ? input.documentDate.slice(0, 10) : originalDate;
        const dateChanged = Boolean(targetDate && targetDate !== originalDate);
        await this.accountingService.assertPeriodOpen(tx, originalDate);
        await this.accountingService.assertPeriodOpen(tx, targetDate);

        const gross = round2(input.serviceTotal ?? 0);
        const discount = round2(input.discount ?? 0);
        if (discount > 0 && discount >= gross) {
          throw new BusinessRuleError("الخصم يجب أن يكون أقل من قيمة الأجور");
        }
        const total = round2(Math.max(0, gross - discount));
        const cashPaid = round2(Math.min(total, Math.max(0, input.paid ?? 0)));
        const remainingBeforeCredit = round2(total - cashPaid);

        if (input.paymentMethod === "credit" && cashPaid > 0) {
          throw new BusinessRuleError(
            "فاتورة أجور بائتمان لا تقبل مبلغًا مدفوعًا — اترك المبلغ صفرًا أو اختر وسيلة دفع فعلية",
          );
        }

        const splits = (input.paymentSplits ?? []).filter((s) => Number(s.amount) > 0);
        if (input.paymentMethod === "split") {
          if (splits.length < 2) {
            throw new BusinessRuleError("الدفع المجزأ يتطلب وسيطين على الأقل");
          }
          const splitsTotal = round2(splits.reduce((a, s) => a + Number(s.amount), 0));
          if (splitsTotal !== cashPaid) {
            throw new BusinessRuleError(
              `مجموع الأقساط (${splitsTotal.toFixed(2)}) لا يطابق المدفوع (${cashPaid.toFixed(2)})`,
            );
          }
          for (const s of splits) {
            if (s.method === "credit" || s.method === "split") {
              throw new BusinessRuleError(
                `قسط غير معتمد "${s.method}" — القنوات المسموحة: نقدية / تحويل بنكي / محفظة`,
              );
            }
          }
        }

        // لقطة الحالة الأصلية قبل التعديل
        const [oldGrains, oldInvoiceItems, oldSplits] = await Promise.all([
          this.custodyDocRepo.getMillingIntakeCustodyLines(tx, documentId),
          this.salesRepo.getSalesInvoiceItemsSnapshot(tx, invoice.id),
          this.salesRepo.getSalesPaymentSplitsSnapshot(tx, invoice.id),
        ]);

        const oldByItem = new Map<string, { bags: number; kg: number }>();
        for (const og of oldGrains) {
          const cur = oldByItem.get(og.item_id) ?? { bags: 0, kg: 0 };
          cur.bags += Number(og.bags_in || 0);
          cur.kg += Number(og.kg_in || 0);
          oldByItem.set(og.item_id, cur);
        }
        const newByItem = new Map<string, { bags: number; kg: number }>();
        for (const ng of input.grains) {
          const cur = newByItem.get(ng.itemId) ?? { bags: 0, kg: 0 };
          cur.bags += Number(ng.bags || 0);
          cur.kg += Number(ng.kg || 0);
          newByItem.set(ng.itemId, cur);
        }

        if (isFeeOnly) {
          if (input.customerId !== doc.customer_id) {
            throw new BusinessRuleError(
              "تم طحن أو تسليم الحبوب بالفعل — لا يمكن تغيير العميل في وضع تعديل الأجور فقط",
            );
          }
          if (input.warehouseId !== doc.warehouse_id) {
            throw new BusinessRuleError(
              "تم طحن أو تسليم الحبوب بالفعل — لا يمكن تغيير المستودع في وضع تعديل الأجور فقط",
            );
          }
          if (oldByItem.size !== newByItem.size) {
            throw new BusinessRuleError(
              "تم طحن أو تسليم الحبوب بالفعل — لا يمكن تعديل أصناف أو كميات الحبوب المستلمة",
            );
          }
          for (const [itemId, oldQty] of oldByItem.entries()) {
            const newQty = newByItem.get(itemId);
            if (
              !newQty ||
              Math.abs(oldQty.bags - newQty.bags) > 0.0005 ||
              Math.abs(oldQty.kg - newQty.kg) > 0.0005
            ) {
              throw new BusinessRuleError(
                "تم طحن أو تسليم الحبوب بالفعل — لا يمكن تعديل أصناف أو كميات الحبوب المستلمة",
              );
            }
          }
        } else {
          // حماية رصيد الأمانة: تأكد أن عكس الكميات القديمة (عند تغيير العميل أو خفض الكمية) لن يكسر رصيد العميل
          for (const [itemId, oldQty] of oldByItem.entries()) {
            const bal = await this.custodyRepo.lockCustodyBalance(
              tx,
              doc.customer_id,
              doc.warehouse_id,
              itemId,
            );
            const addBack =
              input.customerId === doc.customer_id && input.warehouseId === doc.warehouse_id
                ? (newByItem.get(itemId) ?? { bags: 0, kg: 0 })
                : { bags: 0, kg: 0 };
            const projectedKg = bal.kg - oldQty.kg + addBack.kg;
            const projectedBags = bal.bags - oldQty.bags + addBack.bags;
            if (projectedKg < -0.0005 || projectedBags < -0.0005) {
              throw new BusinessRuleError(
                `لا يمكن تقليل الكمية أو تغيير العميل لأن جزءاً من أمانة هذا الصنف قد تم صرفه أو تسليمه بالفعل`,
              );
            }
          }
        }

        const oldIntakeBags = oldGrains.reduce((s, g) => s + Number(g.bags_in || 0), 0);
        const oldIntakeKg = oldGrains.reduce((s, g) => s + Number(g.kg_in || 0), 0);

        const beforeSnapshot = {
          document: doc,
          invoice,
          editMode: editability.editMode,
          summary: {
            bags: oldIntakeBags,
            kg: oldIntakeKg,
            total: Number(invoice.total ?? 0),
            paid: Number(invoice.paid ?? 0),
            discount: Number(invoice.discount ?? 0),
          },
          items: oldGrains.map((g) => ({
            item_id: g.item_id,
            product_name_ar: g.item_name,
            bags: Number(g.bags_in || 0),
            kg: Number(g.kg_in || 0),
            quantity: Number(g.bags_in || 0) || Number(g.kg_in || 0),
          })),
          invoiceItems: oldInvoiceItems,
          paymentSplits: oldSplits,
        };

        const nextRevision = currentRevision + 1;
        const editReason = input.editReason.trim();

        // ١. عكس القيد المحاسبي النشط (على مستوى مستند المطحنة أو فاتورة المبيعات المربوطة)
        const [millingActiveEntry, invoiceActiveEntry] = await Promise.all([
          this.accountingService.findActiveEntryBySource(
            tx,
            "milling_service_document",
            documentId,
          ),
          this.accountingService.findActiveEntryBySource(tx, "sales_invoice", invoice.id),
        ]);
        const entriesToReverse = [millingActiveEntry, invoiceActiveEntry].filter(
          (entry, idx, arr): entry is NonNullable<typeof entry> =>
            Boolean(entry) && arr.findIndex((e) => e?.id === entry?.id) === idx,
        );
        let reversedJournalEntryId: string | null = null;
        for (const entry of entriesToReverse) {
          await this.accountingService.assertPeriodOpen(tx, entry.entryDate);
          const rev = await this.accountingService.reverseJournalEntryInner(tx, session, {
            entryId: entry.id,
            reason: `تعديل سند استلام مطحنة ${doc.document_number} (مراجعة ${nextRevision}): ${editReason}`,
            reversalDate: entry.entryDate,
          });
          reversedJournalEntryId = rev.reversalId;
        }

        // رصيد العميل قبل عكس الفاتورة: مرجع قاعدة «التعديل لا يزيد المديونية» لحد الائتمان.
        let balanceBeforeEdit: number | null = null;
        if (doc.customer_id) {
          await this.salesRepo.customerBalanceLock(tx, doc.customer_id);
          balanceBeforeEdit = await this.salesRepo.getCustomerBalance(tx, doc.customer_id);
        }

        // ٢. عكس أثر دفتر العميل وحذف بنود الفاتورة وتقسيمات الدفع (وحذف سطور الأمانة فقط في التعديل الكامل)
        await this.salesRepo.reverseSalesCustomerLedger(
          tx,
          invoice.id,
          doc.customer_id,
          invoice.invoice_number,
          nextRevision,
          editReason,
        );
        await this.salesRepo.deleteSalesPaymentSplits(tx, invoice.id);
        await this.salesRepo.restoreSalesBatchesAndDeleteItems(tx, invoice.id);

        const custodyDocNumber =
          oldGrains[0]?.doc_number || (await this.custodyRepo.nextCustodyReceiptNumber(tx));
        if (!isFeeOnly) {
          await this.custodyDocRepo.deleteMillingIntakeCustodyLines(tx, documentId);
        }

        // ٣. فحص العميل الجديد (حد الائتمان وتسوية الرصيد الدائن بعد عكس الدفتر القديم)
        let advanceApplied = 0;
        let effectivePaid = cashPaid;
        let finalRemaining = remainingBeforeCredit;

        if (remainingBeforeCredit > 0) {
          await this.salesRepo.customerBalanceLock(tx, input.customerId);
          const { allowed, currentBalance, creditLimit, projectedBalance } =
            await this.salesRepo.customerCreditLimitAllows(
              tx,
              input.customerId,
              remainingBeforeCredit,
              {
                balanceBeforeEdit: input.customerId === doc.customer_id ? balanceBeforeEdit : null,
              },
            );
          if (!allowed) {
            throw new BusinessRuleError(
              `تجاوز حد الائتمان للعميل: الرصيد بعد التعديل (${projectedBalance}) يتجاوز الحد (${creditLimit})`,
            );
          }
          if (currentBalance < 0) {
            advanceApplied = round2(Math.min(round2(-currentBalance), remainingBeforeCredit));
            effectivePaid = round2(cashPaid + advanceApplied);
            finalRemaining = round2(total - effectivePaid);
          }
        }

        const cleanUserNote = input.notes
          ?.replace(/\s*—?\s*\[تسوية تلقائية من الرصيد الدائن:[^\]]+\]/g, "")
          .trim();
        const invoiceNote =
          [
            cleanUserNote || null,
            advanceApplied > 0 ? `[تسوية تلقائية من الرصيد الدائن: ${advanceApplied}]` : null,
          ]
            .filter(Boolean)
            .join(" — ") || null;

        const resolvedMethod = await resolveWritablePaymentMethod(
          tx,
          input.paymentMethod === "split"
            ? "split"
            : (input.paymentMethodId ?? input.paymentMethod),
          "sales",
        );

        // ٤. تحديث رأس فاتورة الأجور ورأس مستند المطحنة
        const preservedInvoiceCreatedAt = dateChanged ? targetDate : invoice.created_at;
        const preservedDocReceivedAt = dateChanged ? targetDate : doc.received_at;

        await this.salesRepo.updateSalesInvoiceHeader(tx, {
          invoiceId: invoice.id,
          customerId: input.customerId,
          warehouseId: input.warehouseId,
          paymentMethod: resolvedMethod,
          cashboxId: input.cashboxId ?? null,
          bankAccountId: input.bankAccountId ?? null,
          paymentMethodId: input.paymentMethodId ?? null,
          paymentReference: input.paymentReference ?? null,
          subtotal: gross,
          tax: 0,
          discount,
          total,
          paid: cashPaid,
          advanceApplied,
          note: invoiceNote,
          saleDate: preservedInvoiceCreatedAt,
          revisionCount: nextRevision,
          editedBy: session.userId,
          editReason,
        });

        const billedQuantity =
          input.feeQuantity > 0
            ? input.feeQuantity
            : input.billingBasis === "PER_BAG"
              ? input.grains.reduce((s, g) => s + Number(g.bags || 0), 0)
              : input.grains.reduce((s, g) => s + Number(g.kg || 0), 0);
        const feePerUnit =
          billedQuantity > 0 ? Math.round((gross / billedQuantity) * 10000) / 10000 : round2(gross);

        await this.salesRepo.insertSalesInvoiceItem(tx, {
          invoiceId: invoice.id,
          productId: input.serviceItemId,
          quantity: billedQuantity,
          unitPrice: feePerUnit,
          taxRate: 0,
          taxAmount: 0,
          total: gross,
          lineType: "SERVICE",
          stockEffect: "NONE",
        });

        await this.custodyDocRepo.updateMillingServiceDocumentHeader(tx, {
          documentId,
          customerId: input.customerId,
          warehouseId: input.warehouseId,
          billingBasis: input.billingBasis,
          feePerUnit,
          feeQuantity: billedQuantity,
          receivedAt: preservedDocReceivedAt,
          revisionCount: nextRevision,
          editedBy: session.userId,
          editReason,
        });

        // ٥. إعادة إدراج سطور الحبوب في دفتر الأمانات (في التعديل الكامل فقط؛ في fee_only تبقى سطور الأمانة كما هي)
        if (!isFeeOnly) {
          for (const g of input.grains) {
            await this.custodyRepo.insertCustodyMovement(tx, {
              customerId: input.customerId,
              warehouseId: input.warehouseId,
              itemId: g.itemId,
              movementType: "INTAKE",
              bags: g.bags,
              kg: g.kg,
              referenceNumber: custodyDocNumber,
              notes: `استلام بموجب مستند ${doc.document_number} (v${nextRevision})`,
              createdBy: session.userId,
              millingDocumentId: documentId,
              createdAt: preservedDocReceivedAt,
              revisionCount: nextRevision,
              editedBy: session.userId,
              editReason,
            });
          }
        }

        // ٦. ترحيل أثر دفتر العميل وتقسيمات الدفع الجديدة
        if (remainingBeforeCredit > 0) {
          await this.salesRepo.insertCustomerLedgerEntry(tx, {
            customerId: input.customerId,
            entryType: "INVOICE",
            amount: remainingBeforeCredit,
            referenceId: invoice.id,
            referenceType: "sales_invoice",
            notes:
              advanceApplied > 0
                ? `فاتورة خدمة مطحنة معدّلة (v${nextRevision}): ${invoice.invoice_number} (مُسوّاة من رصيد دائن: ${advanceApplied})`
                : `فاتورة خدمة مطحنة آجلة معدّلة (v${nextRevision}): ${invoice.invoice_number}`,
            createdAt: preservedInvoiceCreatedAt,
          });
          await this.salesRepo.recalculateCustomerBalance(tx, input.customerId);
        }

        if (input.paymentMethod === "split" && splits.length >= 2) {
          for (const s of splits) {
            const method = await resolveWritablePaymentMethod(
              tx,
              s.paymentMethodId ?? s.payment_method_id ?? s.method,
              "customer_collection",
            );
            assertNotCreditTender(method, "قسط الدفع المجزأ");
            await this.salesRepo.insertCustomerPaymentSplit(tx, {
              customerId: input.customerId,
              invoiceId: invoice.id,
              paymentMethod: method,
              paymentMethodId: s.paymentMethodId ?? s.payment_method_id ?? null,
              cashboxId: s.cashboxId ?? null,
              bankAccountId: s.bankAccountId ?? null,
              amount: Number(s.amount),
              reference: s.reference ?? null,
              createdBy: session.userId,
            });
          }
        }

        // ٧. إنشاء القيد المحاسبي الجديد المتوازن
        const journalLines: Array<{
          account_code: string;
          debit?: number;
          credit?: number;
          memo?: string | null;
        }> = [];
        if (cashPaid > 0) {
          if (input.paymentMethod === "split" && splits.length >= 2) {
            for (const s of splits) {
              const splitAccount = await this.salesRepo.resolveVesselAccountCode(tx, {
                paymentMethodId: s.paymentMethodId ?? s.payment_method_id ?? s.method,
                cashboxId: s.cashboxId,
                bankAccountId: s.bankAccountId,
              });
              journalLines.push({
                account_code: splitAccount,
                debit: Number(s.amount),
                memo: `تحصيل مجزأ — أجور طحن معدّلة ${doc.document_number} (v${nextRevision})`,
              });
            }
          } else {
            const cashAccount = await this.salesRepo.resolveVesselAccountCode(tx, {
              paymentMethodId: input.paymentMethodId ?? input.paymentMethod,
              bankAccountId: input.bankAccountId,
              cashboxId: input.cashboxId,
            });
            journalLines.push({
              account_code: cashAccount,
              debit: cashPaid,
              memo: `تحصيل أجور طحن معدّلة ${doc.document_number} (v${nextRevision})`,
            });
          }
        }
        if (remainingBeforeCredit > 0) {
          journalLines.push({
            account_code: "1211",
            debit: remainingBeforeCredit,
            memo: `ذمم عميل — أجور طحن معدّلة ${doc.document_number} (v${nextRevision})`,
          });
        }
        const netRevenue = round2(Math.max(0, gross - discount));
        if (netRevenue > 0) {
          journalLines.push({
            account_code: "4311",
            credit: netRevenue,
            memo:
              discount > 0
                ? `إيراد خدمة طحن صافي (بعد خصم ${discount.toFixed(2)}) — ${doc.document_number} (v${nextRevision})`
                : `إيراد خدمة طحن معدّلة ${doc.document_number} (v${nextRevision})`,
          });
        }

        let newJournalEntryId: string | null = null;
        if (journalLines.length >= 2) {
          const je = await this.accountingService.createJournalEntryInner(tx, session, {
            memo: `فاتورة خدمة مطحنة معدّلة ${doc.document_number} (v${nextRevision})`,
            entryDate: targetDate,
            sourceType: "milling_service_document",
            sourceId: documentId,
            isSystem: true,
            lines: journalLines,
          });
          newJournalEntryId = je.entryId;
        }

        // ٨. حفظ لقطة المراجعة والتدقيق
        const [newDoc, newInvoice, newGrains, newInvoiceItems, newSplits] = await Promise.all([
          this.custodyDocRepo.lockMillingIntakeForEdit(tx, documentId),
          this.salesRepo.lockSalesInvoiceForEdit(tx, invoice.id),
          this.custodyDocRepo.getMillingIntakeCustodyLines(tx, documentId),
          this.salesRepo.getSalesInvoiceItemsSnapshot(tx, invoice.id),
          this.salesRepo.getSalesPaymentSplitsSnapshot(tx, invoice.id),
        ]);

        const newIntakeBags = newGrains.reduce((s, g) => s + Number(g.bags_in || 0), 0);
        const newIntakeKg = newGrains.reduce((s, g) => s + Number(g.kg_in || 0), 0);

        const afterSnapshot = {
          document: newDoc,
          invoice: newInvoice,
          summary: {
            bags: newIntakeBags,
            kg: newIntakeKg,
            total,
            paid: effectivePaid,
            discount,
          },
          items: newGrains.map((g) => ({
            item_id: g.item_id,
            product_name_ar: g.item_name,
            bags: Number(g.bags_in || 0),
            kg: Number(g.kg_in || 0),
            quantity: Number(g.bags_in || 0) || Number(g.kg_in || 0),
          })),
          invoiceItems: newInvoiceItems,
          paymentSplits: newSplits,
        };

        await this.custodyDocRepo.insertMillingRevision(tx, {
          documentType: "milling_intake",
          documentId,
          documentNumber: doc.document_number,
          revisionNumber: nextRevision,
          editReason,
          editedBy: session.userId,
          beforeSnapshot,
          afterSnapshot,
          reversedJournalEntryId,
          newJournalEntryId,
        });

        await tx.query(
          `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
         VALUES ($1::uuid, 'milling.intake.edited', 'milling_service_document', $2::uuid, $3::jsonb)`,
          [
            session.userId,
            documentId,
            JSON.stringify({
              documentNumber: doc.document_number,
              invoiceNumber: invoice.invoice_number,
              revisionNumber: nextRevision,
              editReason,
              previousTotal: Number(invoice.total ?? 0),
              newTotal: total,
              previousBags: oldIntakeBags,
              newBags: newIntakeBags,
              previousKg: oldIntakeKg,
              newKg: newIntakeKg,
              reversedJournalEntryId,
              newJournalEntryId,
            }),
          ],
        );

        return {
          ok: true,
          documentId,
          documentNumber: doc.document_number,
          invoiceId: invoice.id,
          invoiceNumber: invoice.invoice_number,
          revisionNumber: nextRevision,
          total,
          paid: effectivePaid,
          advanceApplied,
          remaining: finalRemaining,
          reversedJournalEntryId,
          newJournalEntryId,
        };
      })
      .then((res) => {
        this.cacheService.delete("catalog:customers");
        return res;
      });
  }

  async getDeliveryEditContext(session: ServerSession, idOrDocNumber: string) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertMillingEditRole(session, tx);

      const voucher = await this.custodyDocRepo.resolveDeliveryVoucherForEdit(tx, idOrDocNumber);
      if (!voucher) throw new NotFoundError("milling_delivery_voucher", idOrDocNumber);

      const [blockers, revisions] = await Promise.all([
        this.custodyDocRepo.checkMillingDeliveryBlockers(tx, voucher),
        this.custodyDocRepo.getMillingRevisions(tx, "milling_delivery", voucher.stableId),
      ]);

      return {
        voucher: {
          id: voucher.stableId,
          document_number: voucher.docNumber,
          customer_id: voucher.customerId,
          customer_name: voucher.customerName,
          warehouse_id: voucher.warehouseId,
          warehouse_name: voucher.warehouseName,
          milling_document_id: voucher.millingDocumentId,
          created_at: voucher.createdAt,
          notes: voucher.notes,
          revision_count: voucher.revisionCount,
          last_edited_at: voucher.lastEditedAt,
          last_edit_reason: voucher.lastEditReason,
        },
        lines: voucher.rows.map((r) => ({
          id: r.id,
          item_id: r.item_id,
          item_name: r.item_name,
          item_sku: r.item_sku,
          item_class: r.item_class,
          bags: Number(r.bags_out || 0),
          kg: Number(r.kg_out || 0),
          notes: r.notes,
        })),
        blockers,
        revisions,
      };
    });
  }

  async getDeliveryRevisions(session: ServerSession, idOrDocNumber: string) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertMillingViewRole(session, tx);
      return this.custodyDocRepo.getMillingRevisions(tx, "milling_delivery", idOrDocNumber);
    });
  }

  async updateDelivery(
    session: ServerSession,
    idOrDocNumber: string,
    input: UpdateMillingDeliveryDto,
  ): Promise<{
    ok: boolean;
    documentId: string;
    deliveryNumber: string;
    revisionNumber: number;
    totalBags: number;
    totalKg: number;
  }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertMillingEditRole(session, tx);

      if (!input.lines || input.lines.length === 0) {
        throw new ValidationError("يجب أن يحتوي سند التسليم على بند واحد على الأقل");
      }

      const voucher = await this.custodyDocRepo.resolveDeliveryVoucherForEdit(tx, idOrDocNumber);
      if (!voucher) throw new NotFoundError("milling_delivery_voucher", idOrDocNumber);

      if (input.expectedRevision != null && input.expectedRevision !== voucher.revisionCount) {
        throw new BusinessRuleError(
          `تم تعديل سند التسليم مسبقاً من مستخدم آخر (النسخة الحالية ${voucher.revisionCount}). أعد فتح السند قبل الحفظ.`,
        );
      }

      const blockers = await this.custodyDocRepo.checkMillingDeliveryBlockers(tx, voucher);
      if (blockers.length > 0) {
        throw new BusinessRuleError(blockers[0]);
      }

      if (voucher.millingDocumentId && input.customerId !== voucher.customerId) {
        throw new BusinessRuleError("لا يمكن تغيير العميل في سند تسليم مرتبط بمستند خدمة مطحنة");
      }

      const originalDate = (voucher.createdAt || "").slice(0, 10);
      const targetDate = input.documentDate ? input.documentDate.slice(0, 10) : originalDate;
      await this.accountingService.assertPeriodOpen(tx, originalDate);
      await this.accountingService.assertPeriodOpen(tx, targetDate);

      // تجميع السطور حسب الصنف لتفادي التكرار داخل السند نفسه
      const groupedLines = new Map<string, { itemId: string; bags: number; kg: number }>();
      for (const line of input.lines) {
        const existing = groupedLines.get(line.itemId);
        if (existing) {
          existing.bags += line.bags;
          existing.kg += line.kg;
        } else {
          groupedLines.set(line.itemId, {
            itemId: line.itemId,
            bags: Number(line.bags || 0),
            kg: Number(line.kg || 0),
          });
        }
      }
      const deliveryLines = [...groupedLines.values()].sort((a, b) =>
        a.itemId.localeCompare(b.itemId),
      );

      const allowNegative = await this.custodyRepo.getAllowNegativeCustodyDelivery(tx);

      // احتساب الكميات القديمة لهذا السند كي تُستعاد افتراضياً عند التحقق من الرصيد المتاح
      const oldDeliveredByItem = new Map<string, { bags: number; kg: number }>();
      for (const row of voucher.rows) {
        const cur = oldDeliveredByItem.get(row.item_id) ?? { bags: 0, kg: 0 };
        cur.bags += Number(row.bags_out || 0);
        cur.kg += Number(row.kg_out || 0);
        oldDeliveredByItem.set(row.item_id, cur);
      }

      if (!allowNegative) {
        for (const line of deliveryLines) {
          const bal = await this.custodyRepo.lockCustodyBalance(
            tx,
            input.customerId,
            input.warehouseId,
            line.itemId,
          );
          const reclaimed =
            input.customerId === voucher.customerId && input.warehouseId === voucher.warehouseId
              ? (oldDeliveredByItem.get(line.itemId) ?? { bags: 0, kg: 0 })
              : { bags: 0, kg: 0 };
          const effectiveKg = bal.kg + reclaimed.kg;
          const effectiveBags = bal.bags + reclaimed.bags;
          if (
            effectiveKg + 0.0005 < line.kg ||
            (line.bags > 0 && effectiveBags + 0.0005 < line.bags)
          ) {
            throw new BusinessRuleError(
              `رصيد الأمانات المتاح للتسليم غير كافٍ لأحد الأصناف: المتاح بعد استرداد السند (${effectiveKg} كجم / ${effectiveBags} كيس)، المطلوب (${line.kg} كجم / ${line.bags} كيس)`,
            );
          }
        }
      }

      const oldBags = voucher.rows.reduce((s, r) => s + Number(r.bags_out || 0), 0);
      const oldKg = voucher.rows.reduce((s, r) => s + Number(r.kg_out || 0), 0);

      const beforeSnapshot = {
        voucher: {
          id: voucher.stableId,
          document_number: voucher.docNumber,
          customer_id: voucher.customerId,
          customer_name: voucher.customerName,
          warehouse_id: voucher.warehouseId,
          warehouse_name: voucher.warehouseName,
          created_at: voucher.createdAt,
          notes: voucher.notes,
        },
        summary: {
          bags: oldBags,
          kg: oldKg,
        },
        items: voucher.rows.map((r) => ({
          item_id: r.item_id,
          product_name_ar: r.item_name,
          bags: Number(r.bags_out || 0),
          kg: Number(r.kg_out || 0),
          quantity: Number(r.bags_out || 0) || Number(r.kg_out || 0),
        })),
      };

      const nextRevision = voucher.revisionCount + 1;
      const editReason = input.editReason.trim();

      // حذف السطور القديمة وإعادة إدراج السطور الجديدة مع الحفاظ على رقم السند والمعرف المستقر لأول سطر
      await this.custodyDocRepo.deleteMillingDeliveryLinesByVoucher(tx, {
        docNumber: voucher.rows[0].doc_number,
        stableId: voucher.stableId,
      });

      const preservedDeliveryTimestamp =
        targetDate === originalDate ? voucher.createdAt : targetDate;

      for (let i = 0; i < deliveryLines.length; i++) {
        const line = deliveryLines[i];
        await this.custodyRepo.insertCustodyMovement(tx, {
          id: i === 0 ? voucher.stableId : undefined,
          customerId: input.customerId,
          warehouseId: input.warehouseId,
          itemId: line.itemId,
          movementType: "DELIVERY",
          bags: line.bags,
          kg: line.kg,
          referenceNumber: voucher.docNumber,
          notes: input.notes?.trim() || null,
          createdBy: session.userId,
          millingDocumentId: voucher.millingDocumentId,
          createdAt: preservedDeliveryTimestamp,
          revisionCount: nextRevision,
          editedBy: session.userId,
          editReason,
        });
      }

      const updatedVoucher = await this.custodyDocRepo.resolveDeliveryVoucherForEdit(
        tx,
        voucher.stableId,
      );
      const newBags = deliveryLines.reduce((s, l) => s + l.bags, 0);
      const newKg = deliveryLines.reduce((s, l) => s + l.kg, 0);

      const afterSnapshot = {
        voucher: {
          id: voucher.stableId,
          document_number: voucher.docNumber,
          customer_id: input.customerId,
          customer_name: updatedVoucher?.customerName ?? null,
          warehouse_id: input.warehouseId,
          warehouse_name: updatedVoucher?.warehouseName ?? null,
          created_at: updatedVoucher?.createdAt ?? targetDate,
          notes: input.notes?.trim() || null,
        },
        summary: {
          bags: newBags,
          kg: newKg,
        },
        items: (updatedVoucher?.rows ?? []).map((r) => ({
          item_id: r.item_id,
          product_name_ar: r.item_name,
          bags: Number(r.bags_out || 0),
          kg: Number(r.kg_out || 0),
          quantity: Number(r.bags_out || 0) || Number(r.kg_out || 0),
        })),
      };

      await this.custodyDocRepo.insertMillingRevision(tx, {
        documentType: "milling_delivery",
        documentId: voucher.stableId,
        documentNumber: voucher.docNumber,
        revisionNumber: nextRevision,
        editReason,
        editedBy: session.userId,
        beforeSnapshot,
        afterSnapshot,
        reversedJournalEntryId: null,
        newJournalEntryId: null,
      });

      await tx.query(
        `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
         VALUES ($1::uuid, 'milling.delivery.edited', 'custody_ledger', $2::uuid, $3::jsonb)`,
        [
          session.userId,
          voucher.stableId,
          JSON.stringify({
            documentNumber: voucher.docNumber,
            revisionNumber: nextRevision,
            editReason,
            previousBags: oldBags,
            newBags,
            previousKg: oldKg,
            newKg,
          }),
        ],
      );

      return {
        ok: true,
        documentId: voucher.stableId,
        deliveryNumber: voucher.docNumber,
        revisionNumber: nextRevision,
        totalBags: newBags,
        totalKg: newKg,
      };
    });
  }

  /**
   * عكس عملية طحن ذرياً: استعادة أمانات الحبوب + خصم النواتج (بشرط عدم تسليمها)
   * + استعادة المواد التشغيلية للمخزون + عكس القيود المحاسبية والتكاليف المباشرة.
   */
  async reverseMillingOperation(
    session: ServerSession,
    operationId: string,
    dto: ReverseMillingOperationDto,
  ): Promise<{ ok: boolean; operationId: string; referenceNumber: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertMillingEditRole(session, tx);

      const op = await this.millingOpsRepo.lockOperationForReversal(tx, operationId);
      if (!op) throw new NotFoundError("عملية الطحن", operationId);
      if (op.status === "REVERSED") {
        throw new BusinessRuleError(`عملية الطحن ${op.reference_number} معكوسة بالفعل`);
      }

      const reason = dto.reason.trim();
      await this.accountingService.assertPeriodOpen(tx, op.operation_date.slice(0, 10));

      // 1. عكس حركات أمانات الطحن (خصم النواتج ثم إعادة الحبوب)
      const custodyLines = await this.millingOpsRepo.loadOperationCustodyLines(
        tx,
        op.id,
        op.reference_number,
      );
      for (const cl of custodyLines) {
        if (cl.entry_type === "ADJUSTMENT" && Number(cl.kg_in) > 0) {
          const outBags = Number(cl.bags_in || 0);
          const outKg = Number(cl.kg_in || 0);
          const bal = await this.custodyRepo.lockCustodyBalance(
            tx,
            cl.customer_id,
            cl.warehouse_id,
            cl.item_id,
          );
          if (bal.kg < outKg || (outBags > 0 && bal.bags < outBags)) {
            throw new BusinessRuleError(
              `لا يمكن عكس عملية الطحن ${op.reference_number} لأن العميل استلم جزءاً من النواتج بالفعل`,
            );
          }
          await this.custodyDocRepo.insertAdjustment(tx, {
            customerId: cl.customer_id,
            warehouseId: cl.warehouse_id,
            itemId: cl.item_id,
            bagsDelta: -outBags,
            kgDelta: -outKg,
            reason: `عكس ناتج عملية طحن ${op.reference_number}: ${reason}`,
            referenceNumber: op.reference_number,
            createdBy: session.userId,
          });
        } else if (cl.entry_type === "MILLING" && Number(cl.kg_out) > 0) {
          await this.custodyDocRepo.insertAdjustment(tx, {
            customerId: cl.customer_id,
            warehouseId: cl.warehouse_id,
            itemId: cl.item_id,
            bagsDelta: Number(cl.bags_out || 0),
            kgDelta: Number(cl.kg_out || 0),
            reason: `استرداد حبوب عملية طحن ${op.reference_number}: ${reason}`,
            referenceNumber: op.reference_number,
            createdBy: session.userId,
          });
        }
      }

      // 2. عكس القيد المحاسبي واستعادة المواد التشغيلية للمخزون
      if (op.journal_entry_id) {
        await this.accountingService.reverseJournalEntryInner(tx, session, {
          entryId: op.journal_entry_id,
          reason: `عكس صرف مواد تشغيلية لعملية الطحن ${op.reference_number}: ${reason}`,
          reversalDate: op.operation_date.slice(0, 10),
        });
      }

      const consumables = await this.millingOpsRepo.loadOperationConsumables(tx, op.id);
      for (const c of consumables) {
        if (c.status === "REVERSED") continue;
        const revMove = await this.stockEngine.postStockDeltaDetailed(tx, {
          productId: c.product_id,
          warehouseId: c.warehouse_id,
          ownerType: "COMPANY",
          ownerId: null,
          signedQty: roundN(Number(c.base_quantity), 3),
          unitCost: Number(c.unit_cost || 0),
          movementKind: "RECEIPT",
          sourceType: "milling_consumption_reversal",
          sourceId: op.id,
          note: `عكس صرف مواد تشغيلية لعملية طحن ${op.reference_number}: ${reason}`,
          actorId: session.userId,
          movementTypeLegacy: null,
        });
        await tx.query(
          `UPDATE public.milling_operation_consumables
              SET status = 'REVERSED',
                  reversal_stock_movement_id = $2::uuid
            WHERE id = $1::uuid`,
          [c.id, revMove?.movementId ?? null],
        );
      }

      // 3. عكس تكاليف العمالة المباشرة المرتبطة ومصروفاتها
      const directCosts = await this.millingOpsRepo.loadOperationDirectCosts(tx, op.id);
      for (const dc of directCosts) {
        if (dc.status === "REVERSED") continue;
        if (dc.journal_entry_id) {
          await this.accountingService.reverseJournalEntryInner(tx, session, {
            entryId: dc.journal_entry_id,
            reason: `عكس تكلفة طحن مباشرة لعملية ${op.reference_number}: ${reason}`,
            reversalDate: op.operation_date.slice(0, 10),
          });
        }
        if (dc.expense_entry_id) {
          await tx.query(
            `UPDATE public.expense_entries
                SET status = 'REVERSED'::public.expense_status,
                    cancel_reason = $2,
                    cancelled_at = now()
              WHERE id = $1::uuid`,
            [dc.expense_entry_id, reason],
          );
        }
        await tx.query(
          `UPDATE public.milling_operation_direct_costs
              SET status = 'REVERSED'
            WHERE id = $1::uuid`,
          [dc.id],
        );
      }

      await tx.query(
        `UPDATE public.milling_operations
            SET status = 'REVERSED',
                reversed_at = now(),
                reversed_by = $2::uuid,
                reversal_reason = $3,
                updated_at = now()
          WHERE id = $1::uuid`,
        [op.id, session.userId, reason],
      );

      return {
        ok: true,
        operationId: op.id,
        referenceNumber: op.reference_number,
      };
    });
  }
}
