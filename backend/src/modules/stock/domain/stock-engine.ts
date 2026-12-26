import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { BusinessRuleError } from "../../../core/errors/domain-error";
import { StockRepository, roundN, type StockKeys } from "../infrastructure/stock.repository";
import {
  fx,
  fxAbs,
  fxDiv,
  fxMul,
  fxRound,
  fxToNumber,
  fxToString,
  type Fixed9,
} from "../../../core/numeric/fixed-decimal";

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
   * القيمة الإجمالية الدقيقة لحركة واردة (مثل صافي سطر الشراء 43,000 لكرتون 24 علبة).
   * عند تمريرها تُضاف للطبقة كما هي بدل `الكمية × تكلفة الوحدة`؛ فتكلفة العلبة
   * 1,791.666666667 لا تُعاد ضربها (43,000.000000008) ولا يتسرب فرق تقريب للمخزون.
   * تُتجاهل للحركات الصادرة.
   */
  exactValue?: number | string | null;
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
    case "opening_balance_reversal":
    case "opening_balance_adjustment":
    case "opening_balance_adjustment_reversal":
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
  ): Promise<{
    unitCost: number;
    totalCost: number;
    layerDelta: number;
    exactValueText: string;
    layerDeltaText: string;
  }> {
    if (a.signedQty === 0)
      return { unitCost: 0, totalCost: 0, layerDelta: 0, exactValueText: "0", layerDeltaText: "0" };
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
    const qty1 = roundN(qty0 + a.signedQty, 3);

    // كل الحساب بنص numeric → Fixed9 (BigInt) — لا Number في مسار القيمة.
    const Q0: Fixed9 = fx(before.qtyText ?? before.qty);
    const V0: Fixed9 = fx(before.valueText ?? before.value);
    const S: Fixed9 = fx(a.signedQty);
    const absS: Fixed9 = fxAbs(S);
    const Q1: Fixed9 = Q0 + S;

    let incomingC: Fixed9 | null = null;
    let outC: Fixed9 | null = null;
    let txC: Fixed9;
    let moveValue: Fixed9;
    let V1: Fixed9;

    if (a.signedQty > 0) {
      if (a.unitCost !== null) incomingC = fx(a.unitCost);
      else if (Q0 > 0n) incomingC = fxDiv(V0, Q0);
      else {
        const fallback = await this.stockRepo.productCostPrice(tx, a.productId, a.warehouseId);
        incomingC = fallback === null || fallback === undefined ? null : fx(fallback);
      }
      const exact =
        a.exactValue !== null && a.exactValue !== undefined && a.exactValue !== ""
          ? fxAbs(fx(a.exactValue))
          : null;
      // القيمة الدقيقة للمستند (إن وُجدت) هي المرجع؛ وتكلفة الوحدة المسجلة تُشتق منها.
      moveValue = exact ?? fxMul(absS, incomingC ?? 0n);
      txC = exact !== null ? fxDiv(exact, absS) : (incomingC ?? 0n);
      if (exact !== null) incomingC = txC;
      V1 = V0 + moveValue;
    } else {
      const isExactReversalSource =
        a.sourceType === "purchase_invoice_edit_reversal" ||
        a.sourceType === "production_order_edit_reversal" ||
        a.sourceType === "milling_fuel_reversal" ||
        a.sourceType === "milling_packaging_reversal" ||
        a.sourceType === "production_reversal_output" ||
        // عكس/تسوية الرصيد الافتتاحي: تخرج الكمية بتكلفتها الافتتاحية الأصلية لا
        // بالمتوسط الحالي، فيطابق أثر المخزون عكس قيد اليومية بالمبلغ الأصلي.
        a.sourceType === "opening_balance_reversal" ||
        a.sourceType === "opening_balance_adjustment_reversal";
      const tolerance = fx("0.02");
      const requestedReversalCost =
        isExactReversalSource &&
        a.unitCost !== null &&
        (qty1 <= 0 || V0 + tolerance >= fxRound(fxMul(absS, fx(a.unitCost)), 2))
          ? fx(a.unitCost)
          : null;
      if (requestedReversalCost !== null) outC = requestedReversalCost;
      else if (Q0 > 0n) outC = fxDiv(V0, Q0);
      else {
        const fallback = await this.stockRepo.productCostPrice(tx, a.productId, a.warehouseId);
        outC = fallback === null || fallback === undefined ? 0n : fx(fallback);
      }
      if (a.sourceType === "sales_invoice" && qty1 < 0 && qty0 <= 0 && outC <= 0n) {
        throw new BusinessRuleError(
          "لا يمكن البيع بالسالب لصنف بلا تكلفة مسجّلة — سجّل فاتورة شراء أو رصيدًا افتتاحيًا بتكلفة قبل البيع لتفادي احتساب تكلفة مبيعات صفرية",
        );
      }
      if (Q1 === 0n && Q0 > 0n && requestedReversalCost === null) {
        // صرف آخر كمية في الطبقة: تخرج قيمتها المتبقية كاملة. هكذا يساوي مجموع تكلفة
        // المبيعات تكلفة الشراء بالضبط ولا يبقى فرق تقريب «مخفي» في الطبقة.
        moveValue = V0;
        txC = fxDiv(V0, absS);
      } else {
        moveValue = fxMul(absS, outC);
        txC = outC;
      }
      V1 = V0 - moveValue;
      if (requestedReversalCost !== null && Q1 > 0n && V1 < 0n && V1 >= -tolerance) {
        V1 = 0n;
      }
    }

    // الكمية صفر ⇒ القيمة صفر (أي بقايا حُسمت أعلاه في قيمة الحركة لا بإخفائها).
    if (Q1 === 0n) {
      V1 = 0n;
    } else if (Q0 < 0n && Q1 > 0n) {
      V1 = fxMul(Q1, incomingC ?? 0n);
    }

    const incomingCost = incomingC === null ? null : fxToNumber(incomingC);
    const outCost = outC === null ? null : fxToNumber(outC);
    const txCost = fxToNumber(txC);
    const val0 = fxToNumber(V0);
    const val1 = fxToNumber(V1);
    const lastUnitCostText =
      a.signedQty > 0
        ? fxToString(txC)
        : a.unitCost !== null
          ? fxToString(fx(a.unitCost))
          : fxToString(outC ?? 0n);

    await this.stockRepo.upsertCostLayer(tx, a, {
      qty1,
      val1: fxToString(V1),
      method,
      lastUnitCost: lastUnitCostText,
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
        // يعرّف الكتابة كتحديث من محرك المخزون، فيسمح بها حارس التعديل اليدوي للتكلفة
        // (guard_manual_product_cost_edit) حتى والصنف له رصيد.
        await tx.query(`SELECT set_config('app.cost_source', 'stock_engine', true)`);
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
      txCost: fxToString(txC),
      value: fxToString(moveValue),
      method,
      qty0,
      val0: fxToString(V0),
      qty1,
      val1: fxToString(V1),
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
      // القيود بدقة العملة تُشتق من قيمة الحركة الدقيقة نفسها (لا من تكلفة مقربة × كمية).
      totalCost: fxToNumber(fxRound(moveValue, 2)),
      layerDelta: fxToNumber(fxRound(V1 - V0, 2)),
      exactValueText: fxToString(moveValue),
      layerDeltaText: fxToString(V1 - V0),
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
    // وقود الطحن (الديزل) مدخل تشغيل مثل مواد الإنتاج: يُسمح بصرفه بالسالب متى فعّلت
    // المنشأة «صرف ديزل الطحن بالسالب» أو «صرف مواد الإنتاج بالسالب» — كان الإعداد الأول
    // بلا مفتاح في الشاشة فيبقى الديزل مرفوضاً حتى مع تفعيل السالب.
    const isMillingFuel =
      (a.sourceType === "milling_fuel" || a.sourceType === "milling_fuel_reversal") &&
      a.ownerType === "COMPANY";
    const allowNegativeMillingFuel =
      isMillingFuel &&
      ((await this.stockRepo.companyAllowsNegativeMillingFuel(tx)) ||
        (await this.stockRepo.companyAllowsNegativeProduction(tx)));
    const allowNegativeProduction =
      a.signedQty < 0 &&
      a.ownerType === "COMPANY" &&
      a.movementKind === "PRODUCTION" &&
      (a.sourceType === "production_material" || a.sourceType === "smart_manufacture") &&
      (await this.stockRepo.companyAllowsNegativeProduction(tx));
    // Included packaging is a milling input; the owner approved the existing production policy.
    const allowNegativeIncludedPackaging =
      a.signedQty < 0 &&
      a.ownerType === "COMPANY" &&
      a.movementKind === "ISSUE" &&
      a.sourceType === "milling_packaging" &&
      (await this.stockRepo.companyAllowsNegativeProduction(tx));
    const permittedNegativeIssue =
      (allowNegativeSales &&
        a.ownerType === "COMPANY" &&
        a.movementKind === "ISSUE" &&
        a.sourceType === "sales_invoice") ||
      (allowNegativeMillingFuel && a.ownerType === "COMPANY" && a.movementKind === "ISSUE") ||
      allowNegativeProduction ||
      allowNegativeIncludedPackaging;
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

      // قيمة الحركة تُحفظ بدقتها الحقيقية (9 منازل) كما تغيّرت بها طبقة التكلفة — محسوبة
      // بـ Fixed9 لا بطرح Number؛ القيمة المعادة للقيود المحاسبية بدقة العملة (منزلتان).
      const delta = fx(valuation.layerDeltaText);
      layerDelta = fxToNumber(fxRound(delta, 2));
      totalCost = fxToNumber(fxRound(fxAbs(delta), 2));
      const exactMovementText = fxToString(fxAbs(delta));
      const exactMovementValue = fxToNumber(fxAbs(delta));
      await this.stockRepo.updateMovementCosts(
        tx,
        movementId,
        exactMovementText,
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
