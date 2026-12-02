import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { TransactionRunner } from "../../../core/database/transaction-runner";
import { businessTodayKey } from "../../../core/database/business-time";
import { ServerSession } from "../../../core/auth/session-context";
import {
  AuthorizationError,
  BusinessRuleError,
  NotFoundError,
} from "../../../core/errors/domain-error";
import { IdentityRepository } from "../../identity/infrastructure/identity.repository";
import { StockEngine } from "../../stock/domain/stock-engine";
import { StockRepository, roundN } from "../../stock/infrastructure/stock.repository";
import { AccountingService } from "../../accounting/services/accounting.service";
import { ProductionRepository } from "../infrastructure/production.repository";
import { ExpensesRepository } from "../../expenses/infrastructure/expenses.repository";
import {
  CreateProductionOrderDto,
  ReverseProductionOrderDto,
  SmartManufactureDto,
} from "../dto/production.dto";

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
      const orderNumber = await this.productionRepo.nextProductionOrderNumber(tx);

      const orderId = await this.productionRepo.insertProductionOrder(tx, {
        orderNumber,
        warehouseId: input.warehouseId,
        costCenterId: input.costCenterId ?? null,
        productionDate,
        notes: input.notes ?? null,
        createdBy: session.userId,
      });

      const batchSettings = await this.productionRepo.loadBatchSettings(tx);

      // ── 1. صرف المواد الخام واحتساب التكلفة الفعلية ──
      let totalMaterialCost = 0;
      let totalInputMass = 0;
      let inputMassComplete = true;
      const materialGroupTotals = new Map<string, number>();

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
        if (product.item_class === "RAW_MATERIAL") {
          if (mass === null) inputMassComplete = false;
          else totalInputMass = roundN(totalInputMass + mass, 6);
        }

        // فحص الرصيد المتاح قبل الصرف
        const beforeQty = await this.stockRepo.lockInventoryQty(tx, {
          productId: product.id,
          warehouseId: input.warehouseId,
          ownerType: "COMPANY",
          ownerId: null,
        });
        if (beforeQty < baseQty) {
          throw new BusinessRuleError(
            `رصيد المادة ${product.name_ar ?? product.id} غير كافٍ في المستودع: المطلوب ${baseQty.toFixed(3)} والمتاح ${beforeQty.toFixed(3)}`,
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
          inventoryAccountCode: product.inventory_account_code || "1311",
        });

        // إدارة دفعات المواد
        if (product.tracking === "BATCH") {
          let remaining = baseQty;
          if (mat.batch_id) {
            const batch = await this.productionRepo.findBatchForProduct(tx, {
              batchId: mat.batch_id,
              productId: product.id,
              warehouseId: input.warehouseId,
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
              warehouseId: input.warehouseId,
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
              throw new BusinessRuleError(
                `رصيد الدفعات الصالحة غير كافٍ للمادة ${product.name_ar}`,
              );
            }
          }
        }

        // خروج المادة من المخزون
        await this.stockEngine.postStockDelta(tx, {
          productId: product.id,
          warehouseId: input.warehouseId,
          ownerType: "COMPANY",
          ownerId: null,
          signedQty: -baseQty,
          unitCost: null,
          movementKind: "PRODUCTION",
          sourceType: "production_material",
          sourceId: materialId,
          note: `صرف خامات لأمر إنتاج ${orderNumber}`,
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
        let lineCost = movRows[0]?.total_cost ? Number(movRows[0].total_cost) : 0;
        let lineUnitCost = movRows[0]?.unit_cost ? Number(movRows[0].unit_cost) : 0;
        if (lineCost <= 0) {
          const fallbackUnit =
            (await this.stockRepo.productCostPrice(tx, product.id, input.warehouseId)) ?? 0;
          lineCost = roundN(fallbackUnit * baseQty, 2);
          lineUnitCost = fallbackUnit;
        }

        await this.productionRepo.updateMaterialCostAndMovement(
          tx,
          materialId,
          movRows[0]?.id ?? materialId,
          lineUnitCost,
          lineCost,
        );

        totalMaterialCost = roundN(totalMaterialCost + lineCost, 2);
        const invAccount = product.inventory_account_code || "1311";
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
            memo: `مواد مصروفة للتشغيلة ${orderNumber}`,
          },
        ];
        for (const [code, amount] of materialGroupTotals.entries()) {
          materialLines.push({
            account_code: code, // e.g. 1311 for RAW_MATERIAL, 1315 for PACKAGING
            credit: amount,
            memo: `صرف مخزون للتشغيلة ${orderNumber}`,
          });
        }
        await this.accountingService.createJournalEntryInner(tx, session, {
          memo: `صرف مواد لتشغيلة إنتاج ${orderNumber}`,
          entryDate: productionDate,
          sourceType: "production_material_issue",
          sourceId: orderId,
          isSystem: true,
          lines: materialLines,
        });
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

        // ملاحظة: جدول expense_entries يحمل المرجع في عمود reference (لا entry_number)،
        // ولا يحتوي عمود tax_amount على مستوى الرأس — الضريبة ملك للسطور فقط.
        const entryNumber = await this.expensesRepo.nextExpenseNumber(tx);
        const entryDate = businessTodayKey(); // تاريخ الترحيل الفعلي (date) بخلاف expense_date
        /*
         * الحالة POSTED تتطلب posting_date وposted_by وposted_at (قيد الجدول)، وكان
         * إغفالها يجعل الترحيل يفشل بخطأ عمود. status/source_kind/entry_type أنواع
         * تعداد، والقيمة النصية تُحوَّل صريحاً لتفادي خطأ التعيين النصي.
         */
        const { rows: entryRows } = await tx.query<{ id: string }>(
          `INSERT INTO public.expense_entries
             (reference, entry_type, status, source_kind, payee_type, expense_date, posting_date,
              cost_center_id, warehouse_id, description, note, total_amount, line_count, currency,
              created_by, posted_by, posted_at)
           VALUES ($1, 'DIRECT'::public.expense_entry_type, 'POSTED'::public.expense_status,
                   'MANUAL'::public.expense_source_kind, 'NONE'::public.expense_payee_type, $2::date, $3::date,
                   $4::uuid, $5::uuid, $6, $7, $8::numeric, 1, 'YER',
                   $9::uuid, $9::uuid, now())
           RETURNING id::text AS id`,
          [
            entryNumber,
            productionDate,
            entryDate,
            input.costCenterId ?? null,
            input.warehouseId,
            dc.description ?? `تكلفة تصنيع مباشرة لأمر ${orderNumber}`,
            dc.note ?? null,
            String(amount),
            session.userId,
          ],
        );
        const entryId = entryRows[0].id;

        // ملاحظة: جدول expense_lines يحمل الإجمالي في gross_amount (لا total_amount).
        const { rows: lineRows } = await tx.query<{ id: string }>(
          `INSERT INTO public.expense_lines
             (entry_id, line_no, category_id, description, quantity, unit_price, tax_rate, tax_amount, net_amount, gross_amount, cost_center_id)
           VALUES ($1::uuid, 1, $2::uuid, $3, 1, $4::numeric, 0, 0, $4::numeric, $4::numeric, $5::uuid)
           RETURNING id::text AS id`,
          [
            entryId,
            dc.category_id,
            dc.description ?? `تكلفة تصنيع مباشرة لأمر ${orderNumber}`,
            String(amount),
            input.costCenterId ?? (dc as { cost_center_id?: string | null }).cost_center_id ?? null,
          ],
        );

        /*
         * صرف التكلفة المباشرة من الخزينة/البنك لحظة تسجيلها: بدون ذلك يبقى سطر
         * 2221 «مصروفات مستحقة» دائماً بلا سداد، ولا يظهر أثر نقدي في الصندوق أو
         * البنك كما في شاشة المصروفات. المصدر يُحل من وسيلة الدفع الحقيقية.
         */
        const vesselAccountCode = await this.expensesRepo.resolveVesselAccountCode(tx, {
          paymentMethodId: dc.payment_method_id ?? null,
          bankAccountId: dc.bank_account_id ?? null,
          cashboxId: dc.cashbox_id ?? null,
        });
        await this.accountingService.createJournalEntryInner(tx, session, {
          memo: `صرف تكلفة إنتاج مباشرة لأمر ${orderNumber}`,
          entryDate: entryDate,
          sourceType: "production_direct_cost_payment",
          sourceId: entryId,
          isSystem: true,
          lines: [
            {
              account_code: "2221", // إقفال المصروف المستحق
              debit: amount,
              memo: `سداد تكلفة ${catRows[0].label} لأمر ${orderNumber}`,
            },
            {
              account_code: vesselAccountCode, // صندوق / بنك / محفظة / بطاقة
              credit: amount,
              memo: `صرف من ${vesselAccountCode}`,
            },
          ],
        });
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
          costCenterId: input.costCenterId ?? line.costCenterId,
          expenseAccountCode: line.accountCode,
          amount: lineCost,
          allocationBasis: (e.basis ?? "").trim() || "تحميل مباشر على التشغيلة",
          note: e.note ?? null,
          createdBy: session.userId,
        });

        // قيد رسملة المصروف: Dr 1312 (WIP) / Cr حساب المصروف (5251/5252/5253)
        const { entryId: allocJeId } = await this.accountingService.createJournalEntryInner(
          tx,
          session,
          {
            memo: `رسملة تكلفة إنتاج من المصروف ${line.entryReference ?? ""}`,
            entryDate: productionDate,
            sourceType: "production_expense_allocation",
            sourceId: allocationId,
            isSystem: true,
            lines: [
              {
                account_code: "1312",
                debit: lineCost,
                memo: `تحميل على تشغيلة ${orderNumber}`,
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
        totalConversionCost = roundN(totalConversionCost + lineCost, 2);
      }

      // ── 3. الفاقد (Losses) ──
      let normalLossMass = 0;
      let abnormalLossMass = 0;
      for (const l of input.losses ?? []) {
        let mass = roundN(Number(l.quantity), 6);
        if (l.mass_kg && l.mass_kg > 0) mass = roundN(l.mass_kg, 6);
        else if (l.product_id) {
          const lossProduct = await this.productionRepo.getProduct(tx, l.product_id);
          if (lossProduct) {
            const lossBase = await this.productionRepo.toBaseUnits(
              tx,
              lossProduct.id,
              l.quantity,
              null,
            );
            const lossM = await this.productionRepo.calculateMassKg(tx, lossProduct.id, lossBase);
            if (lossM && lossM > 0) mass = lossM;
          }
        }

        if (l.loss_type === "NORMAL") normalLossMass = roundN(normalLossMass + mass, 6);
        else abnormalLossMass = roundN(abnormalLossMass + mass, 6);

        await this.productionRepo.insertProductionLoss(tx, {
          orderId,
          lossType: l.loss_type,
          quantity: l.quantity,
          uomId: l.uom_id ?? null,
          massKg: mass,
          reason: l.reason,
        });
      }

      // ── 4. حساب تكلفة التشغيل الكلية وميزان الكتلة وتوزيع التكلفة على المخرجات ──
      const totalWip = roundN(totalMaterialCost + totalConversionCost, 2);
      if (totalWip <= 0) {
        throw new BusinessRuleError("لا يمكن إقفال تشغيلة بلا تكلفة مواد أو تحويل مسجلة");
      }

      let abnormalCost = 0;
      if (abnormalLossMass > 0 && totalInputMass > 0) {
        abnormalCost = roundN((totalWip * abnormalLossMass) / totalInputMass, 2);
      }

      const allocatableWip = roundN(totalWip - abnormalCost, 2);
      let remainingWip = allocatableWip;

      // تجهيز مخرجات الإنتاج وتحويل كمياتها وحساب أوزان التوزيع
      const preparedOutputs: Array<{
        product: NonNullable<Awaited<ReturnType<ProductionRepository["getProduct"]>>>;
        enteredQty: number;
        uomId: string | null;
        baseQty: number;
        massKg: number | null;
        factor: number;
        allocWeight: number;
        batchNumber: string | null;
        expiryDate: string | null;
      }> = [];

      let totalAllocationWeight = 0;
      let totalOutputMass = 0;
      let outputMassComplete = true;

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
        if (mass === null) outputMassComplete = false;
        else totalOutputMass = roundN(totalOutputMass + mass, 6);

        const unitValue =
          out.allocation_value_per_base && out.allocation_value_per_base > 0
            ? out.allocation_value_per_base
            : 1;
        const weight = roundN(baseQty * unitValue, 4);
        totalAllocationWeight = roundN(totalAllocationWeight + weight, 4);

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
          allocWeight: weight,
          batchNumber: batchNum,
          expiryDate: out.expiry_date ?? null,
        });
      }

      // ── 5. توزيع التكلفة وتوريد النواتج للمخزون ──
      let actualOutputTotal = 0;
      const outputGroupTotals = new Map<string, number>();

      for (let i = 0; i < preparedOutputs.length; i++) {
        const po = preparedOutputs[i];
        let allocated: number;
        if (preparedOutputs.length === 1 || i === preparedOutputs.length - 1) {
          allocated = remainingWip;
        } else if (totalAllocationWeight > 0) {
          allocated = roundN((allocatableWip * po.allocWeight) / totalAllocationWeight, 2);
        } else {
          allocated = roundN(allocatableWip / preparedOutputs.length, 2);
        }
        remainingWip = roundN(remainingWip - allocated, 2);
        const unitCost = po.baseQty > 0 ? roundN(allocated / po.baseQty, 4) : 0;

        const outputId = await this.productionRepo.insertProductionOutput(tx, {
          orderId,
          productId: po.product.id,
          enteredQuantity: po.enteredQty,
          uomId: po.uomId,
          baseUomId: po.product.base_uom_id ?? po.product.unit_id,
          uomConversionFactor: po.factor,
          baseQuantity: po.baseQty,
          massKg: po.massKg,
          allocationValuePerBase: po.allocWeight > 0 ? po.allocWeight / po.baseQty : 1,
          allocatedCost: allocated,
          unitCost,
          inventoryAccountCode: po.product.inventory_account_code || "1313",
          batchNumber: po.batchNumber,
          expiryDate: po.expiryDate,
        });

        // توريد الناتج التام للمخزون
        await this.stockEngine.postStockDelta(tx, {
          productId: po.product.id,
          warehouseId: input.warehouseId,
          ownerType: "COMPANY",
          ownerId: null,
          signedQty: po.baseQty,
          unitCost,
          movementKind: "RECEIPT",
          sourceType: "production_output",
          sourceId: outputId,
          note: `إنتاج تام من أمر إنتاج ${orderNumber}`,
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
            warehouseId: input.warehouseId,
            batchNumber: po.batchNumber,
            expiryDate: po.expiryDate,
            quantity: po.baseQty,
            unitCost,
            note: `ناتج تشغيلة ${orderNumber}`,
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
        const invCode = po.product.inventory_account_code || "1313";
        outputGroupTotals.set(
          invCode,
          roundN((outputGroupTotals.get(invCode) ?? 0) + allocated, 2),
        );
      }

      // ── 6. القيد المحاسبي الختامي: إقفال الإنتاج تحت التشغيل (WIP) والاعتراف بالمنتج التام ──
      const finalLines: Array<{
        account_code: string;
        debit?: number;
        credit?: number;
        memo: string;
      }> = [];

      for (const [code, amount] of outputGroupTotals.entries()) {
        finalLines.push({
          account_code: code, // 1313 للمنتج التام، 1314 للنواتج الثانوية
          debit: amount,
          memo: `استلام ناتج تشغيلة ${orderNumber}`,
        });
      }

      if (abnormalCost > 0) {
        finalLines.push({
          // 5921 «فاقد وتلف» — الحساب المخصص للفاقد غير الطبيعي في الدليل،
          // وليس 5911 «مصروفات متنوعة» (الدليل ينص على عدم دمج الفاقد بها).
          account_code: "5921",
          debit: abnormalCost,
          memo: `فاقد إنتاج غير طبيعي - ${orderNumber}`,
        });
      }

      const variance = roundN(totalWip - actualOutputTotal - abnormalCost, 2);
      if (variance > 0) {
        finalLines.push({
          account_code: "5911",
          debit: variance,
          memo: `فرق تقريب تكلفة استلام الإنتاج - ${orderNumber}`,
        });
      } else if (variance < 0) {
        finalLines.push({
          account_code: "5911",
          credit: Math.abs(variance),
          memo: `فرق تقريب تكلفة استلام الإنتاج - ${orderNumber}`,
        });
      }

      finalLines.push({
        account_code: "1312", // إقفال الإنتاج تحت التشغيل
        credit: totalWip,
        memo: `إقفال الإنتاج تحت التنفيذ - ${orderNumber}`,
      });

      await this.accountingService.createJournalEntryInner(tx, session, {
        memo: `إقفال تشغيلة إنتاج ${orderNumber}`,
        entryDate: productionDate,
        sourceType: "production_completion",
        sourceId: orderId,
        isSystem: true,
        lines: finalLines,
      });

      // تحديث حالة وسجل أمر الإنتاج
      await this.productionRepo.updateOrderPosted(tx, {
        orderId,
        materialCost: roundN(totalMaterialCost, 2),
        conversionCost: roundN(totalConversionCost, 2),
        totalCost: totalWip,
        outputCost: roundN(actualOutputTotal, 2),
        abnormalLossCost: abnormalCost,
        completedBy: session.userId,
      });

      return { orderId, orderNumber, totalCost: totalWip };
    });
  }

  async reverseProductionOrder(
    session: ServerSession,
    input: ReverseProductionOrderDto,
  ): Promise<{ ok: boolean }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertProductionRole(session, tx);

      const reason = (input.reason ?? "").trim();
      if (reason.length < 3) {
        throw new BusinessRuleError("سبب العكس مطلوب (٣ أحرف على الأقل) لتوثيق إلغاء أمر الإنتاج");
      }

      const order = await this.productionRepo.lockProductionOrder(tx, input.orderId);
      if (!order) throw new NotFoundError("production order", input.orderId);
      if (order.status !== "POSTED") {
        throw new BusinessRuleError(
          `لا يمكن عكس أمر إنتاج حالته الحالية: ${order.status} — العكس مسموح من الحالة POSTED فقط`,
        );
      }

      // 1. عكس حركات المخزون: إعادة المواد إلى المخزون وسحب المخرجات منه
      for (const mat of await this.productionRepo.loadOrderMaterials(tx, input.orderId)) {
        await this.stockEngine.postStockDelta(tx, {
          productId: mat.product_id,
          warehouseId: order.warehouse_id,
          ownerType: "COMPANY",
          ownerId: null,
          signedQty: Number(mat.quantity),
          unitCost: null,
          movementKind: "ADJUSTMENT",
          sourceType: "production_reversal",
          sourceId: input.orderId,
          note: `عكس أمر إنتاج ${order.order_number} — إعادة خامات`,
          actorId: session.userId,
          movementTypeLegacy: "adjustment",
        });
      }

      for (const out of await this.productionRepo.loadOrderOutputs(tx, input.orderId)) {
        await this.stockEngine.postStockDelta(tx, {
          productId: out.product_id,
          warehouseId: order.warehouse_id,
          ownerType: "COMPANY",
          ownerId: null,
          signedQty: -Number(out.quantity),
          unitCost: null,
          movementKind: "ADJUSTMENT",
          sourceType: "production_reversal",
          sourceId: input.orderId,
          note: `عكس أمر إنتاج ${order.order_number} — سحب إنتاج تام`,
          actorId: session.userId,
          movementTypeLegacy: "adjustment",
        });
      }

      // 2. عكس كافة القيود المحاسبية المرتبطة بالتشغيلة (المواد، المصروفات، الإقفال)
      const journalEntryIds = await this.productionRepo.findOrderJournalEntries(tx, input.orderId);
      for (const jeId of journalEntryIds) {
        await this.accountingService.reverseJournalEntryInner(tx, session, {
          entryId: jeId,
          reason: `عكس أمر إنتاج ${order.order_number}: ${reason}`,
        });
      }

      // 3. تحديث الحالة مع أعمدة التدقيق
      await this.productionRepo.reverseOrderAudit(tx, input.orderId, reason, session.userId);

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
            prod?.inventory_account_code || (prod?.item_class === "BY_PRODUCT" ? "1314" : "1313"),
        });
      }

      // قفل تكلفة القمح وقراءة التكلفة قبل الصرف
      const before = await this.stockRepo.lockCostLayer(tx, {
        productId: input.grainItemId,
        warehouseId: input.warehouseId,
        ownerType: "COMPANY",
        ownerId: null,
      });
      const grainAvgCost =
        before.qty > 0
          ? roundN(before.value / before.qty, 4)
          : ((await this.stockRepo.productCostPrice(tx, input.grainItemId, input.warehouseId)) ??
            0);
      const totalGrainCost = roundN(grainAvgCost * grainQtyBase, 2);

      // 1. صرف القمح (production_out)
      await this.stockEngine.postStockDelta(tx, {
        productId: input.grainItemId,
        warehouseId: input.warehouseId,
        ownerType: "COMPANY",
        ownerId: null,
        signedQty: -grainQtyBase,
        unitCost: null,
        movementKind: "PRODUCTION",
        sourceType: "smart_manufacture",
        sourceId: null,
        note: `تصنيع ذكي — صرف حبوب — ${input.notes ?? ""}`,
        actorId: session.userId,
        movementTypeLegacy: "production_out",
      });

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

      for (const o of outputsBase) {
        const share = o.qtyBase / totalOutQty;
        const lineCost = roundN(totalGrainCost * share, 2);
        o.cost = o.qtyBase > 0 ? roundN(lineCost / o.qtyBase, 4) : 0;

        await this.stockEngine.postStockDelta(tx, {
          productId: o.itemId,
          warehouseId: input.warehouseId,
          ownerType: "COMPANY",
          ownerId: null,
          signedQty: o.qtyBase,
          unitCost: o.cost,
          movementKind: "PRODUCTION",
          sourceType: "smart_manufacture",
          sourceId: null,
          note: `تصنيع ذكي — ناتج تام — ${input.notes ?? ""}`,
          actorId: session.userId,
          movementTypeLegacy: "production_in",
        });

        outputLinesForJournal.push({
          account_code: o.inventoryAccountCode,
          debit: lineCost,
          memo: "إنتاج تام من التصنيع الذكي",
        });
      }

      // 3. قيد محاسبي دقيق: Dr منتج تام (1313) ونواتج جانبية (1314) / Cr مخزون خامات القمح (1311)
      if (totalGrainCost > 0) {
        outputLinesForJournal.push({
          account_code: "1311", // مخزون مواد أولية (حبوب قمح)
          credit: totalGrainCost,
          memo: "صرف خامات للتصنيع الذكي",
        });

        await this.accountingService.createJournalEntryInner(tx, session, {
          memo: `تصنيع ذكي — ${input.notes ?? "بدون ملاحظات"}`,
          sourceType: "smart_manufacture",
          sourceId: null,
          isSystem: true,
          lines: outputLinesForJournal,
        });
      }

      return { ok: true, ref: `SM-${Date.now()}` };
    });
  }
}
