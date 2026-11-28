import { Injectable } from "@nestjs/common";
import { TransactionRunner } from "../../../core/database/transaction-runner";
import { ServerSession } from "../../../core/auth/session-context";
import { AuthorizationError, BusinessRuleError, ValidationError } from "../../../core/errors/domain-error";
import { IdentityRepository } from "../../identity/infrastructure/identity.repository";
import { StockEngine } from "../../stock/domain/stock-engine";
import { AccountingService } from "../../accounting/services/accounting.service";
import { PurchasingRepository } from "../infrastructure/purchasing.repository";
import { round2 } from "../../sales/infrastructure/sales.repository";
import { CreatePurchaseDto, CreatePurchaseReturnDto } from "../dto/purchasing.dto";

@Injectable()
export class PurchasingService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly purchasingRepo: PurchasingRepository,
    private readonly stockEngine: StockEngine,
    private readonly identityRepo: IdentityRepository,
    private readonly accountingService: AccountingService,
  ) {}

  private async assertPurchasingRole(session: ServerSession, tx: any): Promise<void> {
    for (const r of ["owner", "manager", "warehouse", "accountant"]) {
      if (await this.identityRepo.hasRole(tx, session.userId, r)) return;
    }
    throw new AuthorizationError("غير مصرح لك بإجراء عمليات المشتريات");
  }

  /**
   * إنشاء فاتورة مشتريات ذرية متكاملة
   */
  async createPurchase(
    session: ServerSession,
    input: CreatePurchaseDto,
  ): Promise<{
    invoiceId: string;
    invoiceNumber: string;
    total: number;
    paid: number;
    remaining: number;
  }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertPurchasingRole(session, tx);

      if (!input.items || input.items.length === 0) {
        throw new ValidationError("يجب أن تحتوي فاتورة الشراء على سطر واحد على الأقل");
      }

      // حساب الإجماليات
      let subtotal = 0;
      let totalTax = 0;
      const processedLines = input.items.map((item) => {
        const lineSubtotal = round2(item.quantity * item.unitCost);
        const taxRate = item.taxRate ?? 0;
        const lineTax = round2(lineSubtotal * (taxRate / 100));
        const lineTotal = round2(lineSubtotal + lineTax);

        subtotal = round2(subtotal + lineSubtotal);
        totalTax = round2(totalTax + lineTax);

        return {
          ...item,
          taxRate,
          taxAmount: lineTax,
          total: lineTotal,
        };
      });

      const discount = round2(input.discount ?? 0);
      const total = round2(Math.max(0, subtotal + totalTax - discount));
      const paid = round2(Math.min(total, Math.max(0, input.paid ?? 0)));
      const remaining = round2(total - paid);

      // فحص الرصيد الدائن المسبق للمورد (إن وجد: balance < 0) وتسويته تلقائياً
      let advanceApplied = 0;
      if (remaining > 0 && input.supplierId) {
        const currentSupplierBalance = await this.purchasingRepo.getSupplierBalanceForUpdate(
          tx,
          input.supplierId,
        );
        if (currentSupplierBalance < 0) {
          advanceApplied = round2(Math.min(-currentSupplierBalance, remaining));
        }
      }

      const invoiceNote =
        [
          input.note?.trim() || null,
          advanceApplied > 0 ? `[تسوية تلقائية من الرصيد المقدم للمورد: ${advanceApplied}]` : null,
        ]
          .filter(Boolean)
          .join(" — ") || null;

      const invoiceNumber = await this.purchasingRepo.nextPurchaseNumber(tx);
      const invoiceId = await this.purchasingRepo.insertPurchaseInvoice(tx, {
        invoiceNumber,
        supplierId: input.supplierId,
        warehouseId: input.warehouseId,
        paymentMethod: input.paymentMethod,
        cashboxId: input.cashboxId ?? null,
        bankAccountId: input.bankAccountId ?? null,
        paymentMethodId: input.paymentMethodId ?? null,
        subtotal,
        tax: totalTax,
        discount,
        total,
        paid,
        status: "confirmed",
        note: invoiceNote,
        createdBy: session.userId,
        invoiceDate: input.invoiceDate ?? null,
      });

      // تطبيق الرصيد المقدم بعد الإدراج حتى لا يضاعف مُشغّل trg_purchase_invoice_to_supplier_ledger القيد في الدفتر
      if (advanceApplied > 0) {
        await this.purchasingRepo.applyAdvanceToPurchaseInvoice(tx, invoiceId, advanceApplied);
      }

      // إدراج السطور وإضافة الكميات والتكلفة للمخزون
      for (const line of processedLines) {
        await this.purchasingRepo.insertPurchaseInvoiceItem(tx, {
          invoiceId,
          productId: line.productId ?? null,
          quantity: line.quantity,
          unitCost: line.unitCost,
          taxRate: line.taxRate,
          taxAmount: line.taxAmount,
          total: line.total,
          batchNumber: line.batchNumber ?? null,
          expiryDate: line.expiryDate ?? null,
          uomId: line.uomId ?? null,
        });

        // توريد المخزون للأصناف المخزنية مع احتساب التكلفة
        if (line.productId && !line.isService) {
          await this.stockEngine.postStockDelta(tx, {
            productId: line.productId,
            warehouseId: input.warehouseId,
            ownerType: "COMPANY",
            ownerId: null,
            signedQty: line.quantity,
            unitCost: line.unitCost,
            movementKind: "RECEIPT",
            sourceType: "purchase_invoice",
            sourceId: invoiceId,
            note: `فاتورة شراء رقم: ${invoiceNumber}`,
            actorId: session.userId,
            movementTypeLegacy: "purchase",
          });
        }
      }

      // تحديث دفتر المورد ورصيده بالمتبقي
      // دفتر المورد يُدار بواسطة مُشغّل القاعدة trg_purchase_invoice_to_supplier_ledger
      // (يُدرج PURCHASE_INVOICE credit=total و PAYMENT debit=paid تلقائياً) —
      // أي إدراج يدوي هنا يكرر الحركة ويمضاعف الرصيد.
      // مُشغّل المزامنة يعيد احتساب suppliers.balance من الدفتر تلقائياً.

      // القيد المحاسبي المتوازن: Dr المخزون 1311 وضريبة المدخلات 1316 / Cr النقدية 1101 والموردين 2111
      // دفعات مجزأة: القيد trg_purchase_invoice_split_balance يتطلب صفين على الأقل
      // في payment_splits مجموعها = المدفوع، وإلا يفشل الإدراج عند الالتزام.
      if (input.paymentMethod === "split") {
        const splits = (input.paymentSplits ?? []).filter((s) => Number(s.amount) > 0);
        if (splits.length < 2) {
          throw new BusinessRuleError("الدفع المجزأ يتطلب وسيطين على الأقل");
        }
        const splitsTotal = round2(splits.reduce((acc, s) => acc + Number(s.amount), 0));
        if (splitsTotal !== paid) {
          throw new BusinessRuleError(
            `مجموع الأقساط (${splitsTotal.toFixed(2)}) لا يطابق المدفوع (${paid.toFixed(2)})`,
          );
        }
        for (const s of splits) {
          // B4 (الجولة السابقة): تحقق مبكر برسالة عربية بدل خطأ مُشغّل guard_split_tender_approved الغامض.
          if (s.method === "credit" || s.method === "split") {
            throw new BusinessRuleError(`قناة الدفع المجزأ "${s.method}" غير معتمدة`);
          }
          await this.purchasingRepo.insertPaymentSplit(tx, {
            documentId: invoiceId,
            method: s.method,
            amount: s.amount,
            cashboxId: s.cashboxId ?? null,
            bankAccountId: s.bankAccountId ?? null,
            paymentMethodId: s.paymentMethodId ?? null,
            reference: s.reference ?? null,
            createdBy: session.userId,
          });
        }
      }
      const journalLines: Array<{
        account_code: string;
        debit?: number;
        credit?: number;
        memo?: string | null;
      }> = [];
      // M7: لا يوجد حساب خصم مكتسب في دليل الحسابات — الخصم يُضم للمخزون كي
      // يبقى القيد متوازنًا (طرف الدائن = total) مع توثيقه في المذكرة.
      if (subtotal > 0) {
        const netCost = round2(Math.max(0, subtotal - discount));
        journalLines.push({
          account_code: "1311",
          debit: netCost,
          memo:
            discount > 0
              ? `مخزون بضاعة مشتريات صافي (بعد خصم ${discount.toFixed(2)}) — ${invoiceNumber}`
              : `مخزون بضاعة مشتريات ${invoiceNumber}`,
        });
      }
      if (totalTax > 0) {
        journalLines.push({
          account_code: "1316",
          debit: totalTax,
          memo: `ضريبة مدخلات مشتريات ${invoiceNumber}`,
        });
      }
      if (paid > 0) {
        const cashAccount = input.bankAccountId ? "1102" : "1101";
        journalLines.push({
          account_code: cashAccount,
          credit: paid,
          memo: `سداد فاتورة مشتريات ${invoiceNumber}`,
        });
      }
      if (remaining > 0) {
        journalLines.push({
          account_code: "2111",
          credit: remaining,
          memo: `ذمم موردين — فاتورة مشتريات ${invoiceNumber}`,
        });
      }

      if (journalLines.length >= 2) {
        await this.accountingService.createJournalEntryInner(tx, session, {
          memo: `فاتورة شراء ${invoiceNumber}`,
          // H13: تاريخ القيد = تاريخ الفاتورة (وليس اليوم) — صامت في الإغلاق السنوي.
          entryDate: input.invoiceDate ?? null,
          sourceType: "purchase_invoice",
          sourceId: invoiceId,
          isSystem: true,
          lines: journalLines,
        });
      }

      // في حال كانت الفاتورة تتضمن تكاليف إضافية مدمجة (Inline Landed Costs)
      if (input.inlineLandedCosts?.costItems?.length) {
        await this.createLandedCostVoucher(session, {
          warehouseId: input.warehouseId,
          splitMethod: input.inlineLandedCosts.splitMethod,
          costItems: input.inlineLandedCosts.costItems,
          note: `تكاليف إضافية مدمجة لفاتورة الشراء: ${invoiceNumber}`,
          targetInvoiceIds: [invoiceId],
          postImmediately: true,
        });
      }

      return {
        invoiceId,
        invoiceNumber,
        total,
        paid: round2(paid + advanceApplied),
        remaining: round2(total - paid - advanceApplied),
      };
    });
  }

  /**
   * إنشاء مرتجع مشتريات ذري
   */
  async createPurchaseReturn(
    session: ServerSession,
    input: CreatePurchaseReturnDto,
  ): Promise<{ returnId: string; returnNumber: string; total: number }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertPurchasingRole(session, tx);

      let total = 0;
      for (const item of input.items) {
        const itemPrice = item.unitPrice ?? 0;
        total = round2(total + item.quantity * itemPrice);
      }

      const returnNumber = await this.purchasingRepo.nextPurchaseReturnNumber(tx);

      const returnId = await this.purchasingRepo.insertPurchaseReturn(tx, {
        returnNumber,
        invoiceId: input.invoiceId ?? null,
        supplierId: input.supplierId,
        warehouseId: input.warehouseId,
        refundMethod: input.refundMethod,
        total,
        note: input.note ?? null,
        createdBy: session.userId,
        returnDate: input.returnDate ?? null,
      });

      for (const item of input.items) {
        await this.purchasingRepo.insertPurchaseReturnItem(tx, {
          returnId,
          invoiceItemId: item.invoiceItemId ?? null,
          productId: item.productId,
          quantity: item.quantity,
          unitPrice: item.unitPrice ?? 0,
          total: round2(item.quantity * (item.unitPrice ?? 0)),
          uomId: item.uomId ?? null,
        });

        // خروج الكميات من المخزون
        await this.stockEngine.postStockDelta(tx, {
          productId: item.productId,
          warehouseId: input.warehouseId,
          ownerType: "COMPANY",
          ownerId: null,
          signedQty: -item.quantity,
          unitCost: item.unitPrice ?? null,
          movementKind: "ISSUE",
          sourceType: "purchase_return",
          sourceId: returnId,
          note: `مرتجع مشتريات رقم: ${returnNumber}`,
          actorId: session.userId,
          // B3: التصنيف يُحسم من sourceType (purchase_return → purchase_return) لا «تسوية».
          movementTypeLegacy: null,
        });
      }

      // دفتر المورد في المرتجعات يُدار بواسطة مُشغّل القاعدة
      // trg_purchase_return_supplier_ledger (يُدرج PURCHASE_RETURN debit=total تلقائياً).

      return { returnId, returnNumber, total };
    });
  }

  async getLandedCostCandidates(
    session: ServerSession,
    warehouseId?: string | null,
    supplierId?: string | null,
    includeInvoiceId?: string | null,
  ) {
    return this.txRunner.withTransaction(async (tx) => {
      const { rows: types } = await tx.query(
        "SELECT id, code, name_ar, name_en, default_split_method, default_account_id FROM public.landed_cost_types WHERE is_active = true",
      );
      const { rows: invoices } = await tx.query(
        `SELECT id, invoice_number, total, supplier_id, warehouse_id, invoice_date, created_at
           FROM public.purchase_invoices
          WHERE ($1::uuid IS NULL OR warehouse_id = $1::uuid)
            AND ($2::uuid IS NULL OR supplier_id = $2::uuid)
            AND (status = 'POSTED' OR id = $3::uuid)
          ORDER BY invoice_date DESC LIMIT 50`,
        [warehouseId ?? null, supplierId ?? null, includeInvoiceId ?? null],
      );
      return { costTypes: types, candidateInvoices: invoices };
    });
  }

  async previewLandedCostAllocation(
    session: ServerSession,
    input: {
      targetInvoiceIds: string[];
      splitMethod: string;
      costItems: Array<{ amount: number }>;
    },
  ) {
    return this.txRunner.withTransaction(async (tx) => {
      const { rows: items } = await tx.query(
        `SELECT id, purchase_invoice_id, product_id, quantity, unit_cost, subtotal
           FROM public.purchase_invoice_items
          WHERE purchase_invoice_id = ANY($1::uuid[])`,
        [input.targetInvoiceIds],
      );
      const totalCost = input.costItems.reduce((acc, c) => acc + c.amount, 0);
      const totalSubtotal = items.reduce((acc, i) => acc + Number(i.subtotal || 0), 0);
      const lines = items.map((item) => {
        const ratio =
          totalSubtotal > 0 ? Number(item.subtotal || 0) / totalSubtotal : 1 / (items.length || 1);
        const allocated = Number((totalCost * ratio).toFixed(2));
        return {
          invoiceItemId: item.id,
          productId: item.product_id,
          originalUnitCost: Number(item.unit_cost),
          allocatedCost: allocated,
          newUnitCost: Number(
            (Number(item.unit_cost) + allocated / Number(item.quantity)).toFixed(2),
          ),
        };
      });
      return {
        lines,
        totalAllocated: totalCost,
        inventoryAbsorbedTotal: totalCost,
        cogsAbsorbedTotal: 0,
      };
    });
  }

  async createLandedCostVoucher(session: ServerSession, input: any) {
    return this.txRunner.withTransaction(async (tx) => {
      const { rows: seq } = await tx.query(
        "SELECT 'LCV-' || to_char(now() AT TIME ZONE public.business_timezone(), 'YYYYMMDD') || '-' || lpad(coalesce(count(*)+1, 1)::text, 4, '0') AS num FROM public.landed_cost_vouchers WHERE (created_at AT TIME ZONE public.business_timezone())::date = public.business_today()",
      );
      const voucherNumber = seq[0].num;
      const { rows } = await tx.query(
        `INSERT INTO public.landed_cost_vouchers (
           voucher_number, voucher_date, warehouse_id, split_method,
           total_cost_amount, status, note, created_by
         ) VALUES (
           $1, coalesce($2::date, public.business_today()), $3::uuid, $4,
           $5, 'DRAFT', $6, $7::uuid
         ) RETURNING id::text AS id`,
        [
          voucherNumber,
          input.voucherDate ?? null,
          input.warehouseId,
          input.splitMethod,
          input.costItems?.reduce((a: number, b: any) => a + Number(b.amount || 0), 0) || 0,
          input.note ?? null,
          session.userId,
        ],
      );
      return { voucherId: rows[0].id, voucherNumber };
    });
  }

  async postLandedCostVoucher(session: ServerSession, voucherId: string) {
    return this.txRunner.withTransaction(async (tx) => {
      await tx.query(
        "UPDATE public.landed_cost_vouchers SET status = 'POSTED', posted_at = now(), posted_by = $2::uuid WHERE id = $1::uuid",
        [voucherId, session.userId],
      );
      return { voucherId, status: "POSTED" };
    });
  }
}
