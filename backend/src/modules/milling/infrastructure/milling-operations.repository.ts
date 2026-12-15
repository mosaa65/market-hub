import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { BusinessRuleError } from "../../../core/errors/domain-error";
import { roundN } from "../../stock/infrastructure/stock.repository";

export interface CompanyMillingConsumableSettings {
  millingTrackConsumables: boolean;
  defaultConsumableItemId: string | null;
  defaultConsumableUomId: string | null;
  defaultConsumableBasis: "PER_BAG" | "PER_KG" | null;
  defaultConsumableRate: number | null;
  allowNegativeSales: boolean;
  currency: string;
  currencySymbol: string;
}

export interface ConsumableProductFact {
  id: string;
  sku: string | null;
  name: string;
  name_ar: string | null;
  item_class: string;
  item_nature: string;
  inventory_policy: string;
  is_active: boolean;
  is_custody_item: boolean;
  unit_id: string | null;
  cost_price: number;
  inventory_account_code: string;
}

export function inventoryAccountCodeForProductClass(itemClass: string | null | undefined): string {
  switch (itemClass) {
    case "RAW_MATERIAL":
      return "1311";
    case "BY_PRODUCT":
      return "1314";
    case "PACKAGING":
      return "1315";
    case "FINISHED_GOOD":
    default:
      return "1313";
  }
}

@Injectable()
export class MillingOperationsRepository {
  async getCompanyMillingSettings(tx: PoolClient): Promise<CompanyMillingConsumableSettings> {
    const { rows } = await tx.query<{
      milling_track_consumables: boolean | null;
      milling_default_consumable_item_id: string | null;
      milling_default_consumable_uom_id: string | null;
      milling_default_consumable_basis: string | null;
      milling_default_consumable_rate: string | null;
      allow_negative_sales: boolean | null;
      currency: string | null;
      currency_symbol: string | null;
    }>(
      `SELECT milling_track_consumables,
              milling_default_consumable_item_id::text,
              milling_default_consumable_uom_id::text,
              milling_default_consumable_basis,
              milling_default_consumable_rate::text,
              allow_negative_sales,
              currency,
              currency_symbol
         FROM public.company_settings
        WHERE id = 1
        FOR SHARE`,
    );
    const r = rows[0];
    const basis =
      r?.milling_default_consumable_basis === "PER_BAG" ||
      r?.milling_default_consumable_basis === "PER_KG"
        ? r.milling_default_consumable_basis
        : null;
    return {
      millingTrackConsumables: Boolean(r?.milling_track_consumables),
      defaultConsumableItemId: r?.milling_default_consumable_item_id ?? null,
      defaultConsumableUomId: r?.milling_default_consumable_uom_id ?? null,
      defaultConsumableBasis: basis,
      defaultConsumableRate:
        r?.milling_default_consumable_rate !== null &&
        r?.milling_default_consumable_rate !== undefined
          ? Number(r.milling_default_consumable_rate)
          : null,
      allowNegativeSales: Boolean(r?.allow_negative_sales),
      currency: r?.currency || "YER",
      currencySymbol: r?.currency_symbol || "ر.ي",
    };
  }

  async findByIdempotencyKey(
    tx: PoolClient,
    idempotencyKey: string,
  ): Promise<{
    id: string;
    reference_number: string;
    consumables_total_cost: number;
    direct_costs_total: number;
  } | null> {
    const { rows } = await tx.query<{
      id: string;
      reference_number: string;
      consumables_total_cost: string;
      direct_costs_total: string;
    }>(
      `SELECT id::text,
              reference_number,
              consumables_total_cost::text,
              direct_costs_total::text
         FROM public.milling_operations
        WHERE idempotency_key = $1
        FOR UPDATE`,
      [idempotencyKey],
    );
    if (!rows[0]) return null;
    return {
      id: rows[0].id,
      reference_number: rows[0].reference_number,
      consumables_total_cost: Number(rows[0].consumables_total_cost || 0),
      direct_costs_total: Number(rows[0].direct_costs_total || 0),
    };
  }

  async insertOperation(
    tx: PoolClient,
    op: {
      referenceNumber: string;
      idempotencyKey: string | null;
      customerId: string;
      warehouseId: string;
      millingDocumentId?: string | null;
      operationDate: string;
      totalGrainsBags: number;
      totalGrainsKg: number;
      totalOutputsBags: number;
      totalOutputsKg: number;
      lossKg: number;
      notes: string | null;
      createdBy: string;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.milling_operations
         (reference_number, idempotency_key, customer_id, warehouse_id, milling_document_id,
          operation_date, total_grains_bags, total_grains_kg, total_outputs_bags, total_outputs_kg,
          loss_kg, notes, created_by)
       VALUES ($1, $2, $3::uuid, $4::uuid, $5::uuid,
               $6::date, $7::numeric, $8::numeric, $9::numeric, $10::numeric,
               $11::numeric, $12, $13::uuid)
       RETURNING id::text AS id`,
      [
        op.referenceNumber,
        op.idempotencyKey,
        op.customerId,
        op.warehouseId,
        op.millingDocumentId ?? null,
        op.operationDate,
        String(op.totalGrainsBags),
        String(op.totalGrainsKg),
        String(op.totalOutputsBags),
        String(op.totalOutputsKg),
        String(op.lossKg),
        op.notes,
        op.createdBy,
      ],
    );
    return rows[0].id;
  }

  async finalizeOperationTotals(
    tx: PoolClient,
    operationId: string,
    consumablesTotalCost: number,
    directCostsTotal: number,
    journalEntryId: string | null,
  ): Promise<void> {
    await tx.query(
      `UPDATE public.milling_operations
          SET consumables_total_cost = $2::numeric,
              direct_costs_total = $3::numeric,
              journal_entry_id = $4::uuid,
              updated_at = now()
        WHERE id = $1::uuid`,
      [operationId, String(consumablesTotalCost), String(directCostsTotal), journalEntryId],
    );
  }

  async assertWarehouseActive(tx: PoolClient, warehouseId: string): Promise<void> {
    const { rows } = await tx.query<{ id: string }>(
      `SELECT id::text FROM public.warehouses WHERE id = $1::uuid AND is_active = true LIMIT 1`,
      [warehouseId],
    );
    if (!rows[0]) {
      throw new BusinessRuleError("مستودع الصرف المحدد غير موجود أو غير مفعّل");
    }
  }

  async loadConsumableProductFact(
    tx: PoolClient,
    productId: string,
  ): Promise<ConsumableProductFact> {
    const { rows } = await tx.query<{
      id: string;
      sku: string | null;
      name: string;
      name_ar: string | null;
      item_class: string;
      item_nature: string;
      inventory_policy: string;
      is_active: boolean;
      is_custody_item: boolean;
      unit_id: string | null;
      cost_price: string | null;
    }>(
      `SELECT p.id::text,
              p.sku,
              p.name,
              p.name_ar,
              p.item_class::text,
              p.item_nature::text,
              public.item_effective_policy(p.id)::text AS inventory_policy,
              p.is_active,
              coalesce(p.is_custody_item, false) AS is_custody_item,
              p.unit_id::text,
              p.cost_price::text
         FROM public.products p
        WHERE p.id = $1::uuid
        LIMIT 1`,
      [productId],
    );
    const r = rows[0];
    if (!r || !r.is_active) {
      throw new BusinessRuleError("المادة التشغيلية المختارة غير موجودة أو غير مفعّلة");
    }
    if (r.is_custody_item) {
      throw new BusinessRuleError(
        `الصنف (${r.name_ar || r.name}) مخصص للأمانات ولا يمكن صرفه كمادة تشغيلية من مخزون المنشأة`,
      );
    }
    if (r.item_nature === "SERVICE" || r.item_class === "SERVICE" || r.inventory_policy !== "TRACKED") {
      throw new BusinessRuleError(
        `الصنف (${r.name_ar || r.name}) ليس صنفاً مخزونياً متتبَعاً — اختر صنفاً مخزنياً (مثل الديزل)`,
      );
    }
    return {
      id: r.id,
      sku: r.sku,
      name: r.name,
      name_ar: r.name_ar,
      item_class: r.item_class,
      item_nature: r.item_nature,
      inventory_policy: r.inventory_policy,
      is_active: r.is_active,
      is_custody_item: r.is_custody_item,
      unit_id: r.unit_id,
      cost_price: Number(r.cost_price || 0),
      inventory_account_code: inventoryAccountCodeForProductClass(r.item_class),
    };
  }

  async resolveUomFactor(
    tx: PoolClient,
    productId: string,
    baseUnitId: string | null,
    uomId?: string | null,
  ): Promise<{ resolvedUomId: string | null; factor: number }> {
    if (!uomId || (baseUnitId && uomId === baseUnitId)) {
      return { resolvedUomId: uomId ?? baseUnitId ?? null, factor: 1 };
    }
    const { rows } = await tx.query<{ factor: string | null }>(
      `SELECT factor_to_base::text AS factor
         FROM public.product_uoms
        WHERE product_id = $1::uuid AND unit_id = $2::uuid
        LIMIT 1`,
      [productId, uomId],
    );
    const factor = rows[0]?.factor ? Number(rows[0].factor) : 0;
    if (!factor || factor <= 0) {
      throw new BusinessRuleError(
        "وحدة القياس المختارة غير معرفة لهذا الصنف — اختر وحدة معرفة أو الوحدة الأساسية",
      );
    }
    return { resolvedUomId: uomId, factor };
  }

  async insertConsumableRecord(
    tx: PoolClient,
    c: {
      operationId: string;
      millingReferenceNumber: string;
      millingDocumentId?: string | null;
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
      journalEntryId: string | null;
      note: string | null;
      createdBy: string;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.milling_operation_consumables
         (operation_id, milling_reference_number, milling_document_id, warehouse_id, product_id,
          uom_id, entered_quantity, uom_conversion_factor, base_quantity, unit_cost, total_cost,
          expense_account_code, inventory_account_code, stock_movement_id, journal_entry_id, note, created_by)
       VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5::uuid,
               $6::uuid, $7::numeric, $8::numeric, $9::numeric, $10::numeric, $11::numeric,
               $12, $13, $14::uuid, $15::uuid, $16, $17::uuid)
       RETURNING id::text AS id`,
      [
        c.operationId,
        c.millingReferenceNumber,
        c.millingDocumentId ?? null,
        c.warehouseId,
        c.productId,
        c.uomId,
        String(roundN(c.enteredQuantity, 3)),
        String(roundN(c.uomConversionFactor, 6)),
        String(roundN(c.baseQuantity, 3)),
        String(roundN(c.unitCost, 4)),
        String(roundN(c.totalCost, 2)),
        c.expenseAccountCode,
        c.inventoryAccountCode,
        c.stockMovementId,
        c.journalEntryId,
        c.note,
        c.createdBy,
      ],
    );
    return rows[0].id;
  }

  async insertDirectCostRecord(
    tx: PoolClient,
    d: {
      operationId: string;
      millingReferenceNumber: string;
      categoryId: string;
      accountCode: string;
      description: string | null;
      amount: number;
      paymentMethod: string;
      paymentMethodId: string | null;
      cashboxId: string | null;
      bankAccountId: string | null;
      expenseEntryId: string;
      expenseLineId: string;
      expensePaymentId: string;
      journalEntryId: string;
      note: string | null;
      createdBy: string;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.milling_operation_direct_costs
         (operation_id, milling_reference_number, category_id, account_code, description,
          amount, payment_method, payment_method_id, cashbox_id, bank_account_id,
          expense_entry_id, expense_line_id, expense_payment_id, journal_entry_id, note, created_by)
       VALUES ($1::uuid, $2, $3::uuid, $4, $5,
               $6::numeric, $7, $8, $9::uuid, $10::uuid,
               $11::uuid, $12::uuid, $13::uuid, $14::uuid, $15, $16::uuid)
       RETURNING id::text AS id`,
      [
        d.operationId,
        d.millingReferenceNumber,
        d.categoryId,
        d.accountCode,
        d.description,
        String(roundN(d.amount, 2)),
        d.paymentMethod,
        d.paymentMethodId,
        d.cashboxId,
        d.bankAccountId,
        d.expenseEntryId,
        d.expenseLineId,
        d.expensePaymentId,
        d.journalEntryId,
        d.note,
        d.createdBy,
      ],
    );
    return rows[0].id;
  }

  async loadConsumablesLookups(tx: PoolClient) {
    const settings = await this.getCompanyMillingSettings(tx);

    const { rows: products } = await tx.query<{
      id: string;
      sku: string | null;
      name: string;
      name_ar: string | null;
      item_class: string;
      cost_price: string | null;
      unit_id: string | null;
      unit_name: string | null;
      unit_name_ar: string | null;
      unit_short_name: string | null;
    }>(
      `SELECT p.id::text,
              p.sku,
              p.name,
              p.name_ar,
              p.item_class::text,
              p.cost_price::text,
              p.unit_id::text,
              u.name AS unit_name,
              u.name_ar AS unit_name_ar,
              u.short_name AS unit_short_name
         FROM public.products p
         LEFT JOIN public.units u ON u.id = p.unit_id
        WHERE p.is_active = true
          AND coalesce(p.is_custody_item, false) = false
          AND p.item_nature::text <> 'SERVICE'
          AND p.item_class::text <> 'SERVICE'
          AND public.item_effective_policy(p.id)::text = 'TRACKED'
        ORDER BY coalesce(nullif(btrim(p.name_ar), ''), p.name) ASC`,
    );

    const { rows: productUoms } = await tx.query<{
      product_id: string;
      unit_id: string;
      factor_to_base: string;
      unit_name: string | null;
      unit_name_ar: string | null;
      unit_short_name: string | null;
      is_base: boolean;
    }>(
      `SELECT pu.product_id::text,
              pu.unit_id::text,
              pu.factor_to_base::text,
              u.name AS unit_name,
              u.name_ar AS unit_name_ar,
              u.short_name AS unit_short_name,
              pu.is_base
         FROM public.product_uoms pu
         JOIN public.units u ON u.id = pu.unit_id
        ORDER BY pu.is_base DESC, pu.factor_to_base ASC`,
    );

    const { rows: balances } = await tx.query<{
      product_id: string;
      warehouse_id: string;
      quantity: string;
      layer_qty: string | null;
      layer_value: string | null;
    }>(
      `SELECT inv.product_id::text,
              inv.warehouse_id::text,
              inv.quantity::text,
              l.quantity::text AS layer_qty,
              l.total_value::text AS layer_value
         FROM public.inventory inv
         LEFT JOIN public.item_cost_layers l
           ON l.product_id = inv.product_id
          AND l.warehouse_id = inv.warehouse_id
          AND l.owner_type = 'COMPANY'
          AND l.owner_id IS NULL
        WHERE inv.owner_type = 'COMPANY'
          AND inv.owner_id IS NULL`,
    );

    const { rows: categories } = await tx.query<{
      id: string;
      name: string;
      name_ar: string | null;
      account_id: string;
      account_code: string;
      account_name: string | null;
      account_name_ar: string | null;
    }>(
      `SELECT c.id::text,
              c.name,
              c.name_ar,
              a.id::text AS account_id,
              a.code AS account_code,
              a.name AS account_name,
              a.name_ar AS account_name_ar
         FROM public.expense_categories c
         JOIN public.accounts a ON a.id = c.account_id
        WHERE c.is_active = true
          AND a.costing_scope = 'MILLING_SERVICE'
          AND a.code IN ('5351', '5352', '5353', '5354')
          AND a.account_type::text = 'EXPENSE'
          AND a.is_active = true
          AND a.is_postable = true
        ORDER BY a.code ASC, coalesce(nullif(btrim(c.name_ar), ''), c.name) ASC`,
    );

    const uomsByProduct = new Map<
      string,
      Array<{
        unitId: string;
        name: string;
        shortName: string | null;
        factorToBase: number;
        isBase: boolean;
      }>
    >();
    for (const u of productUoms) {
      const list = uomsByProduct.get(u.product_id) ?? [];
      list.push({
        unitId: u.unit_id,
        name: u.unit_name_ar || u.unit_name || u.unit_short_name || "وحدة",
        shortName: u.unit_short_name,
        factorToBase: Number(u.factor_to_base || 1),
        isBase: Boolean(u.is_base),
      });
      uomsByProduct.set(u.product_id, list);
    }

    const balancesByProduct = new Map<
      string,
      Array<{ warehouseId: string; quantity: number; estimatedUnitCost: number | null }>
    >();
    for (const b of balances) {
      const list = balancesByProduct.get(b.product_id) ?? [];
      const lQty = b.layer_qty !== null ? Number(b.layer_qty) : 0;
      const lVal = b.layer_value !== null ? Number(b.layer_value) : 0;
      const unitCost = lQty > 0 ? roundN(lVal / lQty, 4) : null;
      list.push({
        warehouseId: b.warehouse_id,
        quantity: Number(b.quantity || 0),
        estimatedUnitCost: unitCost,
      });
      balancesByProduct.set(b.product_id, list);
    }

    return {
      settings,
      items: products.map((p) => {
        const uoms = uomsByProduct.get(p.id) ?? [];
        if (p.unit_id && !uoms.some((u) => u.unitId === p.unit_id)) {
          uoms.unshift({
            unitId: p.unit_id,
            name: p.unit_name_ar || p.unit_name || p.unit_short_name || "وحدة أساسية",
            shortName: p.unit_short_name,
            factorToBase: 1,
            isBase: true,
          });
        }
        return {
          id: p.id,
          sku: p.sku,
          name: p.name,
          nameAr: p.name_ar || p.name,
          itemClass: p.item_class,
          inventoryAccountCode: inventoryAccountCodeForProductClass(p.item_class),
          defaultCost: Number(p.cost_price || 0),
          baseUnitId: p.unit_id,
          baseUnitName: p.unit_name_ar || p.unit_name || p.unit_short_name || "وحدة",
          uoms,
          balances: balancesByProduct.get(p.id) ?? [],
        };
      }),
      directCostCategories: categories.map((c) => ({
        id: c.id,
        name: c.name,
        name_ar: c.name_ar,
        account_id: c.account_id,
        account_code: c.account_code,
        account_name: c.account_name,
        account_name_ar: c.account_name_ar,
      })),
    };
  }

  async lockOperationForReversal(tx: PoolClient, operationId: string) {
    const { rows } = await tx.query<{
      id: string;
      reference_number: string;
      customer_id: string;
      warehouse_id: string;
      operation_date: string;
      status: string;
      journal_entry_id: string | null;
    }>(
      `SELECT id::text, reference_number, customer_id::text, warehouse_id::text,
              operation_date::text, status, journal_entry_id::text
         FROM public.milling_operations
        WHERE id = $1::uuid
        FOR UPDATE`,
      [operationId],
    );
    return rows[0] ?? null;
  }

  async loadOperationCustodyLines(tx: PoolClient, operationId: string, referenceNumber: string) {
    const { rows } = await tx.query<{
      id: string;
      customer_id: string;
      warehouse_id: string;
      item_id: string;
      entry_type: string;
      bags_in: string;
      bags_out: string;
      kg_in: string;
      kg_out: string;
    }>(
      `SELECT id::text, customer_id::text, warehouse_id::text, item_id::text,
              entry_type::text, bags_in::text, bags_out::text, kg_in::text, kg_out::text
         FROM public.custody_ledger
        WHERE milling_operation_id = $1::uuid
           OR (milling_operation_id IS NULL AND doc_number = $2 AND entry_type IN ('MILLING', 'ADJUSTMENT'))
        ORDER BY created_at ASC`,
      [operationId, referenceNumber],
    );
    return rows;
  }

  async loadOperationConsumables(tx: PoolClient, operationId: string) {
    const { rows } = await tx.query<{
      id: string;
      warehouse_id: string;
      product_id: string;
      base_quantity: string;
      unit_cost: string;
      total_cost: string;
      journal_entry_id: string | null;
      status: string;
    }>(
      `SELECT id::text, warehouse_id::text, product_id::text, base_quantity::text,
              unit_cost::text, total_cost::text, journal_entry_id::text, status
         FROM public.milling_operation_consumables
        WHERE operation_id = $1::uuid
        ORDER BY created_at ASC
        FOR UPDATE`,
      [operationId],
    );
    return rows;
  }

  async loadOperationDirectCosts(tx: PoolClient, operationId: string) {
    const { rows } = await tx.query<{
      id: string;
      account_code: string;
      amount: string;
      expense_entry_id: string | null;
      journal_entry_id: string | null;
      status: string;
    }>(
      `SELECT id::text, account_code, amount::text, expense_entry_id::text,
              journal_entry_id::text, status
         FROM public.milling_operation_direct_costs
        WHERE operation_id = $1::uuid
        ORDER BY created_at ASC
        FOR UPDATE`,
      [operationId],
    );
    return rows;
  }
}
