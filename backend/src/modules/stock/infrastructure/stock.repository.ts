import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";

export function roundN(value: number, digits: number): number {
  const f = Math.pow(10, digits);
  const r = Math.round((Math.abs(value) + Number.EPSILON) * f) / f;
  return value < 0 ? -r : r;
}

export interface StockKeys {
  productId: string;
  warehouseId: string;
  ownerType: string;
  ownerId: string | null;
}

export interface ItemPolicyFacts {
  nature: string | null;
  policy: string | null;
}

export interface InsertMovementArgs {
  productId: string;
  warehouseId: string;
  movementType: string;
  signedQty: number;
  unitCost: number | null;
  reference: string | null;
  note: string | null;
  createdBy: string | null;
  movementKind: string;
  sourceType: string | null;
  sourceId: string | null;
  ownerType: string;
  ownerId: string | null;
  adjustmentReason: string | null;
}

@Injectable()
export class StockRepository {
  async companyCostingMethod(tx: PoolClient): Promise<string | null> {
    const { rows } = await tx.query<{ costing_method: string | null }>(
      "SELECT public.company_costing_method()::text AS costing_method",
    );
    return rows[0]?.costing_method ?? "MOVING_AVERAGE";
  }

  async companyAllowsNegativeSales(tx: PoolClient): Promise<boolean> {
    const { rows } = await tx.query<{ allow_negative_sales: boolean | null }>(
      "SELECT allow_negative_sales FROM public.company_settings WHERE id = 1 FOR SHARE",
    );
    return rows[0]?.allow_negative_sales ?? false;
  }

  async companyAllowsNegativeProduction(tx: PoolClient): Promise<boolean> {
    const { rows } = await tx.query<{ allow_negative_production: boolean | null }>(
      "SELECT allow_negative_production FROM public.company_settings WHERE id = 1 FOR SHARE",
    );
    return rows[0]?.allow_negative_production ?? false;
  }

  async companyAllowsNegativeMillingFuel(tx: PoolClient): Promise<boolean> {
    const { rows } = await tx.query<{ allow_negative_milling_fuel: boolean | null }>(
      "SELECT allow_negative_milling_fuel FROM public.company_settings WHERE id = 1 FOR SHARE",
    );
    return rows[0]?.allow_negative_milling_fuel ?? false;
  }

  /** إعداد تفعيل ميزة تكاليف الطحن (ديزل + عمالة) — اختياري حسب المنشأة. */
  async companyMillingCostsEnabled(tx: PoolClient): Promise<boolean> {
    const { rows } = await tx.query<{ milling_costs_enabled: boolean | null }>(
      "SELECT milling_costs_enabled FROM public.company_settings WHERE id = 1 FOR SHARE",
    );
    return rows[0]?.milling_costs_enabled ?? true;
  }

  /** معدل الاستهلاك التلقائي (لتر لكل كيس) — للتوثيق فقط؛ القيمة الفعلية من الشاشة. */
  async companyMillingFuelRate(tx: PoolClient): Promise<{ auto: boolean; ratePerBag: number }> {
    const { rows } = await tx.query<{
      milling_fuel_auto_calculate: boolean | null;
      milling_fuel_rate_per_bag: string | null;
    }>(
      "SELECT milling_fuel_auto_calculate, milling_fuel_rate_per_bag FROM public.company_settings WHERE id = 1 FOR SHARE",
    );
    return {
      auto: rows[0]?.milling_fuel_auto_calculate ?? false,
      ratePerBag: Number(rows[0]?.milling_fuel_rate_per_bag ?? 0),
    };
  }

  async itemNatureAndPolicy(tx: PoolClient, productId: string): Promise<ItemPolicyFacts> {
    const { rows } = await tx.query<{ nature: string | null; policy: string | null }>(
      `SELECT p.item_nature::text AS nature, public.item_effective_policy(p.id)::text AS policy
         FROM public.products p WHERE p.id = $1::uuid`,
      [productId],
    );
    return rows[0] ?? { nature: null, policy: null };
  }

  async lockInventoryQty(tx: PoolClient, k: StockKeys): Promise<number> {
    const { rows } = await tx.query<{ quantity: string | null }>(
      `SELECT quantity FROM public.inventory
        WHERE product_id = $1::uuid AND warehouse_id = $2::uuid
          AND owner_type = $3::public.owner_type
          AND owner_id IS NOT DISTINCT FROM $4::uuid
        FOR UPDATE`,
      [k.productId, k.warehouseId, k.ownerType, k.ownerId],
    );
    return rows[0] ? Number(rows[0].quantity) : 0;
  }

  async upsertInventory(tx: PoolClient, k: StockKeys, quantity: number): Promise<void> {
    await tx.query(
      `INSERT INTO public.inventory (product_id, warehouse_id, owner_type, owner_id, quantity)
       VALUES ($1::uuid, $2::uuid, $3::public.owner_type, $4::uuid, $5::numeric)
       ON CONFLICT (product_id, warehouse_id, owner_type, owner_id)
       DO UPDATE SET quantity = EXCLUDED.quantity, updated_at = now()`,
      [k.productId, k.warehouseId, k.ownerType, k.ownerId, String(quantity)],
    );
  }

  /**
   * يقفل طبقة التكلفة ويعيدها. `qtyText`/`valueText` هما نص numeric كما خزّنه
   * PostgreSQL — يُستخدمان في الحساب الدقيق (Fixed9) لأن Number يفقد المنازل الأخيرة
   * للقيم الكبيرة ذات الـ9 منازل.
   */
  async lockCostLayer(
    tx: PoolClient,
    k: StockKeys,
  ): Promise<{ qty: number; value: number; qtyText: string; valueText: string }> {
    const { rows } = await tx.query<{ quantity: string | null; total_value: string | null }>(
      `SELECT quantity, total_value FROM public.item_cost_layers
        WHERE product_id = $1::uuid AND warehouse_id = $2::uuid
          AND owner_type = $3::public.owner_type
          AND owner_id IS NOT DISTINCT FROM $4::uuid
        FOR UPDATE`,
      [k.productId, k.warehouseId, k.ownerType, k.ownerId],
    );
    const qtyText = rows[0]?.quantity ?? "0";
    const valueText = rows[0]?.total_value ?? "0";
    return {
      qty: Number(qtyText),
      value: Number(valueText),
      qtyText,
      valueText,
    };
  }

  async costLayerValue(tx: PoolClient, k: StockKeys): Promise<number> {
    const { rows } = await tx.query<{ total_value: string | null }>(
      `SELECT total_value FROM public.item_cost_layers
        WHERE product_id = $1::uuid AND warehouse_id = $2::uuid
          AND owner_type = $3::public.owner_type
          AND owner_id IS NOT DISTINCT FROM $4::uuid`,
      [k.productId, k.warehouseId, k.ownerType, k.ownerId],
    );
    return rows[0] ? Number(rows[0].total_value) : 0;
  }

  async upsertCostLayer(
    tx: PoolClient,
    k: StockKeys,
    data: { qty1: number; val1: number | string; method: string; lastUnitCost: number | string },
  ): Promise<void> {
    await tx.query(
      `INSERT INTO public.item_cost_layers
         (product_id, warehouse_id, owner_type, owner_id, quantity, total_value, valuation_method, last_unit_cost, updated_at)
       VALUES ($1::uuid, $2::uuid, $3::public.owner_type, $4::uuid, $5::numeric, $6::numeric, $7, $8::numeric, now())
       ON CONFLICT (product_id, warehouse_id, owner_type, owner_id)
       DO UPDATE SET quantity = EXCLUDED.quantity, total_value = EXCLUDED.total_value,
                     valuation_method = EXCLUDED.valuation_method, last_unit_cost = EXCLUDED.last_unit_cost,
                     updated_at = now()`,
      [
        k.productId,
        k.warehouseId,
        k.ownerType,
        k.ownerId,
        String(data.qty1),
        String(data.val1),
        data.method,
        String(data.lastUnitCost),
      ],
    );
  }

  async productCostPrice(
    tx: PoolClient,
    productId: string,
    _warehouseId?: string,
  ): Promise<number | null> {
    const { rows } = await tx.query<{ cost_price: string | null }>(
      `SELECT COALESCE(ci.default_cost, p.cost_price)::text AS cost_price
         FROM public.products p
         LEFT JOIN public.company_items ci
           ON ci.item_id = p.id AND ci.company_id = 1 AND ci.is_active
        WHERE p.id = $1::uuid`,
      [productId],
    );
    return rows[0]?.cost_price !== null && rows[0]?.cost_price !== undefined
      ? Number(rows[0].cost_price)
      : null;
  }

  async setStockEngine(tx: PoolClient, on: boolean): Promise<void> {
    await tx.query("SELECT set_config('app.stock_engine', $1, true)", [on ? "on" : "off"]);
  }

  async insertStockMovement(tx: PoolClient, args: InsertMovementArgs): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.stock_movements
         (product_id, warehouse_id, movement_type, quantity, unit_cost, reference,
          note, created_by, movement_kind, source_type, source_id, owner_type, owner_id, adjustment_reason)
       VALUES ($1::uuid, $2::uuid, $3::public.movement_type, $4::numeric, $5::numeric,
               $6, $7, $8::uuid, $9::public.stock_movement_kind, $10, $11::uuid,
               $12::public.owner_type, $13::uuid, $14)
       RETURNING id::text AS id`,
      [
        args.productId,
        args.warehouseId,
        args.movementType,
        String(args.signedQty),
        args.unitCost !== null ? String(args.unitCost) : null,
        args.reference,
        args.note,
        args.createdBy,
        args.movementKind,
        args.sourceType,
        args.sourceId,
        args.ownerType,
        args.ownerId,
        args.adjustmentReason,
      ],
    );
    return rows[0].id;
  }

  /**
   * وجود أعمدة لقطة الوحدة في stock_movements (ترحيل 20261231000002). يُخزَّن الإيجاب
   * نهائيًا، ويُعاد فحص السلب كل دقيقة حتى يعمل الخادم قبل تطبيق الترحيل وبعده.
   */
  private movementUomColumns: { available: boolean; checkedAt: number } | null = null;

  private async hasMovementUomColumns(tx: PoolClient): Promise<boolean> {
    const cached = this.movementUomColumns;
    if (cached && (cached.available || Date.now() - cached.checkedAt < 60_000)) {
      return cached.available;
    }
    const { rows } = await tx.query<{ n: string }>(
      `SELECT count(*)::text AS n
         FROM pg_catalog.pg_attribute
        WHERE attrelid = 'public.stock_movements'::regclass
          AND attname IN ('uom_id', 'entered_quantity', 'uom_conversion_factor')
          AND NOT attisdropped`,
    );
    const available = Number(rows[0]?.n ?? 0) === 3;
    this.movementUomColumns = { available, checkedAt: Date.now() };
    return available;
  }

  /** يسجّل الوحدة التي أُدخلت بها الحركة (يُستدعى داخل حارس المحرك). */
  async tagMovementUom(
    tx: PoolClient,
    movementId: string,
    uom: { uomId: string; enteredQuantity: number; factor: number },
  ): Promise<void> {
    if (!(await this.hasMovementUomColumns(tx))) return;
    await tx.query(
      `UPDATE public.stock_movements
          SET uom_id = $2::uuid,
              entered_quantity = $3::numeric,
              uom_conversion_factor = $4::numeric
        WHERE id = $1::uuid`,
      [movementId, uom.uomId, String(uom.enteredQuantity), String(uom.factor)],
    );
  }

  async updateMovementCosts(
    tx: PoolClient,
    movementId: string,
    totalCost: number | string,
    unitCost: number | string,
  ): Promise<void> {
    await tx.query(
      `UPDATE public.stock_movements
          SET total_cost = $2::numeric,
              unit_cost = $3::numeric
        WHERE id = $1::uuid`,
      [movementId, String(totalCost), String(unitCost)],
    );
  }

  async insertCostTransaction(
    tx: PoolClient,
    t: {
      productId: string;
      warehouseId: string;
      ownerType: string;
      ownerId: string | null;
      direction: "IN" | "OUT";
      absQty: number;
      txCost: number | string;
      value: number | string;
      method: string;
      qty0: number;
      val0: number | string;
      qty1: number;
      val1: number | string;
      sourceType: string | null;
      sourceId: string | null;
      note: string | null;
    },
  ): Promise<void> {
    await tx.query(
      `INSERT INTO public.item_cost_transactions
         (product_id, warehouse_id, owner_type, owner_id, direction, quantity, unit_cost, value,
          method, quantity_before, value_before, quantity_after, value_after, source_type, source_id, note)
       VALUES ($1::uuid, $2::uuid, $3::public.owner_type, $4::uuid, $5, $6::numeric, $7::numeric, $8::numeric,
               $9, $10::numeric, $11::numeric, $12::numeric, $13::numeric, $14, $15::uuid, $16)`,
      [
        t.productId,
        t.warehouseId,
        t.ownerType,
        t.ownerId,
        t.direction,
        String(t.absQty),
        String(t.txCost),
        String(t.value),
        t.method,
        String(t.qty0),
        String(t.val0),
        String(t.qty1),
        String(t.val1),
        t.sourceType,
        t.sourceId,
        t.note,
      ],
    );
  }

  async insertCostAudit(
    tx: PoolClient,
    a: {
      actorId: string | null;
      productId: string;
      warehouseId: string;
      method: string;
      direction: "IN" | "OUT";
      absQty: number;
      incomingCost: number | null;
      valuationCost: number | null;
      qty1: number;
      val1: number;
      sourceType: string | null;
      sourceId: string | null;
    },
  ): Promise<void> {
    await tx.query(
      `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
       VALUES ($1::uuid, 'cost_movement.applied', 'product', $2::uuid,
         jsonb_build_object(
           'warehouse_id', $3::uuid,
           'method', $4::text,
           'direction', $5::text,
           'quantity', $6::numeric,
           'incoming_cost', $7::numeric,
           'valuation_cost', $8::numeric,
           'qty_after', $9::numeric,
           'val_after', $10::numeric,
           'source_type', $11::text,
           'source_id', $12::uuid
         ))`,
      [
        a.actorId,
        a.productId,
        a.warehouseId,
        a.method,
        a.direction,
        String(a.absQty),
        a.incomingCost !== null ? String(a.incomingCost) : null,
        a.valuationCost !== null ? String(a.valuationCost) : null,
        String(a.qty1),
        String(a.val1),
        a.sourceType,
        a.sourceId,
      ],
    );
  }

  async nextStockAdjustmentNumber(tx: PoolClient): Promise<string> {
    const { rows } = await tx.query<{ n: string }>(
      "SELECT public.fn_next_document_number('stock_adjustment') AS n",
    );
    return rows[0].n;
  }

  /**
   * قفل استشاري على مفتاح منع التكرار طوال المعاملة: طلبان متزامنان بالمفتاح نفسه
   * يُنفذان بالتتابع، فيرى الثاني مستند الأول بدل ترحيل تسوية ثانية.
   */
  async lockAdjustmentIdempotencyKey(tx: PoolClient, key: string): Promise<void> {
    await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
      `stock_adjustment:${key}`,
    ]);
  }

  async findStockAdjustmentByIdempotencyKey(
    tx: PoolClient,
    key: string,
  ): Promise<{ id: string; documentNumber: string; requestHash: string | null } | null> {
    const { rows } = await tx.query<{
      id: string;
      document_number: string;
      request_hash: string | null;
    }>(
      `SELECT id::text AS id, document_number, request_hash
         FROM public.stock_adjustments
        WHERE idempotency_key = $1`,
      [key],
    );
    return rows[0]
      ? {
          id: rows[0].id,
          documentNumber: rows[0].document_number,
          requestHash: rows[0].request_hash,
        }
      : null;
  }

  /** أسماء الأصناف للعرض في رسائل الخطأ (الاسم العربي ثم الإنجليزي ثم الرمز). */
  async productDisplayNames(tx: PoolClient, productIds: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    if (productIds.length === 0) return out;
    const { rows } = await tx.query<{ id: string; label: string | null }>(
      `SELECT id::text AS id, coalesce(nullif(name_ar, ''), nullif(name, ''), sku) AS label
         FROM public.products WHERE id = ANY($1::uuid[])`,
      [productIds],
    );
    for (const r of rows) if (r.label) out.set(r.id, r.label);
    return out;
  }

  /** آخر تكلفة وحدة مسجلة في طبقة الصنف لهذا المستودع (تبقى بعد نفاد الرصيد). */
  async costLayerLastUnitCost(tx: PoolClient, k: StockKeys): Promise<number | null> {
    const { rows } = await tx.query<{ last_unit_cost: string | null }>(
      `SELECT last_unit_cost FROM public.item_cost_layers
        WHERE product_id = $1::uuid AND warehouse_id = $2::uuid
          AND owner_type = $3::public.owner_type
          AND owner_id IS NOT DISTINCT FROM $4::uuid`,
      [k.productId, k.warehouseId, k.ownerType, k.ownerId],
    );
    return rows[0]?.last_unit_cost !== null && rows[0]?.last_unit_cost !== undefined
      ? Number(rows[0].last_unit_cost)
      : null;
  }

  async insertStockAdjustment(
    tx: PoolClient,
    args: {
      documentNumber: string;
      warehouseId: string;
      effectiveDate: string;
      reason: string;
      note: string | null;
      createdBy: string;
      idempotencyKey?: string | null;
      requestHash?: string | null;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.stock_adjustments
         (document_number, warehouse_id, effective_date, reason, note, total_value, created_by,
          idempotency_key, request_hash)
       VALUES ($1, $2::uuid, $3::date, $4, $5, 0, $6::uuid, $7, $8)
       RETURNING id::text AS id`,
      [
        args.documentNumber,
        args.warehouseId,
        args.effectiveDate,
        args.reason,
        args.note,
        args.createdBy,
        args.idempotencyKey ?? null,
        args.requestHash ?? null,
      ],
    );
    return rows[0].id;
  }

  async insertStockAdjustmentItem(
    tx: PoolClient,
    args: {
      adjustmentId: string;
      productId: string;
      quantity: number;
      unitCost: number;
      totalCost: number;
      note: string | null;
      countedQty?: number | null;
      systemQty?: number | null;
      valuationSource?: string | null;
    },
  ): Promise<void> {
    await tx.query(
      `INSERT INTO public.stock_adjustment_items
         (adjustment_id, product_id, quantity, unit_cost, total_cost, note,
          counted_qty, system_qty, valuation_source)
       VALUES ($1::uuid, $2::uuid, $3::numeric, $4::numeric, $5::numeric, $6,
               $7::numeric, $8::numeric, $9)`,
      [
        args.adjustmentId,
        args.productId,
        String(args.quantity),
        String(args.unitCost),
        String(args.totalCost),
        args.note,
        args.countedQty !== null && args.countedQty !== undefined ? String(args.countedQty) : null,
        args.systemQty !== null && args.systemQty !== undefined ? String(args.systemQty) : null,
        args.valuationSource ?? null,
      ],
    );
  }

  async updateStockAdjustmentTotal(
    tx: PoolClient,
    adjustmentId: string,
    totalValue: number,
  ): Promise<void> {
    await tx.query(
      "UPDATE public.stock_adjustments SET total_value = $2::numeric WHERE id = $1::uuid",
      [adjustmentId, String(totalValue)],
    );
  }

  async nextTransferNumber(tx: PoolClient): Promise<string> {
    const { rows } = await tx.query<{ n: string }>(
      "SELECT public.fn_next_document_number('stock_transfer') AS n",
    );
    return rows[0].n;
  }

  async insertStockTransfer(
    tx: PoolClient,
    args: {
      transferNumber: string;
      fromWarehouseId: string;
      toWarehouseId: string;
      transferDate: string;
      status: string;
      note: string | null;
      createdBy: string;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.stock_transfers
         (transfer_number, from_warehouse_id, to_warehouse_id, status, note, created_by)
       VALUES ($1, $2::uuid, $3::uuid, $4, $5, $6::uuid)
       RETURNING id::text AS id`,
      [
        args.transferNumber,
        args.fromWarehouseId,
        args.toWarehouseId,
        args.status,
        args.note,
        args.createdBy,
      ],
    );
    return rows[0].id;
  }

  async insertStockTransferItem(
    tx: PoolClient,
    args: {
      transferId: string;
      productId: string;
      quantity: number;
      unitCost: number;
      note: string | null;
    },
  ): Promise<void> {
    await tx.query(
      `INSERT INTO public.stock_transfer_items
         (transfer_id, product_id, quantity)
       VALUES ($1::uuid, $2::uuid, $3::numeric)`,
      [args.transferId, args.productId, String(args.quantity)],
    );
  }

  /**
   * حساب المخزون للصنف في قيد التسوية — نفس خريطة المشتريات والمبيعات
   * (purchaseDebitAccountForProduct / getSalesCogsByInventoryAccount):
   * مواد أولية 1311، منتج تام 1313، ناتج ثانوي 1314، تغليف 1315.
   *
   * سابقًا كان الـCASE يقارن بقيمة 'WIP' غير الموجودة في نوع item_class فيرفض
   * PostgreSQL الاستعلام كله ("invalid input value for enum item_class") وتفشل
   * كل تسوية. والمقارنة الآن على النص (item_class::text) فلا تُكسر بقيمة غير معرفة.
   */
  async stockItemClassCode(tx: PoolClient, productId: string): Promise<string> {
    const { rows } = await tx.query<{ code: string | null }>(
      `SELECT public.production_inventory_account_code(COALESCE(p.item_class, 'FINISHED_GOOD'::public.item_class)) AS code
         FROM public.products p WHERE p.id = $1::uuid`,
      [productId],
    );
    return rows[0]?.code ?? "1313";
  }
}
