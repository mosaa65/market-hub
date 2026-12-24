import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { BusinessRuleError } from "../../../core/errors/domain-error";
import { StockRepository, roundN, type StockKeys } from "../infrastructure/stock.repository";

export interface StockDeltaArgs extends StockKeys {
  signedQty: number;
  unitCost: number | null;
  movementKind:
    "RECEIPT" | "ISSUE" | "ADJUSTMENT" | "OPENING" | "TRANSFER_IN" | "TRANSFER_OUT" | "PRODUCTION";
  sourceType: string | null;
  sourceId: string | null;
  note: string | null;
  actorId: string | null;
  movementTypeLegacy: string | null;
  /** الطبقة التقييمية المعروضة عند العكس — يُطلب مطابقتها كما هي بدون متوسط جديد. */
  exactUnitCost?: number | null;
  /**
   * الوحدة التي أُدخلت بها الحركة في المستند (كرتون، علبة…). وصفية فقط: الكمية والتكلفة
   * في الحركة تبقى بوحدة الأساس دائمًا.
   */
  uom?: MovementUomSnapshot | null;
}

export interface MovementUomSnapshot {
  uomId: string | null;
  /** الكمية كما أُدخلت بوحدة المستند (موجبة). */
  enteredQuantity: number;
  /** معامل التحويل لوحدة الأساس وقت الحركة. */
  factor: number;
}

function legacyMovementType(kind: StockDeltaArgs["movementKind"]): string {
  switch (kind) {
    case "RECEIPT":
      return "purchase";
    case "ISSUE":
      return "sale";
    case "TRANSFER_IN":
      return "transfer_in";
    case "TRANSFER_OUT":
      return "transfer_out";
    default:
      return "adjustment";
  }
}

/**
 * B3: خريطة نوع الحركة القديم من نوع المستند المصدر — المرجع الوحيد للتصنيف.
 * كانت المرتجعات/الإنتاج تُمرر يدويًا 'adjustment' فتظهر في تقارير الحركات كتسويات.
 */
function legacyMovementTypeFromSource(sourceType: string | null): string | null {
  switch (sourceType) {
    case "purchase_invoice":
      return "purchase";
    case "purchase_return":
      return "purchase_return";
    case "sales_invoice":
      return "sale";
    case "milling_fuel":
      return "adjustment";
    case "milling_fuel_reversal":
      return "adjustment";
    case "sales_return":
      return "sale_return";
    case "production_order":
      return null; // يتحدد بمحرك الإنتاج (in/out) صراحة
    case "opening_balance":
      return "opening";
    default:
      return null; // لا حسم من المصدر — يسقط إلى legacyMovementType(kind)
  }
}

@Injectable()
export class StockEngine {
  constructor(private readonly stockRepo: StockRepository) {}

  async itemStockEffect(
    tx: PoolClient,
    productId: string,
    direction: "in" | "out",
  ): Promise<"STOCK_RECEIPT" | "STOCK_ISSUE" | "NONE"> {
    const { nature, policy } = await this.stockRepo.itemNatureAndPolicy(tx, productId);
    if (nature === "SERVICE" || policy !== "TRACKED") return "NONE";
    return direction === "in" ? "STOCK_RECEIPT" : "STOCK_ISSUE";
  }

  /**
   * حساب وتطبيق التكلفة الفعلية للحركة (Moving Average Cost Layer)
   */
  async applyCostMovement(
    tx: PoolClient,
    a: Omit<StockDeltaArgs, "movementTypeLegacy">,
  ): Promise<{ unitCost: number; totalCost: number; layerDelta: number }> {
    if (a.signedQty === 0) return { unitCost: 0, totalCost: 0, layerDelta: 0 };
    if (a.signedQty !== roundN(a.signedQty, 3)) {
      throw new BusinessRuleError(
        "Stock movement quantity exceeds the supported precision of three decimal places",
      );
    }
    if (!a.productId || !a.warehouseId) {
      throw new BusinessRuleError("Item and location are required to value a movement");
    }

    const method =
      a.ownerType === "COMPANY"
        ? ((await this.stockRepo.companyCostingMethod(tx)) ?? "MOVING_AVERAGE")
        : "MOVING_AVERAGE";

    if (a.ownerType === "COMPANY" && method !== "MOVING_AVERAGE") {
      throw new BusinessRuleError(
        `Company stock posting is blocked because the saved costing method (${method}) is not supported. Switch to MOVING_AVERAGE in Stock Settings before posting stock documents.`,
      );
    }

    const before = await this.stockRepo.lockCostLayer(tx, a);
    const qty0 = before.qty;
    const val0 = before.value;
    const qty1 = roundN(qty0 + a.signedQty, 3);

    let incomingCost: number | null = null;
    let outCost: number | null = null;
    let txCost: number;
    let val1: number;

    if (a.signedQty > 0) {
      if (a.unitCost !== null) incomingCost = a.unitCost;
      else if (qty0 > 0) incomingCost = roundN(val0 / qty0, 9);
      else incomingCost = await this.stockRepo.productCostPrice(tx, a.productId, a.warehouseId);
      const eff = incomingCost ?? 0;
      val1 = roundN(val0 + roundN(a.signedQty * eff, 9), 9);
      txCost = incomingCost ?? 0;
    } else {
      const isExactReversalSource =
        a.sourceType === "purchase_invoice_edit_reversal" ||
        a.sourceType === "production_order_edit_reversal" ||
        a.sourceType === "milling_fuel_reversal" ||
        a.sourceType === "milling_packaging_reversal" ||
        a.sourceType === "production_reversal_output";
      const requestedReversalCost =
        isExactReversalSource &&
        a.unitCost !== null &&
        (qty1 <= 0 || val0 + 0.02 >= roundN(Math.abs(a.signedQty) * a.unitCost, 2))
          ? a.unitCost
          : null;
      if (requestedReversalCost !== null) outCost = requestedReversalCost;
      else if (qty0 > 0) outCost = roundN(val0 / qty0, 9);
      else outCost = (await this.stockRepo.productCostPrice(tx, a.productId, a.warehouseId)) ?? 0;
      if (a.sourceType === "sales_invoice" && qty1 < 0 && qty0 <= 0 && (outCost ?? 0) <= 0) {
        throw new BusinessRuleError(
          "لا يمكن البيع بالسالب لصنف بلا تكلفة مسجّلة — سجّل فاتورة شراء أو رصيدًا افتتاحيًا بتكلفة قبل البيع لتفادي احتساب تكلفة مبيعات صفرية",
        );
      }
      val1 = roundN(val0 - roundN(Math.abs(a.signedQty) * (outCost ?? 0), 9), 9);
      if (requestedReversalCost !== null && qty1 > 0 && val1 < 0 && val1 >= -0.02) {
        val1 = 0;
      }
      txCost = outCost ?? 0;
    }

    // تصفير القيمة الإجمالية فوراً عند وصول الكمية للصفر لمنع بقاء أي كسور وهمية
    if (qty1 === 0) {
      val1 = 0;
    } else if (qty0 < 0 && qty1 > 0) {
      val1 = roundN(qty1 * (incomingCost ?? 0), 9);
    }

    await this.stockRepo.upsertCostLayer(tx, a, {
      qty1,
      val1,
      method,
      lastUnitCost: a.unitCost ?? incomingCost ?? outCost ?? 0,
    });

    if (a.ownerType === "COMPANY") {
      const { rows: avgRows } = await tx.query<{ avg_cost: string | null }>(
        `SELECT CASE WHEN sum(l.quantity) > 0
                     THEN round(sum(l.total_value) / sum(l.quantity), 9)::text
                     ELSE NULL END AS avg_cost
           FROM public.item_cost_layers l
          WHERE l.product_id = $1::uuid AND l.owner_type = 'COMPANY'`,
        [a.productId],
      );
      const companyAvgCost =
        avgRows[0]?.avg_cost !== null && avgRows[0]?.avg_cost !== undefined
          ? Number(avgRows[0].avg_cost)
          : roundN(a.unitCost ?? incomingCost ?? outCost ?? 0, 9);

      if (companyAvgCost > 0) {
        await tx.query(
          `UPDATE public.products
              SET cost_price = $1,
                  updated_at = now()
            WHERE id = $2::uuid`,
          [companyAvgCost, a.productId],
        );
      }
    }

    await this.stockRepo.insertCostTransaction(tx, {
      productId: a.productId,
      warehouseId: a.warehouseId,
      ownerType: a.ownerType,
      ownerId: a.ownerId,
      direction: a.signedQty > 0 ? "IN" : "OUT",
      absQty: Math.abs(a.signedQty),
      txCost,
      value: roundN(Math.abs(a.signedQty) * txCost, 9),
      method,
      qty0,
      val0,
      qty1,
      val1,
      sourceType: a.sourceType,
      sourceId: a.sourceId,
      note: a.note,
    });

    await this.stockRepo.insertCostAudit(tx, {
      actorId: a.actorId,
      productId: a.productId,
      warehouseId: a.warehouseId,
      method,
      direction: a.signedQty > 0 ? "IN" : "OUT",
      absQty: Math.abs(a.signedQty),
      incomingCost: a.signedQty > 0 ? a.unitCost : null,
      valuationCost: a.signedQty > 0 ? incomingCost : outCost,
      qty1,
      val1,
      sourceType: a.sourceType,
      sourceId: a.sourceId,
    });

    return {
      unitCost: txCost,
      totalCost: roundN(Math.abs(a.signedQty) * txCost, 2),
      layerDelta: roundN(val1 - val0, 2),
    };
  }

  /**
   * حركة مخزون موقعة ذرية (مكافئ post_stock_delta)
   */
  async postStockDelta(
    tx: PoolClient,
    a: StockDeltaArgs,
  ): Promise<{ unitCost: number; totalCost: number; layerDelta: number; exactValue: number }> {
    if (a.signedQty === 0) return { unitCost: 0, totalCost: 0, layerDelta: 0, exactValue: 0 };
    /** يعيد قيمة الحركة الفعلية (total_cost) كما حسبها محرك المتوسط المتحرك. */
    if (a.signedQty !== roundN(a.signedQty, 3)) {
      throw new BusinessRuleError(
        "Stock movement quantity exceeds the supported precision of three decimal places",
      );
    }
    if (!a.productId || !a.warehouseId) {
      throw new BusinessRuleError("Item and warehouse are required for a stock movement");
    }

    const allowNegativeSales = await this.stockRepo.companyAllowsNegativeSales(tx);
    const allowNegativeMillingFuel =
      (a.sourceType === "milling_fuel" || a.sourceType === "milling_fuel_reversal") &&
      a.ownerType === "COMPANY" &&
      (await this.stockRepo.companyAllowsNegativeMillingFuel(tx));
    const allowNegativeProduction =
      a.signedQty < 0 &&
      a.ownerType === "COMPANY" &&
      a.movementKind === "PRODUCTION" &&
      (a.sourceType === "production_material" || a.sourceType === "smart_manufacture") &&
      (await this.stockRepo.companyAllowsNegativeProduction(tx));
    const permittedNegativeIssue =
      (allowNegativeSales &&
        a.ownerType === "COMPANY" &&
        a.movementKind === "ISSUE" &&
        a.sourceType === "sales_invoice") ||
      (allowNegativeMillingFuel && a.ownerType === "COMPANY" && a.movementKind === "ISSUE") ||
      allowNegativeProduction;
    if (
      (a.sourceType === "milling_fuel" || a.sourceType === "milling_fuel_reversal") &&
      a.movementKind !== "ISSUE"
    ) {
      throw new BusinessRuleError("Milling fuel can only be posted as an inventory issue");
    }

    // B3: التصنيف يحسم من sourceType أولًا، ثم القيمة القديمة الصريحة إن وُجدت،
    // ثم المحرك العام من movementKind — بحيث لا يظهر أي مرتجع/إنتاج ك«تسوية».
    const movementType =
      legacyMovementTypeFromSource(a.sourceType) ??
      a.movementTypeLegacy ??
      legacyMovementType(a.movementKind);

    const { nature, policy } = await this.stockRepo.itemNatureAndPolicy(tx, a.productId);
    if (nature === "SERVICE" || policy !== "TRACKED") {
      throw new BusinessRuleError(
        `Item ${a.productId} does not hold company stock (nature ${nature ?? "?"}, policy ${policy ?? "?"})`,
      );
    }

    const before = await this.stockRepo.lockInventoryQty(tx, a);
    const after = roundN(before + a.signedQty, 3);
    // الحركات الداخلة الموجبة (مثل مرتجع المبيعات أو المشتريات) تُقلّص العجز السابق ولا تُنشئ عجزاً جديداً؛
    // لذلك يقتصر رفض «المخزون غير كافٍ» على حركات الصرف/الخصم السالبة فقط.
    if (a.signedQty < 0 && after < 0 && !permittedNegativeIssue) {
      throw new BusinessRuleError(
        `Insufficient stock for item ${a.productId} in warehouse ${a.warehouseId}: available ${before.toFixed(3)}, requested ${Math.abs(a.signedQty)}`,
      );
    }

    await this.stockRepo.upsertInventory(tx, a, after);

    const val0 = await this.stockRepo.costLayerValue(tx, a);

    await this.stockRepo.setStockEngine(tx, true);
    let movementId: string;
    let actualUnitCost = 0;
    let actualTotalCost = 0;
    let layerDelta = 0;
    let totalCost = 0;
    let exactValue = 0;
    try {
      movementId = await this.stockRepo.insertStockMovement(tx, {
        productId: a.productId,
        warehouseId: a.warehouseId,
        movementType,
        signedQty: a.signedQty,
        unitCost:
          a.sourceType === "milling_fuel_reversal" && a.exactUnitCost != null
            ? a.exactUnitCost
            : a.unitCost,
        reference: (a.sourceType ?? "") + (a.sourceId ? ":" + a.sourceId : ""),
        note: a.note,
        createdBy: a.actorId,
        movementKind: a.movementKind,
        sourceType: a.sourceType,
        sourceId: a.sourceId,
        ownerType: a.ownerType,
        ownerId: a.ownerId,
        adjustmentReason:
          movementType === "adjustment"
            ? a.note?.trim() || a.sourceType?.trim() || "Stock adjustment"
            : null,
      });

      const valuation = await this.applyCostMovement(tx, {
        ...a,
        // عند عكس صرف وقود الطحن نطلب تكلفة الوحدة الأصلية نفسها حتى لا ينزاح
        // المتوسط المرجح بعكس تكلفة الحركة الجديدة.
        unitCost:
          a.sourceType === "milling_fuel_reversal" && a.exactUnitCost != null
            ? a.exactUnitCost
            : a.unitCost,
      });

      const val1 = await this.stockRepo.costLayerValue(tx, a);
      layerDelta = roundN(val1 - val0, 2);
      totalCost =
        a.signedQty > 0 ? roundN(Math.abs(val1 - val0), 2) : roundN(Math.abs(val0 - val1), 2);
      // قيمة الحركة تُحفظ بدقتها الحقيقية (9 منازل) كما تغيّرت بها طبقة التكلفة؛ القيمة
      // المعادة للقيود المحاسبية تبقى بدقة العملة (منزلتان).
      const exactMovementValue = roundN(Math.abs(val1 - val0), 9);
      await this.stockRepo.updateMovementCosts(
        tx,
        movementId,
        exactMovementValue,
        valuation.unitCost,
      );
      const uom = a.uom;
      if (
        uom &&
        uom.uomId &&
        Number.isFinite(uom.factor) &&
        uom.factor > 0 &&
        Number.isFinite(uom.enteredQuantity) &&
        uom.enteredQuantity > 0
      ) {
        await this.stockRepo.tagMovementUom(tx, movementId, {
          uomId: uom.uomId,
          enteredQuantity: roundN(uom.enteredQuantity, 6),
          factor: uom.factor,
        });
      }
      actualTotalCost = totalCost;
      actualUnitCost = valuation.unitCost;
      exactValue = exactMovementValue;
    } finally {
      try {
        await this.stockRepo.setStockEngine(tx, false);
      } catch {
        // Ignored
      }
    }
    // exactValue: قيمة الحركة المطلقة بدقة 9 منازل كما تغيّرت بها طبقة التكلفة —
    // هي القيمة التي يجب أن يحملها أي مستند مصدر حتى يطابق الحركة والأستاذ.
    return { unitCost: actualUnitCost, totalCost: actualTotalCost, layerDelta, exactValue };
  }
}
