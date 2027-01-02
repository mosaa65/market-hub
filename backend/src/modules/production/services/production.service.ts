import { randomUUID } from "node:crypto";
import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { TransactionRunner } from "../../../core/database/transaction-runner";
import { businessTodayKey } from "../../../core/database/business-time";
import { ServerSession } from "../../../core/auth/session-context";
import {
  AuthorizationError,
  BusinessRuleError,
  NotFoundError,
  ValidationError,
} from "../../../core/errors/domain-error";
import { IdentityRepository } from "../../identity/infrastructure/identity.repository";
import { StockEngine } from "../../stock/domain/stock-engine";
import { inventoryAccountCodeForClass } from "../../stock/domain/inventory-account";
import { StockRepository, roundN } from "../../stock/infrastructure/stock.repository";
import { AccountingService } from "../../accounting/services/accounting.service";
import { ProductionRepository } from "../infrastructure/production.repository";
import { ExpensesRepository } from "../../expenses/infrastructure/expenses.repository";
import {
  CreateProductionOrderDto,
  ReverseProductionOrderDto,
  SmartManufactureDto,
  UpdateProductionOrderDto,
} from "../dto/production.dto";
import {
  allocateProductionCosts,
  CostAllocationError,
  deductFromPools,
  resolveOutputAllocationWeights,
  type CostPool,
} from "../domain/cost-allocation";

/*
 * قاعدة توزيع تكلفة التشغيلة على النواتج أصبحت في domain/cost-allocation.ts
 * (مجمّعات تكلفة قابلة للتخصيص + الوزن أولاً). يُعاد تصدير محلل الأوزان هنا
 * للحفاظ على مسار الاستيراد القديم في الاختبارات.
 */
export { resolveOutputAllocationWeights };

/** نفس نمط الواجهة (use-milling-costs-settings): أصناف الوقود لا تُعد حبوباً في ميزان الكتلة. */
const FUEL_NAME_PATTERN = /ديزل|سولار|وقود|diesel|fuel/i;

@Injectable()
export class ProductionService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly productionRepo: ProductionRepository,
    private readonly expensesRepo: ExpensesRepository,
    private readonly stockRepo: StockRepository,
    private readonly stockEngine: StockEngine,
    private readonly identityRepo: IdentityRepository,
    private readonly accountingService: AccountingService,
  ) {}

  private async assertProductionRole(session: ServerSession, tx: any): Promise<void> {
    for (const r of ["owner", "manager", "warehouse", "accountant"]) {
      if (await this.identityRepo.hasRole(tx, session.userId, r)) return;
    }
    throw new AuthorizationError("غير مصرح لك بإجراء أوامر الإنتاج والتصنيع");
  }

  private async assertProductionEditRole(session: ServerSession, tx: any): Promise<void> {
    for (const r of ["owner", "manager", "accountant"]) {
      if (await this.identityRepo.hasRole(tx, session.userId, r)) return;
    }
    throw new AuthorizationError("تعديل أوامر الإنتاج مسموح فقط للمالك أو المدير أو المحاسب");
  }

  async getCostSources(session: ServerSession): Promise<any[]> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertProductionRole(session, tx);
      return this.productionRepo.getCostSources(tx);
    });
  }

  async getOrderCostDetail(
    session: ServerSession,
    orderId: string,
  ): Promise<Record<string, unknown>> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertProductionRole(session, tx);
      return this.productionRepo.getOrderCostDetail(tx, orderId);
    });
  }

  async getOrderEditContext(session: ServerSession, orderId: string) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertProductionEditRole(session, tx);

      const header = await this.productionRepo.lockProductionOrderForEdit(tx, orderId);
      if (!header) throw new NotFoundError("production order", orderId);

      const [materials, outputs, allocations, losses, blockers, revisions] = await Promise.all([
        this.productionRepo.getOrderMaterialsSnapshot(tx, orderId),
        this.productionRepo.getOrderOutputsSnapshot(tx, orderId),
        this.productionRepo.getOrderAllocationsSnapshot(tx, orderId),
        this.productionRepo.getOrderLossesSnapshot(tx, orderId),
        this.productionRepo.checkProductionOrderBlockers(tx, orderId, header),
        this.productionRepo.getOrderRevisions(tx, orderId),
      ]);

      return {
        order: header,
        materials,
        outputs,
        allocations,
        losses,
        canEdit: blockers.length === 0,
        blockers,
        revisions,
      };
    });
  }

  async getOrderRevisions(session: ServerSession, orderId: string) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertProductionRole(session, tx);
      return this.productionRepo.getOrderRevisions(tx, orderId);
    });
  }

  private async postProductionOrderBody(
    tx: PoolClient,
    session: ServerSession,
    opts: {
      orderId: string;
      orderNumber: string;
      warehouseId: string;
      costCenterId: string | null;
      productionDate: string;
      input: Pick<
        CreateProductionOrderDto,
        "materials" | "outputs" | "expenses" | "directCosts" | "losses" | "recoveries"
      >;
      revisionNumber?: number;
    },
  ): Promise<{
    totalWip: number;
    totalMaterialCost: number;
    totalConversionCost: number;
    outputCost: number;
    newJournalEntryIds: string[];
    completionJournalEntryId: string | null;
  }> {
    const { orderId, orderNumber, warehouseId, costCenterId, productionDate, input } = opts;
    const revSuffix = opts.revisionNumber != null ? ` (مراجعة ${opts.revisionNumber})` : "";
    const batchSettings = await this.productionRepo.loadBatchSettings(tx);
    const newJournalEntryIds: string[] = [];
    let completionJournalEntryId: string | null = null;

    // الوقود (الديزل) مادة خام بلا كتلة حبوب: لا يدخل في ميزان الكتلة ولا يُخصم منه فاقد أو أكياس.
    const defaultDieselId = await this.productionRepo.loadDefaultDieselProductId(tx);
    const isFuelProduct = (p: {
      id: string;
      name_ar?: string | null;
      name?: string | null;
      sku?: string | null;
    }) =>
      p.id === defaultDieselId ||
      FUEL_NAME_PATTERN.test(`${p.name_ar ?? ""} ${p.name ?? ""} ${p.sku ?? ""}`);
    const outputProductIds = new Set(input.outputs.map((o) => o.product_id));

    let actualOutputTotal = 0;
    let outputLayerVariance = 0;
    const outputGroupTotals = new Map<string, number>();

    const receiveLine = async (po: PreparedLine) => {
      const allocated = roundN(po.allocated, 2);
      const unitCost = po.baseQty > 0 ? roundN(allocated / po.baseQty, 9) : 0;
      const isRecovery = po.role === "RECOVERY";

      const outputId = await this.productionRepo.insertProductionOutput(tx, {
        orderId,
        productId: po.product.id,
        enteredQuantity: po.enteredQty,
        uomId: po.uomId,
        baseUomId: po.product.base_uom_id ?? po.product.unit_id,
        uomConversionFactor: po.factor,
        baseQuantity: po.baseQty,
        massKg: po.massKg,
        allocationValuePerBase: isRecovery
          ? (po.explicitValuePerBase ?? unitCost)
          : (po.explicitValuePerBase ?? (po.massKg && po.baseQty > 0 ? po.massKg / po.baseQty : 1)),
        allocatedCost: allocated,
        unitCost,
        inventoryAccountCode:
          po.product.inventory_account_code || inventoryAccountCodeForClass(po.product.item_class),
        batchNumber: po.batchNumber,
        expiryDate: po.expiryDate,
        outputRole: po.role,
        recoverySourceProductId: isRecovery ? po.sourceProductId : null,
      });

      const outStockVal = await this.stockEngine.postStockDelta(tx, {
        productId: po.product.id,
        warehouseId,
        ownerType: "COMPANY",
        ownerId: null,
        signedQty: po.baseQty,
        unitCost,
        // التكلفة المخصصة تدخل المخزون كاملة دون فرق قسمة/ضرب.
        exactValue: allocated,
        movementKind: "RECEIPT",
        sourceType: "production_output",
        sourceId: outputId,
        note: isRecovery
          ? `أكياس مستردة من تشغيلة ${orderNumber}${revSuffix}`
          : `إنتاج تام من أمر إنتاج ${orderNumber}${revSuffix}`,
        actorId: session.userId,
        movementTypeLegacy: "production_in",
      });

      const { rows: outMovRows } = await tx.query<{ id: string; total_cost: string }>(
        `SELECT id::text, total_cost::text
           FROM public.stock_movements
          WHERE source_type = 'production_output' AND source_id = $1::uuid
          ORDER BY created_at DESC, id DESC LIMIT 1`,
        [outputId],
      );

      let batchId: string | null = null;
      if (po.product.tracking === "BATCH" && po.batchNumber) {
        batchId = await this.productionRepo.insertOutputBatch(tx, {
          productId: po.product.id,
          warehouseId,
          batchNumber: po.batchNumber,
          expiryDate: po.expiryDate,
          quantity: po.baseQty,
          unitCost,
          note: `${isRecovery ? "أكياس مستردة" : "ناتج"} تشغيلة ${orderNumber}${revSuffix}`,
          createdBy: session.userId,
        });
      }

      await this.productionRepo.updateOutputCostAndMovement(
        tx,
        outputId,
        outMovRows[0]?.id ?? outputId,
        batchId,
        allocated,
        unitCost,
      );

      actualOutputTotal = roundN(actualOutputTotal + allocated, 2);
      const invCode =
        po.product.inventory_account_code || inventoryAccountCodeForClass(po.product.item_class);
      const invDelta = roundN(outStockVal?.layerDelta ?? allocated, 2);
      outputGroupTotals.set(invCode, roundN((outputGroupTotals.get(invCode) ?? 0) + invDelta, 2));
      outputLayerVariance = roundN(outputLayerVariance + roundN(allocated - invDelta, 2), 2);
    };

    // ── 0. أكياس المنشأة المستردة: تدخل المخزون أولاً بقيمة ثابتة (كمية × قيمة الوحدة)،
    // وتُخصم القيمة نفسها لاحقاً من تكلفة الحبوب. استلامها قبل صرف المواد يجعل الشوال
    // المُعاد استخدامه في التشغيلة نفسها (مادة تعبئة لناتج) يُصرف من رصيد موجود فعلاً.
    type PreparedLine = {
      product: NonNullable<Awaited<ReturnType<ProductionRepository["getProduct"]>>>;
      enteredQty: number;
      uomId: string | null;
      baseQty: number;
      massKg: number | null;
      factor: number;
      explicitValuePerBase: number | null;
      allocated: number;
      role: "PRODUCT" | "RECOVERY";
      batchNumber: string | null;
      expiryDate: string | null;
      /** للأكياس المستردة: الحبوب التي خرجت منها (اختياري). */
      sourceProductId: string | null;
    };
    const preparedRecoveries: PreparedLine[] = [];
    const recoveries = input.recoveries ?? [];
    for (let i = 0; i < recoveries.length; i++) {
      const rec = recoveries[i];
      const product = await this.productionRepo.getProduct(tx, rec.product_id);
      if (!product) throw new NotFoundError("product", rec.product_id);
      if (
        product.item_class !== "PACKAGING" ||
        product.item_nature === "SERVICE" ||
        product.inventory_policy !== "TRACKED" ||
        product.is_custody_item
      ) {
        throw new BusinessRuleError(
          `الصنف المسترد ${product.name_ar ?? product.name} يجب أن يكون مادة تعبئة مخزنية مملوكة للمنشأة`,
        );
      }
      if (product.tracking === "SERIAL") {
        throw new BusinessRuleError("لا يمكن استرداد صنف تعبئة متتبع بالأرقام التسلسلية");
      }
      // يجوز أن يكون الشوال المسترد هو نفسه مادة تعبئة مصروفة (إعادة استخدام)،
      // لكن لا يجوز أن يكون ناتجاً إنتاجياً في التشغيلة نفسها.
      if (outputProductIds.has(product.id)) {
        throw new BusinessRuleError(
          `الصنف ${product.name_ar ?? product.name} لا يمكن أن يكون مسترداً وناتجاً في التشغيلة نفسها`,
        );
      }
      const baseQty = await this.productionRepo.toBaseUnits(
        tx,
        product.id,
        rec.quantity,
        rec.uom_id ?? null,
      );
      const factor = rec.quantity > 0 ? baseQty / rec.quantity : 1;
      // قيمة الوحدة مُدخلة بالوحدة المختارة؛ تُحوّل لقيمة الوحدة الأساسية للتخزين.
      const total = roundN(rec.quantity * rec.unit_value, 2);
      let batchNum: string | null = null;
      if (product.tracking === "BATCH") {
        batchNum = `${orderNumber}-R${String(i + 1).padStart(2, "0")}`;
      }
      preparedRecoveries.push({
        product,
        enteredQty: rec.quantity,
        uomId: rec.uom_id ?? null,
        baseQty,
        massKg: null,
        factor,
        explicitValuePerBase: baseQty > 0 ? roundN(total / baseQty, 6) : rec.unit_value,
        allocated: total,
        role: "RECOVERY",
        batchNumber: batchNum,
        expiryDate: null,
        sourceProductId: rec.source_product_id ?? null,
      });
    }
    for (const po of preparedRecoveries) await receiveLine(po);

    // ── 1. صرف المواد الخام واحتساب التكلفة الفعلية ──
    let totalMaterialCost = 0;
    let totalInputMass = 0;
    const materialGroupTotals = new Map<string, number>();
    // مجمّعات التكلفة: كل مادة مصروفة بتكلفتها الفعلية ونواتجها المخصّصة (إن وُجدت).
    const materialPools: Array<
      CostPool & { productId: string; massKg: number; massBearingRaw: boolean; rawClass: boolean }
    > = [];

    for (const mat of input.materials) {
      const product = await this.productionRepo.getProduct(tx, mat.product_id);
      if (!product) throw new NotFoundError("product", mat.product_id);

      if (
        !product.item_class ||
        !["RAW_MATERIAL", "PACKAGING"].includes(product.item_class) ||
        product.item_nature === "SERVICE" ||
        product.inventory_policy !== "TRACKED"
      ) {
        throw new BusinessRuleError(
          `المادة ${product.name_ar ?? product.name} يجب أن تكون خاماً أو تعبئة مخزنية متتبعة للشركة`,
        );
      }
      if (product.is_custody_item) {
        throw new BusinessRuleError("مادة الأمر لا يمكن أن تكون صنف أمانة مملوكاً للعميل");
      }
      if (product.tracking === "SERIAL") {
        throw new BusinessRuleError(
          `التصنيع لا يدعم حالياً الصرف التسلسلي للصنف ${product.name_ar ?? product.id}`,
        );
      }

      const baseQty = await this.productionRepo.toBaseUnits(
        tx,
        product.id,
        mat.quantity,
        mat.uom_id ?? null,
      );
      const factor = mat.quantity > 0 ? baseQty / mat.quantity : 1;
      const mass = await this.productionRepo.calculateMassKg(tx, product.id, baseQty);
      const materialTargets = Array.from(
        new Set((mat.allocation_target_product_ids ?? []).filter(Boolean)),
      );
      const missingTarget = materialTargets.find((id) => !outputProductIds.has(id));
      if (missingTarget) {
        throw new BusinessRuleError(
          `المادة ${product.name_ar ?? product.name} مخصّصة لناتج غير موجود في التشغيلة — أعد اختيار الناتج أو اجعلها مشتركة`,
        );
      }
      const isFuel = product.item_class === "RAW_MATERIAL" && isFuelProduct(product);
      if (product.item_class === "RAW_MATERIAL" && !isFuel && mass !== null) {
        totalInputMass = roundN(totalInputMass + mass, 6);
      }

      // فحص الرصيد المتاح قبل الصرف
      const beforeQty = await this.stockRepo.lockInventoryQty(tx, {
        productId: product.id,
        warehouseId,
        ownerType: "COMPANY",
        ownerId: null,
      });
      if (beforeQty < baseQty && product.tracking === "BATCH") {
        throw new BusinessRuleError(
          `رصيد دفعات المادة ${product.name_ar ?? product.id} غير كافٍ في المستودع: المطلوب ${baseQty.toFixed(3)} والمتاح ${beforeQty.toFixed(3)}. السماح بالإنتاج بالسالب لا يلغي تتبع الدفعات.`,
        );
      }

      const materialId = await this.productionRepo.insertProductionMaterial(tx, {
        orderId,
        productId: product.id,
        enteredQuantity: mat.quantity,
        uomId: mat.uom_id ?? null,
        baseUomId: product.base_uom_id ?? product.unit_id,
        uomConversionFactor: factor,
        baseQuantity: baseQty,
        massKg: mass,
        unitCost: 0,
        totalCost: 0,
        inventoryAccountCode:
          product.inventory_account_code || inventoryAccountCodeForClass(product.item_class),
        allocationTargetProductIds: materialTargets,
      });

      // إدارة دفعات المواد
      if (product.tracking === "BATCH") {
        let remaining = baseQty;
        if (mat.batch_id) {
          const batch = await this.productionRepo.findBatchForProduct(tx, {
            batchId: mat.batch_id,
            productId: product.id,
            warehouseId,
          });
          if (!batch) throw new BusinessRuleError("الدفعة المحددة لا تخص المادة أو المستودع");
          if (
            batchSettings.preventExpired &&
            batch.expiryDate !== null &&
            new Date(batch.expiryDate) <= new Date()
          ) {
            throw new BusinessRuleError(`لا يمكن صرف دفعة منتهية الصلاحية: ${batch.batchNumber}`);
          }
          if (batch.quantity < remaining) {
            throw new BusinessRuleError(`رصيد الدفعة ${batch.batchNumber} غير كافٍ`);
          }
          await this.productionRepo.decrementBatch(tx, batch.id, remaining);
          await this.productionRepo.insertBatchAllocation(tx, {
            materialId,
            batchId: batch.id,
            baseQuantity: remaining,
          });
        } else {
          const strategy = product.batch_dispatch_strategy ?? batchSettings.strategy;
          if (strategy === "MANUAL") {
            throw new BusinessRuleError(`حدد دفعة المادة ${product.name_ar} للصرف اليدوي`);
          }
          const candidates = await this.productionRepo.listCandidateBatches(tx, {
            productId: product.id,
            warehouseId,
            strategy,
            preventExpired: batchSettings.preventExpired,
          });
          for (const b of candidates) {
            if (remaining <= 0) break;
            const take = Math.min(b.quantity, remaining);
            await this.productionRepo.decrementBatch(tx, b.id, take);
            await this.productionRepo.insertBatchAllocation(tx, {
              materialId,
              batchId: b.id,
              baseQuantity: take,
            });
            remaining = roundN(remaining - take, 3);
          }
          if (remaining > 0) {
            throw new BusinessRuleError(`رصيد الدفعات الصالحة غير كافٍ للمادة ${product.name_ar}`);
          }
        }
      }

      // خروج المادة من المخزون
      await this.stockEngine.postStockDelta(tx, {
        productId: product.id,
        warehouseId,
        ownerType: "COMPANY",
        ownerId: null,
        signedQty: -baseQty,
        unitCost: null,
        movementKind: "PRODUCTION",
        sourceType: "production_material",
        sourceId: materialId,
        note: `صرف خامات لأمر إنتاج ${orderNumber}${revSuffix}`,
        actorId: session.userId,
        movementTypeLegacy: "production_out",
      });

      // قراءة التكلفة الفعلية المسجلة في حركة المخزون
      const { rows: movRows } = await tx.query<{
        id: string;
        total_cost: string;
        unit_cost: string;
      }>(
        `SELECT id::text, total_cost::text, unit_cost::text
           FROM public.stock_movements
          WHERE source_type = 'production_material' AND source_id = $1::uuid
          ORDER BY created_at DESC, id DESC LIMIT 1`,
        [materialId],
      );
      const lineCost = movRows[0]?.total_cost ? Number(movRows[0].total_cost) : 0;
      const lineUnitCost = movRows[0]?.unit_cost ? Number(movRows[0].unit_cost) : 0;
      // H-04: رفض الصرف عند غياب تكلفة طبقة المخزون بدل قيد تكلفة بديلة لا تنقص الطبقة
      if (lineCost <= 0) {
        throw new BusinessRuleError(
          `لا يمكن صرف المادة ${product.name_ar ?? product.name} للإنتاج لأن تكلفتها المسجلة صفر — سجّل تكلفة افتراضية للصنف أو فاتورة شراء أو رصيدًا افتتاحيًا بتكلفة أولًا`,
        );
      }

      await this.productionRepo.updateMaterialCostAndMovement(
        tx,
        materialId,
        movRows[0]?.id ?? materialId,
        lineUnitCost,
        lineCost,
      );

      totalMaterialCost = roundN(totalMaterialCost + lineCost, 2);
      materialPools.push({
        id: materialId,
        amount: lineCost,
        targetProductIds: materialTargets.length ? materialTargets : null,
        productId: product.id,
        massKg: mass !== null && mass > 0 ? mass : 0,
        massBearingRaw:
          product.item_class === "RAW_MATERIAL" && !isFuel && mass !== null && mass > 0,
        rawClass: product.item_class === "RAW_MATERIAL" && !isFuel,
      });
      const invAccount =
        product.inventory_account_code || inventoryAccountCodeForClass(product.item_class);
      materialGroupTotals.set(
        invAccount,
        roundN((materialGroupTotals.get(invAccount) ?? 0) + lineCost, 2),
      );
    }

    // ── قيد صرف المواد: مدين WIP (1312) / دائن مخزون المواد (1311/1315) ──
    if (totalMaterialCost > 0) {
      const materialLines: Array<{
        account_code: string;
        debit?: number;
        credit?: number;
        memo: string;
      }> = [
        {
          account_code: "1312", // مخزون إنتاج تحت التشغيل (WIP)
          debit: totalMaterialCost,
          memo: `مواد مصروفة للتشغيلة ${orderNumber}${revSuffix}`,
        },
      ];
      for (const [code, amount] of materialGroupTotals.entries()) {
        materialLines.push({
          account_code: code, // e.g. 1311 for RAW_MATERIAL, 1315 for PACKAGING
          credit: amount,
          memo: `صرف مخزون للتشغيلة ${orderNumber}${revSuffix}`,
        });
      }
      const matJe = await this.accountingService.createJournalEntryInner(tx, session, {
        memo: `صرف مواد لتشغيلة إنتاج ${orderNumber}${revSuffix}`,
        entryDate: productionDate,
        sourceType: "production_material_issue",
        sourceId: orderId,
        isSystem: true,
        lines: materialLines,
      });
      newJournalEntryIds.push(matJe.entryId);
    }

    // ── 2. رسملة وتحميل المصروفات وتكاليف التحويل (Conversion Costs) ──
    let totalConversionCost = 0;
    const mergedExpenses = [...(input.expenses ?? [])];

    // معالجة التكاليف المباشرة إن وجدت
    for (const dc of input.directCosts ?? []) {
      const amount = roundN(Number(dc.amount), 2);
      if (amount <= 0 || !dc.category_id) continue;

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
            AND a.costing_scope = 'MANUFACTURING'
            AND a.code IN ('5251', '5252', '5253')
            AND a.account_type::text = 'EXPENSE'
            AND a.is_active = true
            AND a.is_postable = true
          LIMIT 1`,
        [dc.category_id],
      );
      if (!catRows[0]) {
        throw new BusinessRuleError(
          "بند التكلفة المختار غير مؤهل للإنتاج أو غير مرتبط بحساب مصروف نشط",
        );
      }

      const entryNumber = await this.expensesRepo.nextExpenseNumber(tx);
      // H-05: توحيد تاريخ قيد الدفع مع تاريخ التشغيلة وجلب العملة الأساسية من الإعدادات
      const entryDate = productionDate;
      const baseCurrency = await this.productionRepo.getBaseCurrency(tx);
      const { rows: entryRows } = await tx.query<{ id: string }>(
        `INSERT INTO public.expense_entries
           (reference, entry_type, status, source_kind, payee_type, expense_date, posting_date,
            cost_center_id, warehouse_id, description, note, total_amount, line_count, currency,
            created_by, posted_by, posted_at)
         VALUES ($1, 'DIRECT'::public.expense_entry_type, 'POSTED'::public.expense_status,
                 'MANUAL'::public.expense_source_kind, 'NONE'::public.expense_payee_type, $2::date, $3::date,
                 $4::uuid, $5::uuid, $6, $7, $8::numeric, 1, $10,
                 $9::uuid, $9::uuid, now())
         RETURNING id::text AS id`,
        [
          entryNumber,
          productionDate,
          entryDate,
          costCenterId,
          warehouseId,
          dc.description ?? `تكلفة تصنيع مباشرة لأمر ${orderNumber}${revSuffix}`,
          dc.note ?? null,
          String(amount),
          session.userId,
          baseCurrency,
        ],
      );
      const entryId = entryRows[0].id;

      const { rows: lineRows } = await tx.query<{ id: string }>(
        `INSERT INTO public.expense_lines
           (entry_id, line_no, category_id, description, quantity, unit_price, tax_rate, tax_amount, net_amount, gross_amount, cost_center_id)
         VALUES ($1::uuid, 1, $2::uuid, $3, 1, $4::numeric, 0, 0, $4::numeric, $4::numeric, $5::uuid)
         RETURNING id::text AS id`,
        [
          entryId,
          dc.category_id,
          dc.description ?? `تكلفة تصنيع مباشرة لأمر ${orderNumber}${revSuffix}`,
          String(amount),
          costCenterId ?? (dc as { cost_center_id?: string | null }).cost_center_id ?? null,
        ],
      );

      const vesselAccountCode = await this.expensesRepo.resolveVesselAccountCode(tx, {
        paymentMethodId: dc.payment_method_id ?? null,
        bankAccountId: dc.bank_account_id ?? null,
        cashboxId: dc.cashbox_id ?? null,
      });
      const dcPayJe = await this.accountingService.createJournalEntryInner(tx, session, {
        memo: `صرف تكلفة إنتاج مباشرة لأمر ${orderNumber}${revSuffix}`,
        entryDate: entryDate,
        sourceType: "production_direct_cost_payment",
        sourceId: entryId,
        isSystem: true,
        lines: [
          {
            // مدين حساب التكلفة نفسه (5251/5252/5253)، لا 2221: لا يوجد قيد استحقاق سابق
            // لهذا المصروف، فكان 2221 يبقى بمدين معلّق ويصبح حساب التكلفة دائناً بعد الرسملة.
            // الأثر الصافي بعد الرسملة: مدين 1312 (تحت التشغيل) / دائن الصندوق أو البنك.
            account_code: catRows[0].account_code,
            debit: amount,
            memo: `سداد تكلفة ${catRows[0].label} لأمر ${orderNumber}${revSuffix}`,
          },
          {
            account_code: vesselAccountCode,
            credit: amount,
            memo: `صرف من ${vesselAccountCode}`,
          },
        ],
      });
      newJournalEntryIds.push(dcPayJe.entryId);

      await tx.query(
        `UPDATE public.expense_entries
            SET paid_amount = $2::numeric,
                status = public.expense_settlement_status(status, $2::numeric, total_amount)
          WHERE id = $1::uuid`,
        [entryId, String(amount)],
      );

      mergedExpenses.push({
        expense_line_id: lineRows[0].id,
        amount,
        basis: dc.basis?.trim() || "تحميل مباشر على التشغيلة",
        note: dc.note ?? null,
      });
    }

    // رسملة كل بند مصروف وتحميله على أمر الإنتاج
    for (const e of mergedExpenses) {
      const line = await this.productionRepo.findExpenseLineForAllocation(tx, e.expense_line_id);
      if (!line) throw new BusinessRuleError("بند المصروف المحدد غير موجود أو غير مؤهل للإنتاج");
      if (!["POSTED", "PARTIALLY_PAID", "PAID", "CLOSED"].includes(line.status)) {
        throw new BusinessRuleError("لا يمكن تحميل مصروف غير مرحّل على الإنتاج");
      }
      if (line.expenseDate > productionDate) {
        throw new BusinessRuleError(
          `تاريخ المصروف ${line.expenseDate} بعد تاريخ التشغيلة ${productionDate}`,
        );
      }
      const lineCost = roundN(e.amount, 2);
      if (lineCost <= 0) throw new BusinessRuleError("قيمة تحميل المصروف يجب أن تكون موجبة");
      if (lineCost > roundN(line.availableAmount, 2) + 0.005) {
        throw new BusinessRuleError(
          `قيمة تحميل المصروف ${lineCost} تتجاوز المتاح ${line.availableAmount}`,
        );
      }

      const allocationId = await this.productionRepo.insertCostAllocation(tx, {
        orderId,
        expenseLineId: line.lineId,
        expenseEntryId: line.entryId,
        costCenterId: costCenterId ?? line.costCenterId,
        expenseAccountCode: line.accountCode,
        amount: lineCost,
        allocationBasis: (e.basis ?? "").trim() || "تحميل مباشر على التشغيلة",
        note: e.note ?? null,
        createdBy: session.userId,
      });

      const { entryId: allocJeId } = await this.accountingService.createJournalEntryInner(
        tx,
        session,
        {
          memo: `رسملة تكلفة إنتاج من المصروف ${line.entryReference ?? ""}${revSuffix}`,
          entryDate: productionDate,
          sourceType: "production_expense_allocation",
          sourceId: allocationId,
          isSystem: true,
          lines: [
            {
              account_code: "1312",
              debit: lineCost,
              memo: `تحميل على تشغيلة ${orderNumber}${revSuffix}`,
            },
            {
              account_code: line.accountCode,
              credit: lineCost,
              memo: "إعادة تصنيف مصروف إلى إنتاج",
            },
          ],
        },
      );
      await this.productionRepo.updateAllocationJournal(tx, allocationId, allocJeId);
      newJournalEntryIds.push(allocJeId);
      totalConversionCost = roundN(totalConversionCost + lineCost, 2);
    }

    // ── 3. الفاقد (Losses) ──
    let abnormalLossMass = 0;
    let defaultMassUomId: string | null | undefined;
    for (const l of input.losses ?? []) {
      let mass = roundN(Number(l.quantity), 6);
      let lossProduct = null;
      if (l.product_id) {
        lossProduct = await this.productionRepo.getProduct(tx, l.product_id);
      }
      if (l.mass_kg && l.mass_kg > 0) {
        mass = roundN(l.mass_kg, 6);
      } else if (lossProduct) {
        const lossBase = await this.productionRepo.toBaseUnits(
          tx,
          lossProduct.id,
          l.quantity,
          null,
        );
        const lossM = await this.productionRepo.calculateMassKg(tx, lossProduct.id, lossBase);
        if (lossM && lossM > 0) mass = lossM;
      }

      if (l.loss_type !== "NORMAL") {
        abnormalLossMass = roundN(abnormalLossMass + mass, 6);
      }

      let lossUomId = l.uom_id ?? lossProduct?.base_uom_id ?? lossProduct?.unit_id ?? null;
      if (!lossUomId) {
        if (defaultMassUomId === undefined) {
          defaultMassUomId = await this.productionRepo.findDefaultMassUomId(tx);
        }
        lossUomId = defaultMassUomId;
      }

      await this.productionRepo.insertProductionLoss(tx, {
        orderId,
        lossType: l.loss_type,
        quantity: l.quantity,
        uomId: lossUomId,
        massKg: mass,
        reason: l.reason,
      });
    }

    // ── 4. حساب تكلفة التشغيل الكلية وميزان الكتلة وتوزيع التكلفة على المخرجات ──
    const totalWip = roundN(totalMaterialCost + totalConversionCost, 2);
    if (totalWip <= 0) {
      throw new BusinessRuleError("لا يمكن إقفال تشغيلة بلا تكلفة مواد أو تحويل مسجلة");
    }

    // M-01: نسبة الفاقد غير الطبيعي (من كتلة المواد الخام) تُطبَّق على تكلفة المواد الخام
    // ذات الوزن فقط (الحبوب) — لا على التعبئة ولا الديزل ولا تكاليف التحويل.
    const massRawIds = new Set(materialPools.filter((p) => p.massBearingRaw).map((p) => p.id));
    let pools: CostPool[] = materialPools.map(({ id, amount, targetProductIds }) => ({
      id,
      amount,
      targetProductIds,
    }));
    let abnormalCost = 0;
    if (abnormalLossMass > 0 && totalInputMass > 0) {
      const ratio = Math.min(1, abnormalLossMass / totalInputMass);
      const before = pools;
      pools = pools.map((p) =>
        massRawIds.has(p.id) ? { ...p, amount: roundN(p.amount * (1 - ratio), 2) } : p,
      );
      abnormalCost = roundN(
        before.reduce((s, p, i) => s + (p.amount - pools[i].amount), 0),
        2,
      );
    }

    const recoveryCredit = roundN(
      preparedRecoveries.reduce((s, r) => s + r.allocated, 0),
      2,
    );
    if (recoveryCredit > 0) {
      // تُخصم من الحبوب (المواد الخام ذات الوزن) أولاً، وإلا من كل المواد الخام غير الوقود.
      const grainIds = massRawIds.size
        ? massRawIds
        : new Set(materialPools.filter((p) => p.rawClass).map((p) => p.id));
      // عدد الشوالات يتبع كيلوجرامات الحبوب لا سعرها.
      const massById = new Map(materialPools.map((p) => [p.id, p.massKg]));
      const creditBySource = new Map<string | null, number>();
      for (const r of preparedRecoveries) {
        const key = r.sourceProductId ?? null;
        creditBySource.set(key, roundN((creditBySource.get(key) ?? 0) + r.allocated, 2));
      }
      try {
        // المحدد مصدره أولاً: يُخصم من تلك الحبوب وحدها.
        for (const [sourceId, credit] of creditBySource) {
          if (sourceId === null) continue;
          const ids = new Set(
            materialPools
              .filter((p) => p.productId === sourceId && grainIds.has(p.id))
              .map((p) => p.id),
          );
          if (ids.size === 0) {
            throw new BusinessRuleError(
              "مصدر الأكياس المستردة يجب أن يكون من الحبوب (المواد الخام) المصروفة في هذه التشغيلة",
            );
          }
          pools = deductFromPools(pools, ids, credit, "قيمة الأكياس المستردة", massById);
        }
        const unsourced = creditBySource.get(null) ?? 0;
        if (unsourced > 0) {
          pools = deductFromPools(pools, grainIds, unsourced, "قيمة الأكياس المستردة", massById);
        }
      } catch (e) {
        if (e instanceof CostAllocationError) throw new BusinessRuleError(e.message);
        throw e;
      }
    }

    // تكاليف التحويل (مصروفات + تكاليف مباشرة) مجمّع مشترك على كل النواتج.
    if (totalConversionCost > 0) {
      pools.push({
        id: "conversion",
        amount: roundN(totalConversionCost, 2),
        targetProductIds: null,
      });
    }

    const preparedOutputs: PreparedLine[] = [];

    for (let i = 0; i < input.outputs.length; i++) {
      const out = input.outputs[i];
      const product = await this.productionRepo.getProduct(tx, out.product_id);
      if (!product) throw new NotFoundError("product", out.product_id);

      if (
        !product.item_class ||
        !["FINISHED_GOOD", "BY_PRODUCT"].includes(product.item_class) ||
        product.item_nature === "SERVICE" ||
        product.inventory_policy !== "TRACKED"
      ) {
        throw new BusinessRuleError(
          `الناتج ${product.name_ar ?? product.name} يجب أن يكون منتجاً تاماً أو ناتجاً جانبياً مخزنياً`,
        );
      }

      const baseQty = await this.productionRepo.toBaseUnits(
        tx,
        product.id,
        out.quantity,
        out.uom_id ?? null,
      );
      const factor = out.quantity > 0 ? baseQty / out.quantity : 1;
      const mass = await this.productionRepo.calculateMassKg(tx, product.id, baseQty);
      const explicitValuePerBase =
        out.allocation_value_per_base && out.allocation_value_per_base > 0
          ? out.allocation_value_per_base
          : null;

      let batchNum = out.batch_number?.trim() || null;
      if (product.tracking === "BATCH" && !batchNum) {
        batchNum = `${orderNumber}-${String(i + 1).padStart(2, "0")}`;
      }

      preparedOutputs.push({
        product,
        enteredQty: out.quantity,
        uomId: out.uom_id ?? null,
        baseQty,
        massKg: mass,
        factor,
        explicitValuePerBase,
        allocated: 0,
        role: "PRODUCT",
        batchNumber: batchNum,
        expiryDate: out.expiry_date ?? null,
        sourceProductId: null,
      });
    }

    // C-03: التوزيع بالوزن (كجم) داخل كل مجمّع — كيس 50 كجم يأخذ ضعف قطمة 25 كجم.
    // عند غياب الوزن لكل النواتج واختلاف وحداتها نرفض بدل تشويه التكلفة بالعدد.
    const allocOutputs = preparedOutputs.map((po) => ({
      productId: po.product.id,
      baseQty: po.baseQty,
      massKg: po.massKg,
      explicitValuePerBase: po.explicitValuePerBase,
    }));
    const overall = resolveOutputAllocationWeights(allocOutputs);
    const distinctBaseUoms = new Set(
      preparedOutputs.map((po) => po.product.base_uom_id ?? po.product.unit_id ?? po.product.id),
    );
    if (preparedOutputs.length > 1 && overall.mode === "QUANTITY" && distinctBaseUoms.size > 1) {
      throw new BusinessRuleError(
        "تختلف وحدات النواتج ولا يتوفر وزن بالكيلوجرام لكل ناتج — عرّف وزن العبوة (سعة الكيس) في بطاقة الصنف ليُحسب التوزيع بالوزن",
      );
    }
    try {
      const result = allocateProductionCosts(allocOutputs, pools);
      result.perOutput.forEach((amount, i) => {
        preparedOutputs[i].allocated = amount;
      });
    } catch (e) {
      if (e instanceof CostAllocationError) throw new BusinessRuleError(e.message);
      throw e;
    }
    const zeroCost = preparedOutputs.find((po) => !(po.allocated > 0));
    if (zeroCost && preparedOutputs.length > 1) {
      throw new BusinessRuleError(
        `الناتج ${zeroCost.product.name_ar ?? zeroCost.product.name} لم يتحمل أي تكلفة — خصّص له مادة أو اجعل إحدى المواد مشتركة`,
      );
    }

    // ── 5. توريد النواتج للمخزون (الأكياس المستردة استُلمت في الخطوة 0) ──
    for (const po of preparedOutputs) await receiveLine(po);

    // ── 6. القيد المحاسبي الختامي: إقفال الإنتاج تحت التشغيل (WIP) والاعتراف بالمنتج التام ──
    const finalLines: Array<{
      account_code: string;
      debit?: number;
      credit?: number;
      memo: string;
    }> = [];

    for (const [code, amount] of outputGroupTotals.entries()) {
      if (amount > 0) {
        finalLines.push({
          account_code: code,
          debit: amount,
          memo: `استلام ناتج تشغيلة ${orderNumber}${revSuffix}`,
        });
      } else if (amount < 0) {
        finalLines.push({
          account_code: code,
          credit: Math.abs(amount),
          memo: `تسوية مخزون سالب ناتج تشغيلة ${orderNumber}${revSuffix}`,
        });
      }
    }

    if (Math.abs(outputLayerVariance) >= 0.01) {
      finalLines.push({
        account_code: "5112",
        ...(outputLayerVariance > 0
          ? { debit: outputLayerVariance }
          : { credit: Math.abs(outputLayerVariance) }),
        memo: `فروق تسوية مخزون/تقريب استلام الإنتاج - ${orderNumber}${revSuffix}`,
      });
    }

    if (abnormalCost > 0) {
      finalLines.push({
        account_code: "5921",
        debit: abnormalCost,
        memo: `فاقد إنتاج غير طبيعي - ${orderNumber}${revSuffix}`,
      });
    }

    const variance = roundN(totalWip - actualOutputTotal - abnormalCost, 2);
    if (variance > 0) {
      finalLines.push({
        account_code: "5112",
        debit: variance,
        memo: `فرق تقريب تكلفة استلام الإنتاج - ${orderNumber}${revSuffix}`,
      });
    } else if (variance < 0) {
      finalLines.push({
        account_code: "5112",
        credit: Math.abs(variance),
        memo: `فرق تقريب تكلفة استلام الإنتاج - ${orderNumber}${revSuffix}`,
      });
    }

    finalLines.push({
      account_code: "1312",
      credit: totalWip,
      memo: `إقفال الإنتاج تحت التنفيذ - ${orderNumber}${revSuffix}`,
    });

    const compJe = await this.accountingService.createJournalEntryInner(tx, session, {
      memo: `إقفال تشغيلة إنتاج ${orderNumber}${revSuffix}`,
      entryDate: productionDate,
      sourceType: "production_completion",
      sourceId: orderId,
      isSystem: true,
      lines: finalLines,
    });
    completionJournalEntryId = compJe.entryId;
    newJournalEntryIds.push(compJe.entryId);

    await this.productionRepo.updateOrderPosted(tx, {
      orderId,
      materialCost: roundN(totalMaterialCost, 2),
      conversionCost: roundN(totalConversionCost, 2),
      totalCost: totalWip,
      outputCost: roundN(actualOutputTotal, 2),
      abnormalLossCost: abnormalCost,
      completedBy: session.userId,
    });

    return {
      totalWip,
      totalMaterialCost: roundN(totalMaterialCost, 2),
      totalConversionCost: roundN(totalConversionCost, 2),
      outputCost: roundN(actualOutputTotal, 2),
      newJournalEntryIds,
      completionJournalEntryId,
    };
  }

  async createAndPostProductionOrder(
    session: ServerSession,
    input: CreateProductionOrderDto,
  ): Promise<{ orderId: string; orderNumber: string; totalCost: number }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertProductionRole(session, tx);

      // منع التشغيلة التي تعيد إنتاج الصنف نفسه المستخدم كمدخل
      const materialProductIds = new Set(input.materials.map((m) => m.product_id));
      if (input.outputs.some((o) => materialProductIds.has(o.product_id))) {
        throw new BusinessRuleError(
          "الناتج لا يمكن أن يكون الصنف نفسه المستخدم كمادة في التشغيلة نفسها",
        );
      }

      const todayStr = businessTodayKey();
      const productionDate = input.productionDate ?? todayStr;
      if (typeof this.accountingService.assertPeriodOpen === "function") {
        await this.accountingService.assertPeriodOpen(tx, productionDate);
      }
      const orderNumber = await this.productionRepo.nextProductionOrderNumber(tx);

      const orderId = await this.productionRepo.insertProductionOrder(tx, {
        orderNumber,
        warehouseId: input.warehouseId,
        costCenterId: input.costCenterId ?? null,
        productionDate,
        notes: input.notes ?? null,
        createdBy: session.userId,
      });

      const posted = await this.postProductionOrderBody(tx, session, {
        orderId,
        orderNumber,
        warehouseId: input.warehouseId,
        costCenterId: input.costCenterId ?? null,
        productionDate,
        input,
      });

      return { orderId, orderNumber, totalCost: posted.totalWip };
    });
  }

  async updateProductionOrder(
    session: ServerSession,
    orderId: string,
    input: UpdateProductionOrderDto,
  ): Promise<{
    orderId: string;
    orderNumber: string;
    revisionNumber: number;
    totalCost: number;
    materialCost: number;
    conversionCost: number;
    outputCost: number;
    reversedJournalEntryId: string | null;
    newJournalEntryId: string | null;
    reversedJournalEntryIds: string[];
    newJournalEntryIds: string[];
  }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertProductionEditRole(session, tx);

      const editReason = (input.editReason ?? "").trim();
      if (editReason.length < 3) {
        throw new ValidationError("يجب كتابة سبب واضح للتعديل (٣ أحرف على الأقل)");
      }
      if (!input.materials || input.materials.length === 0) {
        throw new ValidationError("يجب اختيار مادة خام واحدة على الأقل");
      }
      if (!input.outputs || input.outputs.length === 0) {
        throw new ValidationError("يجب تحديد مخرج إنتاجي واحد على الأقل");
      }

      const materialProductIds = new Set(input.materials.map((m) => m.product_id));
      if (input.outputs.some((o) => materialProductIds.has(o.product_id))) {
        throw new BusinessRuleError(
          "الناتج لا يمكن أن يكون الصنف نفسه المستخدم كمادة في التشغيلة نفسها",
        );
      }

      const header = await this.productionRepo.lockProductionOrderForEdit(tx, orderId);
      if (!header) throw new NotFoundError("production order", orderId);

      const currentRevision = Number(header.revision_count ?? 1);
      if (input.expectedRevision != null && input.expectedRevision !== currentRevision) {
        throw new BusinessRuleError(
          `تم تعديل أمر الإنتاج مسبقاً من مستخدم آخر (النسخة الحالية ${currentRevision}). أعد فتح الأمر قبل الحفظ.`,
        );
      }

      const blockers = await this.productionRepo.checkProductionOrderBlockers(tx, orderId, header);
      if (blockers.length > 0) {
        throw new BusinessRuleError(blockers[0]);
      }

      const targetProductionDate = input.productionDate ?? header.production_date;
      await this.accountingService.assertPeriodOpen(tx, header.production_date);
      await this.accountingService.assertPeriodOpen(tx, targetProductionDate);

      // لقطة الحالة الأصلية قبل العكس والتعديل
      const [oldMaterials, oldOutputs, oldAllocations, oldLosses, oldJournals] = await Promise.all([
        this.productionRepo.getOrderMaterialsSnapshot(tx, orderId),
        this.productionRepo.getOrderOutputsSnapshot(tx, orderId),
        this.productionRepo.getOrderAllocationsSnapshot(tx, orderId),
        this.productionRepo.getOrderLossesSnapshot(tx, orderId),
        this.productionRepo.getOrderJournalsSnapshot(tx, orderId),
      ]);

      const beforeSnapshot = {
        order: header,
        materials: oldMaterials,
        outputs: oldOutputs,
        allocations: oldAllocations,
        losses: oldLosses,
        journals: oldJournals,
      };

      const nextRevision = currentRevision + 1;
      const reversedJournalEntryIds: string[] = [];
      let reversedJournalEntryId: string | null = null;
      let postedResult!: Awaited<ReturnType<ProductionService["postProductionOrderBody"]>>;

      await tx.query("SELECT set_config('app.production_edit', 'on', true)");
      try {
        // ١. عكس كافة القيود المحاسبية النشطة (المواد، المصروفات، الإقفال، والتكاليف المباشرة)
        const orderEntries = await this.productionRepo.findAllOrderJournalEntriesToReverse(
          tx,
          orderId,
        );
        const inlineDirectCostEntries = await this.productionRepo.findInlineDirectCostEntries(
          tx,
          orderId,
        );

        for (const je of orderEntries) {
          const rev = await this.accountingService.reverseJournalEntryInner(tx, session, {
            entryId: je.id,
            reason: `تعديل تشغيلة إنتاج ${header.order_number} (مراجعة ${nextRevision}): ${editReason}`,
            reversalDate: je.entry_date,
          });
          reversedJournalEntryIds.push(rev.reversalId);
          if (je.source_type === "production_completion" || !reversedJournalEntryId) {
            reversedJournalEntryId = rev.reversalId;
          }
        }

        for (const dcJe of inlineDirectCostEntries) {
          const rev = await this.accountingService.reverseJournalEntryInner(tx, session, {
            entryId: dcJe.je_id,
            reason: `تعديل تشغيلة إنتاج ${header.order_number} (مراجعة ${nextRevision}): ${editReason}`,
            reversalDate: dcJe.je_date,
          });
          reversedJournalEntryIds.push(rev.reversalId);
        }

        // ٢. عكس حركات المخزون القديمة: إعادة المواد المصروفة أولاً ثم سحب النواتج بتكلفتها الدقيقة.
        // الترتيب مهم: الشوال المسترد قد يكون صُرف مادة تعبئة في التشغيلة نفسها، فسحبه قبل
        // إعادته يُنزل رصيده مؤقتاً تحت الصفر ويُرفض التعديل دون سبب حقيقي.
        for (const mat of oldMaterials) {
          const baseQty = Number(mat.base_quantity);
          if (baseQty <= 0) continue;
          await this.stockEngine.postStockDelta(tx, {
            productId: mat.product_id,
            warehouseId: header.warehouse_id,
            ownerType: "COMPANY",
            ownerId: null,
            signedQty: baseQty,
            unitCost: Number(mat.unit_cost || 0),
            movementKind: "ADJUSTMENT",
            sourceType: "production_order_edit_reversal",
            sourceId: orderId,
            note: `إعادة خامة لتعديل تشغيلة ${header.order_number} (مراجعة ${nextRevision})`,
            actorId: session.userId,
            movementTypeLegacy: "production_in",
          });
        }

        for (const out of oldOutputs) {
          const baseQty = Number(out.base_quantity);
          if (baseQty <= 0) continue;
          const origStockCost = Number(out.actual_stock_cost || out.allocated_cost || 0);
          const origUnitCost =
            baseQty > 0 && origStockCost > 0
              ? roundN(origStockCost / baseQty, 6)
              : Number(out.unit_cost || 0);
          await this.stockEngine.postStockDelta(tx, {
            productId: out.product_id,
            warehouseId: header.warehouse_id,
            ownerType: "COMPANY",
            ownerId: null,
            signedQty: -baseQty,
            unitCost: origUnitCost,
            exactValue: origStockCost > 0 ? origStockCost : undefined,
            movementKind: "ADJUSTMENT",
            sourceType: "production_order_edit_reversal",
            sourceId: orderId,
            note: `عكس ناتج لتعديل تشغيلة ${header.order_number} (مراجعة ${nextRevision})`,
            actorId: session.userId,
            movementTypeLegacy: "production_out",
          });
        }

        // ٣. وسم حركات المخزون القديمة كـ superseded واستعادة الدفعات وحذف السطور والتخصيصات القديمة
        const oldMovementIds = [
          ...oldMaterials.map((m) => m.stock_movement_id),
          ...oldOutputs.map((o) => o.stock_movement_id),
        ].filter((id): id is string => Boolean(id));
        await this.productionRepo.markProductionMovementsSuperseded(tx, orderId, oldMovementIds);

        await this.productionRepo.restoreBatchesAndDeleteOrderDetails(tx, orderId);

        // ٤. عكس مستندات المصروف المباشر الداخلية (بعد حذف التخصيصات لتفادي حارس guard_allocated_expense_reversal)
        await this.productionRepo.markDirectCostExpensesReversed(
          tx,
          inlineDirectCostEntries.map((d) => d.expense_entry_id),
        );

        // ٥. تحديث رأس تشغيلة الإنتاج مع الحفاظ على order_number دون تغيير
        await this.productionRepo.updateOrderHeaderForEdit(tx, {
          orderId,
          warehouseId: input.warehouseId,
          costCenterId: input.costCenterId ?? null,
          productionDate: targetProductionDate,
          notes: input.notes ?? null,
          revisionCount: nextRevision,
          editedBy: session.userId,
          editReason,
        });

        // ٦. إعادة الترحيل الكاملة بالبيانات الجديدة (المواد، الدفعات، المصروفات، الفاقد، النواتج، القيد الختامي)
        postedResult = await this.postProductionOrderBody(tx, session, {
          orderId,
          orderNumber: header.order_number,
          warehouseId: input.warehouseId,
          costCenterId: input.costCenterId ?? null,
          productionDate: targetProductionDate,
          input,
          revisionNumber: nextRevision,
        });
      } finally {
        await tx.query("SELECT set_config('app.production_edit', 'off', true)");
      }

      // ٧. حفظ لقطة المراجعة والتدقيق
      const [newHeader, newMaterials, newOutputs, newAllocations, newLosses, newJournals] =
        await Promise.all([
          this.productionRepo.lockProductionOrderForEdit(tx, orderId),
          this.productionRepo.getOrderMaterialsSnapshot(tx, orderId),
          this.productionRepo.getOrderOutputsSnapshot(tx, orderId),
          this.productionRepo.getOrderAllocationsSnapshot(tx, orderId),
          this.productionRepo.getOrderLossesSnapshot(tx, orderId),
          this.productionRepo.getOrderJournalsSnapshot(tx, orderId),
        ]);

      const afterSnapshot = {
        order: newHeader,
        materials: newMaterials,
        outputs: newOutputs,
        allocations: newAllocations,
        losses: newLosses,
        journals: newJournals,
      };

      const newJournalEntryId =
        postedResult.completionJournalEntryId ?? postedResult.newJournalEntryIds[0] ?? null;

      await this.productionRepo.insertOrderRevision(tx, {
        documentId: orderId,
        documentNumber: header.order_number,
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
         VALUES ($1::uuid, 'production.order.edited', 'production_order', $2::uuid, $3::jsonb)`,
        [
          session.userId,
          orderId,
          JSON.stringify({
            orderNumber: header.order_number,
            revisionNumber: nextRevision,
            editReason,
            previousTotalCost: Number(header.total_cost),
            newTotalCost: postedResult.totalWip,
            reversedJournalEntryId,
            newJournalEntryId,
            reversedJournalEntryIds,
            newJournalEntryIds: postedResult.newJournalEntryIds,
          }),
        ],
      );

      return {
        orderId,
        orderNumber: header.order_number,
        revisionNumber: nextRevision,
        totalCost: postedResult.totalWip,
        materialCost: postedResult.totalMaterialCost,
        conversionCost: postedResult.totalConversionCost,
        outputCost: postedResult.outputCost,
        reversedJournalEntryId,
        newJournalEntryId,
        reversedJournalEntryIds,
        newJournalEntryIds: postedResult.newJournalEntryIds,
      };
    });
  }

  async reverseProductionOrder(
    session: ServerSession,
    input: ReverseProductionOrderDto,
  ): Promise<{ ok: boolean }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertProductionEditRole(session, tx);

      const reason = (input.reason ?? "").trim();
      if (reason.length < 3) {
        throw new BusinessRuleError("سبب العكس مطلوب (٣ أحرف على الأقل) لتوثيق إلغاء أمر الإنتاج");
      }

      const header = await this.productionRepo.lockProductionOrderForEdit(tx, input.orderId);
      if (!header) throw new NotFoundError("production order", input.orderId);
      if (header.status !== "POSTED") {
        throw new BusinessRuleError(
          `لا يمكن عكس أمر إنتاج حالته الحالية: ${header.status} — العكس مسموح من الحالة POSTED فقط`,
        );
      }

      const blockers = await this.productionRepo.checkProductionOrderBlockers(
        tx,
        input.orderId,
        header,
      );
      if (blockers.length > 0) {
        throw new BusinessRuleError(blockers[0]);
      }

      await this.accountingService.assertPeriodOpen(tx, header.production_date);

      await tx.query("SELECT set_config('app.production_edit', 'on', true)");
      try {
        // 1. عكس حركات المخزون بالتكلفة الأصلية (لا بالمتوسط الحالي) حتى يطابق رصيد المخزون
        // عكس القيود. المواد تعود أولاً ثم تُسحب النواتج (الشوال المسترد قد صُرف في التشغيلة نفسها).
        const materials = await this.productionRepo.getOrderMaterialsSnapshot(tx, input.orderId);
        for (const mat of materials) {
          const baseQty = Number(mat.base_quantity);
          if (!(baseQty > 0)) continue;
          await this.stockEngine.postStockDelta(tx, {
            productId: mat.product_id,
            warehouseId: header.warehouse_id,
            ownerType: "COMPANY",
            ownerId: null,
            signedQty: baseQty,
            unitCost: Number(mat.unit_cost || 0),
            movementKind: "ADJUSTMENT",
            sourceType: "production_reversal",
            sourceId: input.orderId,
            note: `عكس أمر إنتاج ${header.order_number} — إعادة خامات`,
            actorId: session.userId,
            movementTypeLegacy: "adjustment",
          });
        }

        const outputs = await this.productionRepo.getOrderOutputsSnapshot(tx, input.orderId);
        for (const out of outputs) {
          const baseQty = Number(out.base_quantity);
          if (!(baseQty > 0)) continue;
          const origStockCost = Number(out.actual_stock_cost || out.allocated_cost || 0);
          await this.stockEngine.postStockDelta(tx, {
            productId: out.product_id,
            warehouseId: header.warehouse_id,
            ownerType: "COMPANY",
            ownerId: null,
            signedQty: -baseQty,
            unitCost:
              origStockCost > 0 ? roundN(origStockCost / baseQty, 6) : Number(out.unit_cost || 0),
            exactValue: origStockCost > 0 ? origStockCost : undefined,
            movementKind: "ADJUSTMENT",
            sourceType: "production_reversal_output",
            sourceId: input.orderId,
            note:
              out.output_role === "RECOVERY"
                ? `عكس أمر إنتاج ${header.order_number} — سحب أكياس مستردة`
                : `عكس أمر إنتاج ${header.order_number} — سحب إنتاج تام`,
            actorId: session.userId,
            movementTypeLegacy: "adjustment",
          });
        }

        // 2. استرجاع دفعات المواد المستهلكة وخصم دفعات النواتج مع الإبقاء على السجل للتدقيق
        await this.productionRepo.restoreBatchesForReversal(tx, input.orderId);

        // 3. عكس كافة القيود المرتبطة بالتشغيلة وقيود التكاليف المباشرة بتاريخها الأصلي
        const journalEntries = await this.productionRepo.findAllOrderJournalEntriesToReverse(
          tx,
          input.orderId,
        );
        const inlineDirectCostEntries = await this.productionRepo.findInlineDirectCostEntries(
          tx,
          input.orderId,
        );
        for (const je of journalEntries) {
          await this.accountingService.reverseJournalEntryInner(tx, session, {
            entryId: je.id,
            reason: `عكس أمر إنتاج ${header.order_number}: ${reason}`,
            reversalDate: je.entry_date,
          });
        }
        for (const dcJe of inlineDirectCostEntries) {
          await this.accountingService.reverseJournalEntryInner(tx, session, {
            entryId: dcJe.je_id,
            reason: `عكس تكلفة مباشرة لأمر إنتاج ${header.order_number}: ${reason}`,
            reversalDate: dcJe.je_date,
          });
        }

        // 4. تحديث الحالة إلى REVERSED أولاً ثم عكس مستندات المصروف المباشر لتفادي حارس guard_allocated_expense_reversal
        await this.productionRepo.reverseOrderAudit(tx, input.orderId, reason, session.userId);
        await this.productionRepo.markDirectCostExpensesReversed(
          tx,
          inlineDirectCostEntries.map((d) => d.expense_entry_id),
        );
      } finally {
        await tx.query("SELECT set_config('app.production_edit', 'off', true)");
      }

      return { ok: true };
    });
  }
}

/** B2: التصنيع الذكي — يستبدل RPC المحذوف smart_manufacture. */
@Injectable()
export class SmartManufactureService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly productionRepo: ProductionRepository,
    private readonly stockRepo: StockRepository,
    private readonly stockEngine: StockEngine,
    private readonly identityRepo: IdentityRepository,
    private readonly accountingService: AccountingService,
  ) {}

  private async assertProductionRole(session: ServerSession, tx: any): Promise<void> {
    for (const r of ["owner", "manager", "warehouse", "production"]) {
      if (await this.identityRepo.hasRole(tx, session.userId, r)) return;
    }
    throw new AuthorizationError("غير مصرح لك بتنفيذ التصنيع الذكي");
  }

  async smartManufacture(
    session: ServerSession,
    input: SmartManufactureDto,
  ): Promise<{ ok: boolean; ref: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertProductionRole(session, tx);
      if (typeof this.accountingService.assertPeriodOpen === "function") {
        await this.accountingService.assertPeriodOpen(tx, businessTodayKey());
      }

      if (input.grainQty <= 0) {
        throw new BusinessRuleError("كمية القمح يجب أن تكون أكبر من صفر");
      }
      const outputs = input.outputs.filter((o) => Number(o.qty) > 0);
      if (outputs.length === 0) {
        throw new BusinessRuleError("أضف ناتجاً واحداً على الأقل (صنف + كمية)");
      }

      // تحويل كل الكميات إلى وحدات الأساس
      const grainQtyBase = await this.productionRepo.toBaseUnits(
        tx,
        input.grainItemId,
        input.grainQty,
        input.grainUomId ?? null,
      );

      const outputsBase: Array<{
        itemId: string;
        qtyBase: number;
        cost: number;
        inventoryAccountCode: string;
      }> = [];

      for (const o of outputs) {
        const prod = await this.productionRepo.getProduct(tx, o.item_id);
        if (!prod || prod.is_custody_item) {
          throw new BusinessRuleError(
            "نواتج التصنيع الذكي يجب أن تكون أصنافاً مملوكة للمنشأة، لا أمانات العملاء",
          );
        }
        const qtyBase = await this.productionRepo.toBaseUnits(
          tx,
          o.item_id,
          Number(o.qty),
          o.uom_id ?? null,
        );
        outputsBase.push({
          itemId: o.item_id,
          qtyBase,
          cost: 0,
          inventoryAccountCode:
            prod?.inventory_account_code || inventoryAccountCodeForClass(prod?.item_class),
        });
      }

      const grainProduct = await this.productionRepo.getProduct(tx, input.grainItemId);
      if (!grainProduct || grainProduct.is_custody_item) {
        throw new BusinessRuleError("التصنيع الذكي يتطلب حبوباً مملوكة للمنشأة، لا أمانات العملاء");
      }

      const manufactureId = randomUUID();
      // 1. صرف القمح (production_out)
      const issued = await this.stockEngine.postStockDelta(tx, {
        productId: input.grainItemId,
        warehouseId: input.warehouseId,
        ownerType: "COMPANY",
        ownerId: null,
        signedQty: -grainQtyBase,
        unitCost: null,
        movementKind: "PRODUCTION",
        sourceType: "smart_manufacture",
        sourceId: manufactureId,
        note: `تصنيع ذكي — صرف حبوب — ${input.notes ?? ""}`,
        actorId: session.userId,
        movementTypeLegacy: "production_out",
      });

      // Use the actual inventory value released, not a separately rounded preview average.
      const totalGrainCost = roundN(issued.totalCost, 2);

      // 2. توزيع التكلفة نسبياً وتوريد النواتج (production_in)
      const totalOutQty = outputsBase.reduce((s, o) => s + o.qtyBase, 0);
      if (totalOutQty <= 0) {
        throw new BusinessRuleError("مجموع النواتج بوحدة الأساس يجب أن يكون أكبر من صفر");
      }

      const outputLinesForJournal: Array<{
        account_code: string;
        debit?: number;
        credit?: number;
        memo: string;
      }> = [];

      let remainingCost = totalGrainCost;
      let outputInventoryDelta = 0;
      for (const [index, o] of outputsBase.entries()) {
        const share = o.qtyBase / totalOutQty;
        const lineCost =
          index === outputsBase.length - 1
            ? remainingCost
            : Math.min(remainingCost, roundN(totalGrainCost * share, 2));
        remainingCost = roundN(remainingCost - lineCost, 2);
        o.cost = o.qtyBase > 0 ? roundN(lineCost / o.qtyBase, 9) : 0;

        const received = await this.stockEngine.postStockDelta(tx, {
          productId: o.itemId,
          warehouseId: input.warehouseId,
          ownerType: "COMPANY",
          ownerId: null,
          signedQty: o.qtyBase,
          unitCost: o.cost,
          exactValue: lineCost,
          movementKind: "PRODUCTION",
          sourceType: "smart_manufacture",
          sourceId: manufactureId,
          note: `تصنيع ذكي — ناتج تام — ${input.notes ?? ""}`,
          actorId: session.userId,
          movementTypeLegacy: "production_in",
        });

        const delta = roundN(received.layerDelta, 2);
        outputInventoryDelta = roundN(outputInventoryDelta + delta, 2);
        if (delta !== 0)
          outputLinesForJournal.push({
            account_code: o.inventoryAccountCode,
            ...(delta > 0 ? { debit: delta } : { credit: -delta }),
            memo: "إنتاج تام من التصنيع الذكي",
          });
      }

      // 3. قيد محاسبي دقيق: Dr منتج تام (1313) ونواتج جانبية (1314) / Cr مخزون خامات القمح (1311)
      if (totalGrainCost > 0) {
        outputLinesForJournal.push({
          account_code:
            grainProduct.inventory_account_code ||
            inventoryAccountCodeForClass(grainProduct.item_class),
          credit: totalGrainCost,
          memo: "صرف خامات للتصنيع الذكي",
        });

        const variance = roundN(totalGrainCost - outputInventoryDelta, 2);
        if (variance !== 0)
          outputLinesForJournal.push({
            account_code: "5112",
            ...(variance > 0 ? { debit: variance } : { credit: -variance }),
            memo: "فرق تسوية تكلفة مخزون النواتج السالب",
          });
        await this.accountingService.createJournalEntryInner(tx, session, {
          memo: `تصنيع ذكي — ${input.notes ?? "بدون ملاحظات"}`,
          sourceType: "smart_manufacture",
          sourceId: manufactureId,
          isSystem: true,
          lines: outputLinesForJournal,
        });
      }

      return { ok: true, ref: `SM-${Date.now()}` };
    });
  }
}
