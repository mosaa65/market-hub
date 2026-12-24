import { Injectable } from "@nestjs/common";
import { TransactionRunner } from "../../../core/database/transaction-runner";
import { ServerSession } from "../../../core/auth/session-context";
import { AuthorizationError, BusinessRuleError } from "../../../core/errors/domain-error";
import { IdentityRepository } from "../../identity/infrastructure/identity.repository";
import { StockEngine } from "../../stock/domain/stock-engine";
import { InventoryRepository } from "../infrastructure/inventory.repository";
import {
  SaveBatchDto,
  SaveBatchSettingsDto,
  DeleteBatchDto,
  DeleteProductGuardDto,
  SaveProductUomSettingsDto,
} from "../dto/inventory.dto";

@Injectable()
export class InventoryService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly inventoryRepo: InventoryRepository,
    private readonly identityRepo: IdentityRepository,
    private readonly stockEngine: StockEngine,
  ) {}

  async saveBatchSettings(
    session: ServerSession,
    dto: SaveBatchSettingsDto,
  ): Promise<Record<string, unknown>> {
    return this.txRunner.withTransaction(async (tx) => {
      const isOwner = await this.identityRepo.hasRole(tx, session.userId, "owner");
      const isManager = await this.identityRepo.hasRole(tx, session.userId, "manager");
      if (!isOwner && !isManager) {
        throw new AuthorizationError("Not authorized to change company settings");
      }
      const { rows } = await tx.query<{ batch_settings: Record<string, unknown> }>(
        `UPDATE public.company_settings
            SET batch_settings = coalesce(batch_settings, '{}'::jsonb) || $1::jsonb,
                updated_at = now()
         RETURNING batch_settings`,
        [JSON.stringify(dto.settings)],
      );
      return rows[0].batch_settings;
    });
  }

  async saveBatch(session: ServerSession, input: SaveBatchDto): Promise<{ batchId: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      const isOwner = await this.identityRepo.hasRole(tx, session.userId, "owner");
      const isManager = await this.identityRepo.hasRole(tx, session.userId, "manager");
      const isWarehouse = await this.identityRepo.hasRole(tx, session.userId, "warehouse");
      if (!isOwner && !isManager && !isWarehouse) {
        throw new AuthorizationError("غير مصرح لك بإدارة دفعات الأصناف");
      }

      const quantity = input.quantity ?? 0;
      const cost = input.unitCost ?? 0;
      let batchId: string;
      let delta = 0;

      if (input.batchId) {
        const existing = await this.inventoryRepo.lockBatchById(tx, input.batchId);
        if (!existing) throw new BusinessRuleError(`Batch ${input.batchId} not found`);
        await this.inventoryRepo.updateBatchFull(tx, input.batchId, {
          productId: input.productId,
          warehouseId: input.warehouseId,
          batchNumber: input.batchNumber.trim(),
          expiryDate: input.expiryDate ?? null,
          quantity: String(quantity),
          unitCost: String(cost),
          note: input.note ?? null,
        });
        batchId = input.batchId;
        delta = quantity - Number(existing.quantity);
      } else {
        const existing = await this.inventoryRepo.findBatchByNumber(
          tx,
          input.productId,
          input.warehouseId,
          input.batchNumber.trim(),
        );
        if (existing) {
          await this.inventoryRepo.mergeIntoBatch(tx, existing.id, {
            quantity: String(quantity),
            unitCost: String(cost),
            expiryDate: input.expiryDate ?? null,
            note: input.note ?? null,
          });
          batchId = existing.id;
          delta = quantity;
        } else {
          batchId = await this.inventoryRepo.insertBatch(tx, {
            productId: input.productId,
            warehouseId: input.warehouseId,
            batchNumber: input.batchNumber.trim(),
            expiryDate: input.expiryDate ?? null,
            quantity: String(quantity),
            unitCost: String(cost),
            note: input.note ?? null,
          });
          delta = quantity;
        }
      }

      // مزامنة المخزون إذا كان الصنف متبعًا
      const isTracked = await this.inventoryRepo.isProductTracked(tx, input.productId);
      if (input.syncInventory && isTracked && delta !== 0) {
        await this.stockEngine.postStockDelta(tx, {
          productId: input.productId,
          warehouseId: input.warehouseId,
          ownerType: "COMPANY",
          ownerId: null,
          signedQty: delta,
          unitCost: cost,
          movementKind: "ADJUSTMENT",
          sourceType: "batch_adjustment",
          sourceId: batchId,
          note: `Batch sync: ${input.batchNumber}`,
          actorId: session.userId,
          movementTypeLegacy: "adjustment",
        });
      }

      return { batchId };
    });
  }

  async deleteBatch(session: ServerSession, input: DeleteBatchDto): Promise<{ ok: boolean }> {
    return this.txRunner.withTransaction(async (tx) => {
      const isOwner = await this.identityRepo.hasRole(tx, session.userId, "owner");
      const isManager = await this.identityRepo.hasRole(tx, session.userId, "manager");
      if (!isOwner && !isManager) {
        throw new AuthorizationError("غير مصرح لك بحذف الدفعات");
      }

      const batch = await this.inventoryRepo.lockBatchById(tx, input.batchId);
      if (!batch) throw new BusinessRuleError("Batch not found");

      const qty = Number(batch.quantity);
      if (qty > 0 && input.syncInventory !== false) {
        const isTracked = await this.inventoryRepo.isProductTracked(tx, batch.product_id);
        if (isTracked) {
          await this.stockEngine.postStockDelta(tx, {
            productId: batch.product_id,
            warehouseId: batch.warehouse_id,
            ownerType: "COMPANY",
            ownerId: null,
            signedQty: -qty,
            unitCost: Number(batch.unit_cost),
            movementKind: "ADJUSTMENT",
            sourceType: "batch_deletion",
            sourceId: batch.id,
            note: `Delete batch ${batch.batch_number}`,
            actorId: session.userId,
            movementTypeLegacy: "adjustment",
          });
        }
      }

      await this.inventoryRepo.deleteBatchRow(tx, input.batchId);
      return { ok: true };
    });
  }

  async checkProductReferences(session: ServerSession, input: DeleteProductGuardDto) {
    return this.txRunner.withTransaction(async (tx) => {
      return this.inventoryRepo.productReferenceCounts(tx, input.productId);
    });
  }

  async getBatchKpis(warningDays = 30) {
    return this.txRunner.withTransaction(async (tx) => {
      const { rows } = await tx.query<{
        total: string;
        expired: string;
        soon: string;
        valid: string;
        none: string;
      }>(
        `SELECT count(*) AS total,
                count(*) FILTER (WHERE expiry_date IS NOT NULL AND expiry_date <= public.business_today()) AS expired,
                count(*) FILTER (WHERE expiry_date IS NOT NULL AND expiry_date > public.business_today() AND expiry_date <= public.business_today() + ($1::int || ' days')::interval) AS soon,
                count(*) FILTER (WHERE expiry_date IS NOT NULL AND expiry_date > public.business_today() + ($1::int || ' days')::interval) AS valid,
                count(*) FILTER (WHERE expiry_date IS NULL) AS none
           FROM public.product_batches`,
        [warningDays],
      );
      const r = rows[0];
      const total = Number(r.total);
      const expired = Number(r.expired);
      const soon = Number(r.soon);
      const valid = Number(r.valid);
      const none = Number(r.none);
      return { total, expired, soon, valid, none, at_risk: expired + soon };
    });
  }

  async reconcileBatches(warehouseId?: string | null) {
    return this.txRunner.withTransaction(async (tx) => {
      const { rows } = await tx.query(
        `WITH batch_sums AS (
           SELECT product_id, warehouse_id, sum(quantity) AS total_batch_qty
             FROM public.product_batches
            WHERE ($1::uuid IS NULL OR warehouse_id = $1::uuid)
            GROUP BY product_id, warehouse_id
         ),
         inv_stocks AS (
           SELECT product_id, warehouse_id, quantity AS inv_qty
             FROM public.inventory
            WHERE owner_type = 'COMPANY'
              AND ($1::uuid IS NULL OR warehouse_id = $1::uuid)
         )
         SELECT COALESCE(b.product_id, i.product_id)::text AS product_id,
                COALESCE(b.warehouse_id, i.warehouse_id)::text AS warehouse_id,
                COALESCE(b.total_batch_qty, 0)::text AS batch_qty,
                COALESCE(i.inv_qty, 0)::text AS inventory_qty,
                (COALESCE(b.total_batch_qty, 0) - COALESCE(i.inv_qty, 0))::text AS difference
           FROM batch_sums b
           FULL OUTER JOIN inv_stocks i
             ON b.product_id = i.product_id AND b.warehouse_id = i.warehouse_id
          WHERE COALESCE(b.total_batch_qty, 0) <> COALESCE(i.inv_qty, 0)`,
        [warehouseId ?? null],
      );
      return rows;
    });
  }

  async receiveCustomerOwnedStock(
    session: ServerSession,
    input: {
      customerId: string;
      productId: string;
      warehouseId: string;
      quantity: number;
      unitCost?: number;
      note?: string | null;
    },
  ) {
    return this.txRunner.withTransaction(async (tx) => {
      const movementId = await this.stockEngine.postStockDelta(tx, {
        productId: input.productId,
        warehouseId: input.warehouseId,
        ownerType: "CUSTOMER",
        ownerId: input.customerId,
        signedQty: input.quantity,
        unitCost: input.unitCost ?? 0,
        movementKind: "RECEIPT",
        sourceType: "custody_intake",
        sourceId: crypto.randomUUID(),
        note: input.note ?? null,
        actorId: session.userId,
        movementTypeLegacy: "adjustment",
      });
      return { movementId };
    });
  }

  async releaseCustomerOwnedStock(
    session: ServerSession,
    input: {
      customerId: string;
      productId: string;
      warehouseId: string;
      quantity: number;
      note?: string | null;
    },
  ) {
    return this.txRunner.withTransaction(async (tx) => {
      const movementId = await this.stockEngine.postStockDelta(tx, {
        productId: input.productId,
        warehouseId: input.warehouseId,
        ownerType: "CUSTOMER",
        ownerId: input.customerId,
        signedQty: -input.quantity,
        unitCost: 0,
        movementKind: "ISSUE",
        sourceType: "custody_delivery",
        sourceId: crypto.randomUUID(),
        note: input.note ?? null,
        actorId: session.userId,
        movementTypeLegacy: "adjustment",
      });
      return { movementId };
    });
  }

  async saveItemPolicy(
    session: ServerSession,
    input: {
      itemId: string;
      itemNature: string;
      inventoryPolicy: string;
      costingMethod: string;
      tracking: string;
      isSellable: boolean;
      isPurchasable: boolean;
      baseUomId?: string | null;
      salesUomId?: string | null;
      purchaseUomId?: string | null;
    },
  ) {
    return this.txRunner.withTransaction(async (tx) => {
      const isOwner = await this.identityRepo.hasRole(tx, session.userId, "owner");
      const isManager = await this.identityRepo.hasRole(tx, session.userId, "manager");
      const isAccountant = await this.identityRepo.hasRole(tx, session.userId, "accountant");
      if (!isOwner && !isManager && !isAccountant) {
        throw new AuthorizationError(
          "تعديل سياسة الصنف مقتصر على المالك أو المدير أو المحاسب",
        );
      }

      const { rows: currentRows } = await tx.query<{
        item_nature: string | null;
        inventory_policy: string | null;
        costing_method: string | null;
        has_history: boolean;
      }>(
        `SELECT p.item_nature::text,
                p.inventory_policy::text,
                p.costing_method::text,
                public.item_has_stock_history(p.id) AS has_history
           FROM public.products p
          WHERE p.id = $1::uuid
          FOR UPDATE`,
        [input.itemId],
      );
      const current = currentRows[0];
      if (!current) {
        throw new BusinessRuleError("الصنف غير موجود");
      }
      const policyChanged =
        current.item_nature !== input.itemNature ||
        current.inventory_policy !== input.inventoryPolicy ||
        current.costing_method !== input.costingMethod;
      if (policyChanged && current.has_history) {
        throw new BusinessRuleError(
          "لا يمكن تغيير طبيعة أو سياسة أو طريقة تكلفة صنف له حركات مخزنية سابقة دون إعادة تصنيف محاسبية صريحة",
        );
      }

      await tx.query(
        `UPDATE public.products
            SET item_nature = $2,
                inventory_policy = $3,
                costing_method = $4,
                tracking = $5,
                is_active = true
          WHERE id = $1::uuid`,
        [
          input.itemId,
          input.itemNature,
          input.inventoryPolicy,
          input.costingMethod,
          input.tracking,
        ],
      );
      return { itemId: input.itemId };
    });
  }

  async saveProductUomSettings(session: ServerSession, input: SaveProductUomSettingsDto) {
    return this.txRunner.withTransaction(async (tx) => {
      const isOwner = await this.identityRepo.hasRole(tx, session.userId, "owner");
      const isManager = await this.identityRepo.hasRole(tx, session.userId, "manager");
      if (!isOwner && !isManager) {
        throw new AuthorizationError("Only an owner or manager can change item units and prices");
      }
      if (input.companyId !== 1) {
        throw new BusinessRuleError("This database currently has one active company context");
      }

      const settings = await tx.query("SELECT 1 FROM public.company_settings WHERE id = $1", [
        input.companyId,
      ]);
      if (settings.rowCount === 0) {
        throw new BusinessRuleError(
          "Company settings must be initialized before saving item prices",
        );
      }

      const productResult = await tx.query<{
        base_uom_id: string | null;
        unit_id: string | null;
        is_sellable: boolean;
        is_purchasable: boolean;
      }>(
        `SELECT base_uom_id, unit_id, is_sellable, is_purchasable
           FROM public.products
          WHERE id = $1::uuid AND is_active
          FOR UPDATE`,
        [input.productId],
      );
      const product = productResult.rows[0];
      if (!product) throw new BusinessRuleError(`Item ${input.productId} is not available`);

      const distinctUnits = new Set(input.units.map((unit) => unit.unitId));
      const bases = input.units.filter((unit) => unit.isBase);
      const saleDefaults = input.units.filter((unit) => unit.defaultSale);
      const purchaseDefaults = input.units.filter((unit) => unit.defaultPurchase);
      if (
        distinctUnits.size !== input.units.length ||
        bases.length !== 1 ||
        saleDefaults.length > 1 ||
        purchaseDefaults.length > 1
      ) {
        throw new BusinessRuleError(
          "Configure one base unit and at most one default per transaction direction",
        );
      }
      if (
        (product.is_sellable && saleDefaults.length !== 1) ||
        (!product.is_sellable && saleDefaults.length !== 0)
      ) {
        throw new BusinessRuleError("Sales default unit does not match the item's sales setting");
      }
      if (
        (product.is_purchasable && purchaseDefaults.length !== 1) ||
        (!product.is_purchasable && purchaseDefaults.length !== 0)
      ) {
        throw new BusinessRuleError(
          "Purchase default unit does not match the item's purchasing setting",
        );
      }

      const base = bases[0];
      const baseResult = await tx.query<{
        dimension_code: string;
        factor_to_reference: string | null;
        is_base_eligible: boolean;
      }>(
        `SELECT dimension_code, factor_to_reference::text, is_base_eligible
           FROM public.units WHERE id = $1::uuid`,
        [base.unitId],
      );
      const baseUnit = baseResult.rows[0];
      if (!baseUnit) throw new BusinessRuleError("Base unit does not exist");
      if (!baseUnit.is_base_eligible && (product.base_uom_id ?? product.unit_id) !== base.unitId) {
        throw new BusinessRuleError(
          "Packaging and custom units cannot be new inventory base units",
        );
      }

      // وحدات القياس غير المفعّلة لا تُضاف إلى صنف؛ الوحدات المرتبطة به مسبقًا تبقى مقبولة.
      const inactiveResult = await tx.query<{ label: string }>(
        `SELECT coalesce(u.name_ar, u.name) AS label
           FROM public.units u
          WHERE u.id = ANY($1::uuid[])
            AND coalesce((to_jsonb(u) ->> 'is_active')::boolean, true) = false
            AND NOT EXISTS (
              SELECT 1 FROM public.product_uoms pu
               WHERE pu.product_id = $2::uuid AND pu.unit_id = u.id
            )`,
        [input.units.map((unit) => unit.unitId), input.productId],
      );
      if (inactiveResult.rows.length > 0) {
        throw new BusinessRuleError(
          `Activate the unit first in Units of Measure: ${inactiveResult.rows
            .map((row) => row.label)
            .join(", ")}`,
        );
      }

      for (const unit of input.units) {
        const basis = unit.conversionBasis || "STANDARD";
        const note = unit.conversionNote?.trim() || null;
        const numericValidation = await tx.query<{ valid: boolean }>(
          `SELECT $1::numeric > 0
                  AND $1::numeric = round($1::numeric, 12)
                  AND $2::numeric > 0
                  AND $2::numeric = round($2::numeric, 6)
                  AND ($3::numeric IS NULL OR ($3::numeric >= 0 AND $3::numeric = round($3::numeric, 9)))
                  AND ($4::numeric IS NULL OR ($4::numeric >= 0 AND $4::numeric = round($4::numeric, 9)))
                  -- المخزون يحتفظ بـ 0.001 من وحدة الأساس؛ الخطوة تُدوَّر لـ 6 خانات،
                  -- فيكفي أن يقع المعامل×الخطوة ضمن نصف آخر خانة من الخطوة (وليس
                  -- مساواة تامة مستحيلة لمعاملات مثل 24).
                  AND abs($1::numeric * $2::numeric
                          - round($1::numeric * $2::numeric, 3))
                      <= $1::numeric * 0.0000005 + 0.0000005 AS valid`,
          [unit.factorToBase, unit.quantityIncrement, unit.salePrice, unit.purchasePrice],
        );
        if (!numericValidation.rows[0]?.valid) {
          throw new BusinessRuleError("Unit factor, quantity step, or price has invalid precision");
        }
        if (unit.isBase && (unit.factorToBase !== 1 || basis !== "STANDARD" || note)) {
          throw new BusinessRuleError("The base unit conversion factor must equal 1");
        }
        if ((unit.defaultSale && !unit.canSell) || (unit.defaultPurchase && !unit.canPurchase)) {
          throw new BusinessRuleError("Default unit must be enabled for its transaction direction");
        }
        if ((unit.defaultSale || unit.canSell) && !product.is_sellable) {
          throw new BusinessRuleError("The item is not enabled for sales");
        }
        if ((unit.defaultPurchase || unit.canPurchase) && !product.is_purchasable) {
          throw new BusinessRuleError("The item is not enabled for purchasing");
        }

        const unitResult = await tx.query<{
          dimension_code: string;
          factor_to_reference: string | null;
        }>(
          `SELECT dimension_code, factor_to_reference::text
             FROM public.units WHERE id = $1::uuid`,
          [unit.unitId],
        );
        const unitDefinition = unitResult.rows[0];
        if (!unitDefinition) throw new BusinessRuleError(`Unit ${unit.unitId} does not exist`);

        if (!unit.isBase) {
          if (
            unitDefinition.dimension_code === baseUnit.dimension_code &&
            unitDefinition.factor_to_reference &&
            baseUnit.factor_to_reference
          ) {
            const expected = await tx.query<{ factor: string }>(
              "SELECT round($1::numeric / $2::numeric, 12)::text AS factor",
              [unitDefinition.factor_to_reference, baseUnit.factor_to_reference],
            );
            if (
              unit.factorToBase !== Number(expected.rows[0].factor) ||
              basis !== "STANDARD" ||
              note
            ) {
              throw new BusinessRuleError(
                `Standard unit conversion is ${expected.rows[0].factor}, not ${unit.factorToBase}`,
              );
            }
          } else if (
            unitDefinition.dimension_code === "PACKAGING" ||
            baseUnit.dimension_code === "PACKAGING"
          ) {
            if (basis !== "FIXED_PACKAGE" || !note) {
              throw new BusinessRuleError(
                "Packaging conversions require a fixed content factor and a note",
              );
            }
          } else if (
            unitDefinition.dimension_code === "CUSTOM" ||
            baseUnit.dimension_code === "CUSTOM"
          ) {
            if (basis !== "ITEM_SPECIFIC" || !note) {
              throw new BusinessRuleError(
                "Custom unit conversions require an item-specific explanation",
              );
            }
          } else {
            throw new BusinessRuleError(
              `Cannot convert between ${unitDefinition.dimension_code} and ${baseUnit.dimension_code}`,
            );
          }
        }

        if (unit.isBase && (product.base_uom_id ?? product.unit_id) !== unit.unitId) {
          const history = await tx.query<{ has_history: boolean }>(
            "SELECT public.item_has_stock_history($1::uuid) AS has_history",
            [input.productId],
          );
          if (history.rows[0]?.has_history) {
            throw new BusinessRuleError("Base unit cannot change after item stock history exists");
          }
        }

        const invoiceCheck = await tx.query<{ used_without_snapshot: boolean }>(
          `SELECT EXISTS (
             SELECT 1
               FROM public.product_uoms old
               LEFT JOIN public.sales_invoice_items si
                 ON si.product_id = old.product_id AND si.uom_id = old.unit_id
               LEFT JOIN public.purchase_invoice_items pi
                 ON pi.product_id = old.product_id AND pi.uom_id = old.unit_id
              WHERE old.product_id = $1::uuid AND old.unit_id = $2::uuid
                AND old.factor_to_base <> $3::numeric
                AND ((si.id IS NOT NULL AND si.uom_conversion_factor IS NULL)
                  OR (pi.id IS NOT NULL AND pi.uom_conversion_factor IS NULL))
           ) AS used_without_snapshot`,
          [input.productId, unit.unitId, unit.factorToBase],
        );
        if (invoiceCheck.rows[0]?.used_without_snapshot) {
          throw new BusinessRuleError(
            "Cannot change a conversion used by an invoice without a saved conversion snapshot",
          );
        }
      }

      await tx.query(
        `UPDATE public.product_uoms
            SET is_base = false, is_default_sale = false, is_default_purchase = false,
                is_active = false, can_sell = false, can_purchase = false, updated_at = now()
          WHERE product_id = $1::uuid`,
        [input.productId],
      );

      let salesUnit: string | null = null;
      let purchaseUnit: string | null = null;
      for (const unit of input.units) {
        const basis = unit.conversionBasis || "STANDARD";
        const note = unit.conversionNote?.trim() || null;
        const salePrice = unit.isBase ? null : unit.salePrice;
        const purchasePrice = unit.isBase ? null : unit.purchasePrice;
        const saved = await tx.query<{ id: string }>(
          `INSERT INTO public.product_uoms (
             product_id, unit_id, factor_to_base, conversion_basis, conversion_note, quantity_increment,
             can_purchase, can_sell, is_default_purchase, is_default_sale, is_base, is_active, updated_at
           ) VALUES ($1::uuid, $2::uuid, $3::numeric, $4, $5, $6::numeric, $7, $8, $9, $10, $11, true, now())
           ON CONFLICT (product_id, unit_id) DO UPDATE SET
             factor_to_base = EXCLUDED.factor_to_base, conversion_basis = EXCLUDED.conversion_basis,
             conversion_note = EXCLUDED.conversion_note, quantity_increment = EXCLUDED.quantity_increment,
             can_purchase = EXCLUDED.can_purchase, can_sell = EXCLUDED.can_sell,
             is_default_purchase = EXCLUDED.is_default_purchase, is_default_sale = EXCLUDED.is_default_sale,
             is_base = EXCLUDED.is_base, is_active = true, updated_at = now()
           RETURNING id::text`,
          [
            input.productId,
            unit.unitId,
            unit.factorToBase,
            basis,
            note,
            unit.quantityIncrement,
            unit.canPurchase,
            unit.canSell,
            unit.defaultPurchase,
            unit.defaultSale,
            unit.isBase,
          ],
        );
        await tx.query(
          `INSERT INTO public.product_uom_prices (
             company_id, product_id, product_uom_id, sale_price, purchase_price, updated_by, updated_at
           ) VALUES ($1, $2::uuid, $3::uuid, $4::numeric, $5::numeric, $6::uuid, now())
           ON CONFLICT (company_id, product_uom_id) DO UPDATE SET
             sale_price = EXCLUDED.sale_price, purchase_price = EXCLUDED.purchase_price,
             updated_by = EXCLUDED.updated_by, updated_at = now()`,
          [
            input.companyId,
            input.productId,
            saved.rows[0].id,
            salePrice,
            purchasePrice,
            session.userId,
          ],
        );
        if (unit.defaultSale) salesUnit = unit.unitId;
        if (unit.defaultPurchase) purchaseUnit = unit.unitId;
      }

      await tx.query(
        `UPDATE public.product_uom_barcodes SET is_active = false
          WHERE product_id = $1::uuid AND company_id = $2`,
        [input.productId, input.companyId],
      );
      for (const barcode of input.barcodes) {
        const uom = await tx.query<{ id: string }>(
          `SELECT id::text FROM public.product_uoms
            WHERE product_id = $1::uuid AND unit_id = $2::uuid AND is_active`,
          [input.productId, barcode.unitId],
        );
        if (!uom.rows[0])
          throw new BusinessRuleError(
            `Barcode unit ${barcode.unitId} is not configured for this item`,
          );
        const duplicate = await tx.query(
          "SELECT 1 FROM public.products WHERE barcode = $1 AND id <> $2::uuid",
          [barcode.barcode, input.productId],
        );
        if (duplicate.rowCount)
          throw new BusinessRuleError(
            `Barcode ${barcode.barcode} is already assigned to another item`,
          );
        await tx.query(
          `INSERT INTO public.product_uom_barcodes (
             company_id, product_id, product_uom_id, barcode, is_primary, is_active
           ) VALUES ($1, $2::uuid, $3::uuid, $4, $5, true)
           ON CONFLICT (company_id, barcode) DO UPDATE SET
             product_id = EXCLUDED.product_id, product_uom_id = EXCLUDED.product_uom_id,
             is_primary = EXCLUDED.is_primary, is_active = true`,
          [input.companyId, input.productId, uom.rows[0].id, barcode.barcode, barcode.isPrimary],
        );
      }

      await tx.query(
        `UPDATE public.products SET base_uom_id = $2::uuid, unit_id = $2::uuid,
                sales_uom_id = $3::uuid, purchase_uom_id = $4::uuid
          WHERE id = $1::uuid`,
        [input.productId, base.unitId, salesUnit, purchaseUnit],
      );
      return { ok: true, productId: input.productId };
    });
  }

  async approveItemPolicyChange(
    session: ServerSession,
    input: {
      itemId: string;
      itemNature: string;
      inventoryPolicy: string;
      costingMethod: string;
      tracking: string;
      reason: string;
    },
  ) {
    return this.txRunner.withTransaction(async (tx) => {
      const isOwner = await this.identityRepo.hasRole(tx, session.userId, "owner");
      const isManager = await this.identityRepo.hasRole(tx, session.userId, "manager");
      if (!isOwner && !isManager) {
        throw new AuthorizationError("Only an owner or manager may approve an item policy change");
      }

      await tx.query(
        `UPDATE public.products
            SET item_nature = $2,
                inventory_policy = $3,
                costing_method = $4,
                tracking = $5
          WHERE id = $1::uuid`,
        [
          input.itemId,
          input.itemNature,
          input.inventoryPolicy,
          input.costingMethod,
          input.tracking,
        ],
      );

      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
         VALUES ($1::uuid, 'product.policy_change', 'product', $2::uuid, $3::jsonb)
         RETURNING id::text`,
        [session.userId, input.itemId, JSON.stringify({ reason: input.reason })],
      );

      return { auditId: rows[0].id };
    });
  }
}
