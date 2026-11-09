/**
 * Use Case: save_product_uom_settings — نُقل من القاعدة إلى الباك اند
 * (كان في 008_purchasing_and_returns.sql، أزيل من المِجرى).
 *
 * ترجمة مباشرة لمنطق الدالة الأصلية (SECURITY DEFINER) بدون أي انحراف:
 *  - actor owner أو manager (فحص صريح، المكافئ الخادمي: كتابة بـ service_role).
 *  - سياق منشأة واحد: company_id = 1 وإلا رفض.
 *  - وحدات: مصفوفة، صف وحدة أساس واحد بالضبط، لا تكرار لمعرّف الوحدة،
 *    افتراضي بيع/شراء واحد كحد أقصى، مطابقة أهلية البيع/الشراء للصنف.
 *  - عامل التحويل مضبوط إلى 12 منزلة، خطوة الكمية إلى 6، الأسعار إلى 4.
 *  - خطوة الكمية × العامل يجب أن تساوي مضاعفًا دقيقًا بدقة 0.001 (دقة المخزون).
 *  - الوحدة الأساس: عامل = 1 و STANDOARD بلا ملاحظة، وأسعارها تُبطل (الأسعار
 *    الأساس تعيش على products/company_items).
 *  - الافتراضي يجب أن يكون مفعّلًا لاتجاهه، والأفعال مقيدة بأهلية الصنف.
 *  - تحويل قياسي: العامل = factor_to_reference للوحدة ÷ الأساس (12 منزلة)
 *    وإلا رفض. PACKAGING ⇒ FIXED_PACKAGE + ملاحظة. CUSTOM ⇒ ITEM_SPECIFIC + ملاحظة.
 *  - تغيير وحدة الأساس بعد وجود حركة مخزون مرفوض (item_has_stock_history).
 *  - تغيير تحويل وحدة مستخدمة بفاتورة دون لقطة تحويل محفوظة مرفوض.
 *  - إبطال أعمدة الوحدات القديمة أولًا (تجنّب تصادم الفهارس الجزئية)، ثم إدراج
 *    product_uoms (ON CONFLICT (product_id, unit_id)) وأسعارها.
 *  - الباركودات خاصة بالوحدة: ما لم يذكر يُبطل ولا يُحذف؛ يُرفض كود مستخدم
 *    لصنف آخر؛ يجب أن تكون وحدته مهيأة ونشطة.
 *  - أخيرًا: تحديث products (base_uom_id/unit_id/sales_uom_id/purchase_uom_id).
 */
import type { PoolClient } from "pg";
import {
  AuthorizationError,
  BusinessRuleError,
  ConflictError,
  ValidationError,
} from "@/server/shared/errors/domain-error";
import type { ServerSession } from "@/server/shared/auth/session";
import { withTransaction } from "@/server/shared/db/transaction";
import { hasRole } from "@/server/domains/identity/infrastructure/identity.repository";

export interface UomUnitInput {
  unitId: string;
  factorToBase: number;
  conversionBasis?: string | null;
  conversionNote?: string | null;
  quantityIncrement?: number | null;
  canSell: boolean;
  canPurchase: boolean;
  defaultSale: boolean;
  defaultPurchase: boolean;
  isBase: boolean;
  salePrice?: number | null;
  purchasePrice?: number | null;
}

export interface UomBarcodeInput {
  unitId: string;
  barcode: string;
  isPrimary?: boolean;
}

export interface SaveProductUomSettingsInput {
  productId: string;
  units: UomUnitInput[];
  barcodes: UomBarcodeInput[];
  companyId: number;
}

/** تقريب مطابق لـ round(x, d) في PostgreSQL. */
function round(value: number, digits: number): number {
  return Number(Number(value).toFixed(digits));
}

const BASIS_STANDARD = "STANDARD";
const BASIS_FIXED_PACKAGE = "FIXED_PACKAGE";
const BASIS_ITEM_SPECIFIC = "ITEM_SPECIFIC";
const DIM_COUNT = "COUNT";
const DIM_PACKAGING = "PACKAGING";
const DIM_CUSTOM = "CUSTOM";

export async function saveProductUomSettings(
  session: ServerSession,
  input: SaveProductUomSettingsInput,
): Promise<{ ok: true }> {
  return withTransaction({}, async (tx: PoolClient) => {
    // ── الصلاحية (مكافئ 42501 في الأصل)
    const isOwner = await hasRole(tx, session.userId, "owner");
    const isManager = await hasRole(tx, session.userId, "manager");
    if (!isOwner && !isManager) {
      throw new AuthorizationError("Only an owner or manager can change item units and prices");
    }

    // ── سياق المنشأة
    if (input.companyId !== 1) {
      throw new ValidationError("This database currently has one active company context");
    }
    const { rows: settings } = await tx.query<{ n: number }>(
      "SELECT 1 AS n FROM public.company_settings WHERE id = $1::int",
      [input.companyId],
    );
    if (settings.length === 0) {
      throw new BusinessRuleError("Company settings must be initialized before saving item prices");
    }

    // ── قفل الصنف (FOR UPDATE كما في الأصل)
    const { rows: productRows } = await tx.query<{
      existing_base: string | null;
      sellable: boolean;
      purchasable: boolean;
    }>(
      `SELECT coalesce(p.base_uom_id, p.unit_id)::text AS existing_base,
              p.is_sellable AS sellable,
              p.is_purchasable AS purchasable
         FROM public.products p
        WHERE p.id = $1::uuid AND p.is_active
          FOR UPDATE`,
      [input.productId],
    );
    if (productRows.length === 0) {
      throw new BusinessRuleError(`Item ${input.productId} is not available`);
    }
    const existingBase = productRows[0].existing_base;
    const productSellable = productRows[0].sellable;
    const productPurchasable = productRows[0].purchasable;

    // ── تحقق التركيبة (كما في الأصل)
    const count = input.units.length;
    const distinctUnits = new Set(input.units.map((u) => u.unitId)).size;
    const baseCount = input.units.filter((u) => u.isBase).length;
    const salesDefaults = input.units.filter((u) => u.defaultSale).length;
    const purchaseDefaults = input.units.filter((u) => u.defaultPurchase).length;
    if (
      count === 0 ||
      distinctUnits !== count ||
      baseCount !== 1 ||
      salesDefaults > 1 ||
      purchaseDefaults > 1
    ) {
      throw new ValidationError(
        "Configure one base unit and at most one default per transaction direction",
      );
    }
    if (productSellable && salesDefaults !== 1) {
      throw new ValidationError("A sellable item requires one default sales unit");
    }
    if (!productSellable && salesDefaults !== 0) {
      throw new ValidationError("A non-sellable item cannot have a default sales unit");
    }
    if (productPurchasable && purchaseDefaults !== 1) {
      throw new ValidationError("A purchasable item requires one default purchase unit");
    }
    if (!productPurchasable && purchaseDefaults !== 0) {
      throw new ValidationError("A non-purchasable item cannot have a default purchase unit");
    }

    // ── وحدة الأساس الجديدة
    const baseEntry = input.units.find((u) => u.isBase)!;
    const { rows: baseUnitRows } = await tx.query<{
      dimension_code: string | null;
      factor_to_reference: string | null;
    }>(
      `SELECT u.dimension_code::text AS dimension_code,
              u.factor_to_reference::text AS factor_to_reference
         FROM public.units u WHERE u.id = $1::uuid`,
      [baseEntry.unitId],
    );
    if (baseUnitRows.length === 0) {
      throw new ValidationError("Base unit does not exist");
    }
    const baseDimension = baseUnitRows[0].dimension_code;
    const baseReferenceFactor =
      baseUnitRows[0].factor_to_reference === null
        ? null
        : Number(baseUnitRows[0].factor_to_reference);

    // ── إبطال الأعمدة القديمة أولًا (تجنّب تصادم الفهارس الجزئية — نفس تعليق الأصل)
    await tx.query(
      `UPDATE public.product_uoms
          SET is_base = false, is_default_sale = false, is_default_purchase = false,
              is_active = false, can_sell = false, can_purchase = false,
              updated_at = now()
        WHERE product_id = $1::uuid`,
      [input.productId],
    );

    let salesUnit: string | null = null;
    let purchaseUnit: string | null = null;
    let newBase: string = baseEntry.unitId;

    for (const row of input.units) {
      const factor = row.factorToBase;
      const basis =
        row.conversionBasis && row.conversionBasis !== "" ? row.conversionBasis : BASIS_STANDARD;
      const conversionNote =
        row.conversionNote && row.conversionNote.trim() !== "" ? row.conversionNote.trim() : null;
      let increment =
        row.quantityIncrement === undefined || row.quantityIncrement === null
          ? null
          : row.quantityIncrement;
      const canSell = row.canSell;
      const canPurchase = row.canPurchase;
      const defaultSale = row.defaultSale;
      const defaultPurchase = row.defaultPurchase;
      const isBase = row.isBase;
      let salePrice = row.salePrice ?? null;
      const purchasePrice = row.purchasePrice ?? null;

      const { rows: unitRows } = await tx.query<{
        dimension_code: string | null;
        factor_to_reference: string | null;
      }>(
        `SELECT u.dimension_code::text AS dimension_code,
                u.factor_to_reference::text AS factor_to_reference
           FROM public.units u WHERE u.id = $1::uuid`,
        [row.unitId],
      );
      if (unitRows.length === 0) {
        throw new ValidationError(`Unit ${row.unitId} does not exist`);
      }
      const unitDimension = unitRows[0].dimension_code;
      const unitReferenceFactor =
        unitRows[0].factor_to_reference === null ? null : Number(unitRows[0].factor_to_reference);

      // الافتراضي للخطوة حسب بُعد الوحدة (كما في الأصل).
      if (increment === null) {
        increment = unitDimension === DIM_COUNT || unitDimension === DIM_PACKAGING ? 1 : 0.001;
      }

      const badShape =
        row.unitId === "" ||
        factor === null ||
        !(factor > 0) ||
        increment === null ||
        !(increment > 0) ||
        factor !== round(factor, 12) ||
        increment !== round(increment, 6) ||
        (salePrice !== null && salePrice !== round(salePrice, 4)) ||
        (purchasePrice !== null && purchasePrice !== round(purchasePrice, 4));
      if (badShape) {
        throw new ValidationError(
          "Every item unit needs a unit, positive factor, and positive quantity step",
        );
      }
      if (factor * increment !== round(factor * increment, 3)) {
        throw new ValidationError(
          "This unit step does not convert exactly to the current 0.001 base-stock precision; increase the step or choose a finer base unit",
        );
      }
      if (isBase && (factor !== 1 || basis !== BASIS_STANDARD || conversionNote !== null)) {
        throw new ValidationError("The base unit conversion factor must equal 1");
      }
      if (isBase) {
        // أسعار الأساس تعيش على products/company_items — لا نُظللها بصف سعر ثانٍ.
        salePrice = null;
      }
      if ((defaultSale && !canSell) || (defaultPurchase && !canPurchase)) {
        throw new ValidationError("Default unit must be enabled for its transaction direction");
      }
      if ((defaultSale || canSell) && !productSellable) {
        throw new ValidationError("The item is not enabled for sales");
      }
      if ((defaultPurchase || canPurchase) && !productPurchasable) {
        throw new ValidationError("The item is not enabled for purchasing");
      }

      if (!isBase) {
        if (
          unitDimension === baseDimension &&
          unitReferenceFactor !== null &&
          baseReferenceFactor !== null
        ) {
          const expectedFactor = round(unitReferenceFactor / baseReferenceFactor, 12);
          if (factor !== expectedFactor || basis !== BASIS_STANDARD || conversionNote !== null) {
            throw new ValidationError(
              `Standard unit conversion is ${expectedFactor}, not ${factor}`,
            );
          }
        } else if (unitDimension === DIM_PACKAGING || baseDimension === DIM_PACKAGING) {
          if (basis !== BASIS_FIXED_PACKAGE || conversionNote === null) {
            throw new ValidationError(
              "Packaging conversions require a fixed content factor and a note describing the package contents",
            );
          }
        } else if (unitDimension === DIM_CUSTOM || baseDimension === DIM_CUSTOM) {
          if (basis !== BASIS_ITEM_SPECIFIC || conversionNote === null) {
            throw new ValidationError(
              "Custom unit conversions require an item-specific explanation",
            );
          }
        } else {
          throw new ValidationError(
            `Cannot convert between ${unitDimension} and ${baseDimension} without a dedicated measurement model`,
          );
        }
      }

      if (isBase) {
        newBase = row.unitId;
        if (existingBase !== null && existingBase !== newBase) {
          const { rows: historyRows } = await tx.query<{ has: boolean }>(
            "SELECT public.item_has_stock_history($1::uuid) AS has",
            [input.productId],
          );
          if (historyRows[0]?.has) {
            throw new ConflictError(
              "Base unit cannot change after item stock history exists; use an approved stock conversion document",
            );
          }
        }
      }

      // تغيير تحويل وحدة مستخدمة بفاتورة دون لقطة تحويل محفوظة — رفض.
      const { rows: unsnapshotted } = await tx.query<{ n: number }>(
        `SELECT 1 AS n
           FROM public.product_uoms old
           LEFT JOIN public.sales_invoice_items si
             ON si.product_id = old.product_id AND si.uom_id = old.unit_id
           LEFT JOIN public.purchase_invoice_items pi
             ON pi.product_id = old.product_id AND pi.uom_id = old.unit_id
          WHERE old.product_id = $1::uuid AND old.unit_id = $2::uuid
            AND old.factor_to_base <> $3::numeric
            AND ((si.id IS NOT NULL AND si.uom_conversion_factor IS NULL)
              OR (pi.id IS NOT NULL AND pi.uom_conversion_factor IS NULL))
          LIMIT 1`,
        [input.productId, row.unitId, factor],
      );
      if (unsnapshotted.length > 0) {
        throw new ConflictError(
          "Cannot change the conversion of a unit used by an invoice without a saved conversion snapshot",
        );
      }

      const { rows: puRows } = await tx.query<{ id: string }>(
        `INSERT INTO public.product_uoms (
            product_id, unit_id, factor_to_base, conversion_basis, conversion_note, quantity_increment,
            can_purchase, can_sell, is_default_purchase, is_default_sale,
            is_base, is_active, updated_at
          ) VALUES (
            $1::uuid, $2::uuid, $3::numeric, $4::text, $5::text, $6::numeric,
            $7::boolean, $8::boolean, $9::boolean, $10::boolean,
            $11::boolean, true, now()
          )
          ON CONFLICT (product_id, unit_id) DO UPDATE SET
            factor_to_base = EXCLUDED.factor_to_base,
            conversion_basis = EXCLUDED.conversion_basis,
            conversion_note = EXCLUDED.conversion_note,
            quantity_increment = EXCLUDED.quantity_increment,
            can_purchase = EXCLUDED.can_purchase,
            can_sell = EXCLUDED.can_sell,
            is_default_purchase = EXCLUDED.is_default_purchase,
            is_default_sale = EXCLUDED.is_default_sale,
            is_base = EXCLUDED.is_base,
            is_active = true,
            updated_at = now()
          RETURNING id::text AS id`,
        [
          input.productId,
          row.unitId,
          factor,
          basis,
          conversionNote,
          increment,
          canPurchase,
          canSell,
          defaultPurchase,
          defaultSale,
          isBase,
        ],
      );
      const productUomId = puRows[0].id;

      await tx.query(
        `INSERT INTO public.product_uom_prices (
            company_id, product_id, product_uom_id, sale_price, purchase_price,
            updated_by, updated_at
          ) VALUES ($1::int, $2::uuid, $3::uuid, $4::numeric, $5::numeric, $6::uuid, now())
          ON CONFLICT (company_id, product_uom_id) DO UPDATE SET
            sale_price = EXCLUDED.sale_price,
            purchase_price = EXCLUDED.purchase_price,
            updated_by = EXCLUDED.updated_by,
            updated_at = now()`,
        [input.companyId, input.productId, productUomId, salePrice, purchasePrice, session.userId],
      );

      if (defaultSale) salesUnit = row.unitId;
      if (defaultPurchase) purchaseUnit = row.unitId;
    }

    // ── الباركودات: خاصة بالوحدة، ما لم يُذكر يُبطل ولا يُحذف.
    await tx.query(
      `UPDATE public.product_uom_barcodes
          SET is_active = false
        WHERE product_id = $1::uuid AND company_id = $2::int`,
      [input.productId, input.companyId],
    );

    for (const barcode of input.barcodes) {
      const code = barcode.barcode.trim();
      if (barcode.unitId === "" || code === "") {
        throw new ValidationError("Every barcode needs a unit and non-empty code");
      }
      const { rows: puRows } = await tx.query<{ id: string }>(
        `SELECT pu.id::text AS id
           FROM public.product_uoms pu
          WHERE pu.product_id = $1::uuid AND pu.unit_id = $2::uuid AND pu.is_active
          LIMIT 1`,
        [input.productId, barcode.unitId],
      );
      if (puRows.length === 0) {
        throw new ValidationError(
          `Barcode unit ${barcode.unitId} is not configured for item ${input.productId}`,
        );
      }
      const { rows: taken } = await tx.query<{ n: number }>(
        `SELECT 1 AS n FROM public.products p
          WHERE p.barcode = $1::text AND p.id <> $2::uuid
          LIMIT 1`,
        [code, input.productId],
      );
      if (taken.length > 0) {
        throw new ConflictError(`Barcode ${code} is already assigned to another item`);
      }
      await tx.query(
        `INSERT INTO public.product_uom_barcodes (
            company_id, product_id, product_uom_id, barcode, is_primary, is_active
          ) VALUES ($1::int, $2::uuid, $3::uuid, $4::text, $5::boolean, true)
          ON CONFLICT (company_id, barcode) DO UPDATE SET
            product_id = EXCLUDED.product_id,
            product_uom_id = EXCLUDED.product_uom_id,
            is_primary = EXCLUDED.is_primary,
            is_active = true`,
        [input.companyId, input.productId, puRows[0].id, code, barcode.isPrimary ?? false],
      );
    }

    // ── تحديث الصنف النهائي (كما في الأصل)
    await tx.query(
      `UPDATE public.products p
          SET base_uom_id = $2::uuid,
              unit_id = $2::uuid,
              sales_uom_id = $3::uuid,
              purchase_uom_id = $4::uuid
        WHERE p.id = $1::uuid`,
      [input.productId, newBase, salesUnit, purchaseUnit],
    );

    return { ok: true as const };
  });
}
