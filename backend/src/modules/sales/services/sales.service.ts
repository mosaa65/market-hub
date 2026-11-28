import { Injectable } from "@nestjs/common";
import { TransactionRunner } from "../../../core/database/transaction-runner";
import { ServerSession } from "../../../core/auth/session-context";
import { AuthorizationError, BusinessRuleError, ValidationError } from "../../../core/errors/domain-error";
import { IdentityRepository } from "../../identity/infrastructure/identity.repository";
import { StockEngine } from "../../stock/domain/stock-engine";
import { AccountingService } from "../../accounting/services/accounting.service";
import { CacheService } from "../../../core/cache/cache.service";
import { SalesRepository, round2 } from "../infrastructure/sales.repository";
import { CreateSaleDto, CreateSalesReturnDto, AdjustLoyaltyDto } from "../dto/sales.dto";

@Injectable()
export class SalesService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly salesRepo: SalesRepository,
    private readonly stockEngine: StockEngine,
    private readonly identityRepo: IdentityRepository,
    private readonly accountingService: AccountingService,
    private readonly cacheService: CacheService,
  ) {}

  private async assertSalesRole(session: ServerSession, tx: any): Promise<void> {
    const isOwner = await this.identityRepo.hasRole(tx, session.userId, "owner");
    const isManager = await this.identityRepo.hasRole(tx, session.userId, "manager");
    const isCashier = await this.identityRepo.hasRole(tx, session.userId, "cashier");
    if (!isOwner && !isManager && !isCashier) {
      throw new AuthorizationError("غير مصرح لك بإنشاء فواتير المبيعات");
    }
  }

  /**
   * إنشاء فاتورة بيع ذرية متكاملة
   */
  async createSale(
    session: ServerSession,
    input: CreateSaleDto,
  ): Promise<{
    invoiceId: string;
    invoiceNumber: string;
    total: number;
    paid: number;
    remaining: number;
  }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertSalesRole(session, tx);

      if (!input.items || input.items.length === 0) {
        throw new ValidationError("يجب أن تحتوي الفاتورة على سطر واحد على الأقل");
      }

      // حساب الإجماليات
      let subtotal = 0;
      let totalTax = 0;
      const processedLines = input.items.map((item) => {
        const lineSubtotal = round2(item.quantity * item.unitPrice);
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
      const cashPaid = round2(Math.min(total, Math.max(0, input.paid ?? total)));
      const remainingBeforeCredit = round2(total - cashPaid);

      // فحص حد الائتمان إذا كان هناك متبقٍ آجل
      // عقد القاعدة (reject_paid_credit_sale_creation): فاتورة بائتمان لا تقبل مبلغًا مدفوعًا.
      if (input.paymentMethod === "credit" && cashPaid > 0) {
        throw new BusinessRuleError(
          "فاتورة مبيعات بائتمان لا تقبل مبلغًا مدفوعًا — اترك المبلغ صفرًا أو اختر وسيلة دفع فعلية",
        );
      }

      // B4: فحص مبكر للدفع المجزأ — العقد يسمح فقط بطرق الصرف الفعلية،
      // ويُطلب صفان+ مجموعها = المدفوع (مطابق لـ guard_split_tender_approved و trg_split_balance).
      if (input.paymentMethod === "split") {
        const splits = (input.paymentSplits ?? []).filter((s) => Number(s.amount) > 0);
        if (splits.length < 2) {
          throw new BusinessRuleError("الدفع المجزأ يتطلب وسيطين على الأقل");
        }
        const splitsTotal = round2(splits.reduce((acc, s) => acc + Number(s.amount), 0));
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

      let advanceApplied = 0;
      let effectivePaid = cashPaid;
      let finalRemaining = remainingBeforeCredit;

      if (remainingBeforeCredit > 0) {
        if (!input.customerId) {
          throw new BusinessRuleError("يجب تحديد عميل للفواتير الآجلة أو التي تحوي متبقياً");
        }
        await this.salesRepo.customerBalanceLock(tx, input.customerId);
        const { allowed, currentBalance, creditLimit } =
          await this.salesRepo.customerCreditLimitAllows(
            tx,
            input.customerId,
            remainingBeforeCredit,
          );
        if (!allowed) {
          throw new BusinessRuleError(
            `تجاوز حد الائتمان للعميل: الرصيد الحالي (${currentBalance}) + المتبقي (${remainingBeforeCredit}) يتجاوز الحد (${creditLimit})`,
          );
        }

        // تسوية الرصيد الدائن المسبق للعميل تلقائياً عند البيع بالآجل
        if (currentBalance < 0) {
          const availableCredit = round2(-currentBalance);
          advanceApplied = round2(Math.min(availableCredit, remainingBeforeCredit));
          effectivePaid = round2(cashPaid + advanceApplied);
          finalRemaining = round2(total - effectivePaid);
        }
      }

      const invoiceNote =
        [
          input.note?.trim() || null,
          advanceApplied > 0 ? `[تسوية تلقائية من الرصيد الدائن: ${advanceApplied}]` : null,
        ]
          .filter(Boolean)
          .join(" — ") || null;

      const invoiceNumber = await this.salesRepo.nextInvoiceNumber(tx);
      const invoiceId = await this.salesRepo.insertSalesInvoice(tx, {
        invoiceNumber,
        customerId: input.customerId ?? null,
        warehouseId: input.warehouseId,
        paymentMethod: input.paymentMethod,
        cashboxId: input.cashboxId ?? null,
        bankAccountId: input.bankAccountId ?? null,
        paymentMethodId: input.paymentMethodId ?? null,
        subtotal,
        tax: totalTax,
        discount,
        total,
        paid: effectivePaid,
        status: "confirmed",
        note: invoiceNote,
        createdBy: session.userId,
        saleDate: input.saleDate ?? null,
      });

      // إدراج السطور مع تحليل عقد السطر من القاعدة، وخصم المخزون للأصناف المخزنية فقط
      for (const line of processedLines) {
        const resolved = line.productId
          ? await this.salesRepo.resolveSaleLine(tx, {
              productId: line.productId,
              quantity: line.quantity,
              isService: line.isService ?? false,
              name: line.name ?? null,
            })
          : null;
        const lineType = resolved?.lineType ?? "AD_HOC_SERVICE";
        const stockEffect = resolved?.stockEffect ?? "NONE";
        const affectsStock = stockEffect === "STOCK_ISSUE" || stockEffect === "STOCK_RECEIPT";

        await this.salesRepo.insertSalesInvoiceItem(tx, {
          invoiceId,
          productId: line.productId ?? null,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          taxRate: line.taxRate,
          taxAmount: line.taxAmount,
          total: line.total,
          batchId: line.batchId ?? null,
          batchNumber: line.batchNumber ?? null,
          uomId: line.uomId ?? null,
          lineType,
          stockEffect,
        });

        // خصم المخزون فقط عندما تحسم القاعدة أن السطر يُخرج مخزونًا فعليًا
        if (line.productId && affectsStock) {
          await this.stockEngine.postStockDelta(tx, {
            productId: line.productId,
            warehouseId: input.warehouseId,
            ownerType: "COMPANY",
            ownerId: null,
            signedQty: -line.quantity,
            unitCost: null,
            movementKind: "ISSUE",
            sourceType: "sales_invoice",
            sourceId: invoiceId,
            note: `فاتورة بيع رقم: ${invoiceNumber}`,
            actorId: session.userId,
            movementTypeLegacy: "sale",
          });
        }
      }

      // تسجيل حركة دفتر العميل للمتبقي قبل خصم الرصيد الدائن (لأن الرصيد الدائن مسجل مسبقاً كدائن)
      if (input.customerId && remainingBeforeCredit > 0) {
        await this.salesRepo.insertCustomerLedgerEntry(tx, {
          customerId: input.customerId,
          entryType: "INVOICE",
          amount: remainingBeforeCredit,
          referenceId: invoiceId,
          referenceType: "sales_invoice",
          notes:
            advanceApplied > 0
              ? `فاتورة بيع رقم: ${invoiceNumber} (مُسوى جزئياً من رصيد دائن: ${advanceApplied})`
              : `فاتورة بيع آجل رقم: ${invoiceNumber}`,
          createdAt: input.saleDate ?? null,
        });
        await this.salesRepo.recalculateCustomerBalance(tx, input.customerId);
        this.cacheService.delete("catalog:customers");
      }

      // تسجيل المدفوعات المجزأة إن وُجدت
      if (input.paymentSplits && input.paymentSplits.length > 0 && input.customerId) {
        for (const split of input.paymentSplits) {
          await this.salesRepo.insertCustomerPaymentSplit(tx, {
            customerId: input.customerId,
            invoiceId,
            paymentMethod: split.method,
            paymentMethodId: split.paymentMethodId ?? null,
            cashboxId: split.cashboxId ?? null,
            bankAccountId: split.bankAccountId ?? null,
            amount: split.amount,
            reference: split.reference ?? null,
            createdBy: session.userId,
          });
        }
      }

      // القيد المحاسبي المتوازن لمبيعات الفاتورة
      const journalLines: Array<{
        account_code: string;
        debit?: number;
        credit?: number;
        memo?: string | null;
      }> = [];
      // 1. الطرف المدين: النقدية المحصلة فعلياً أو الذمم (الآجل)
      if (cashPaid > 0) {
        journalLines.push({
          account_code: "1101",
          debit: cashPaid,
          memo: `تحصيل فاتورة مبيعات ${invoiceNumber}`,
        });
      }
      if (remainingBeforeCredit > 0) {
        journalLines.push({
          account_code: "1211",
          debit: remainingBeforeCredit,
          memo: `ذمم عملاء — فاتورة ${invoiceNumber}`,
        });
      }
      // 2. الطرف الدائن: إيراد المبيعات الصافي (بعد الخصم) وضريبة القيمة المضافة.
      // M6: لا يوجد حساب خصومات في دليل الحسابات — الخصم يُضم للإيراد كي يبقى
      // القيد متوازنًا (بطرف المدين = total) مع توثيقه في المذكرة.
      if (subtotal > 0) {
        const netRevenue = round2(subtotal - discount);
        if (netRevenue > 0) {
          journalLines.push({
            account_code: "4111",
            credit: netRevenue,
            memo:
              discount > 0
                ? `إيراد مبيعات صافي (بعد خصم ${discount.toFixed(2)}) — ${invoiceNumber}`
                : `إيراد مبيعات فاتورة ${invoiceNumber}`,
          });
        }
      }
      if (totalTax > 0) {
        journalLines.push({
          account_code: "2311",
          credit: totalTax,
          memo: `ضريبة القيمة المضافة لمبيعات ${invoiceNumber}`,
        });
      }
      // M6: الخصم طرف مدين (حساب الخصومات المسموح بها — مقابل الإيراد) —
      // بدونه القيد غير متوازن كلما وُجد خصم (الإيراد أكبر من الأطراف).
      if (discount > 0) {
        journalLines.push({
          account_code: "4119",
          debit: discount,
          memo: `خصم فاتورة ${invoiceNumber}`,
        });
      }

      if (journalLines.length >= 2) {
        await this.accountingService.createJournalEntryInner(tx, session, {
          memo: `فاتورة بيع ${invoiceNumber}`,
          entryDate: input.saleDate ?? null,
          sourceType: "sales_invoice",
          sourceId: invoiceId,
          isSystem: true,
          lines: journalLines,
        });
      }

      return {
        invoiceId,
        invoiceNumber,
        total,
        paid: effectivePaid,
        remaining: finalRemaining,
      };
    });
  }

  /**
   * إنشاء مرتجع مبيعات ذري
   */
  async createSalesReturn(
    session: ServerSession,
    input: CreateSalesReturnDto,
  ): Promise<{ returnId: string; returnNumber: string; total: number }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertSalesRole(session, tx);

      let total = 0;
      for (const item of input.items) {
        const itemPrice = item.unitPrice ?? 0;
        total = round2(total + item.quantity * itemPrice);
      }

      const returnNumber = await this.salesRepo.nextSalesReturnNumber(tx);
      const isCredit = input.refundMethod === "credit";
      const creditAmount = isCredit ? total : 0;

      const returnId = await this.salesRepo.insertSalesReturn(tx, {
        returnNumber,
        invoiceId: input.invoiceId ?? null,
        customerId: input.customerId ?? null,
        warehouseId: input.warehouseId,
        refundMethod: input.refundMethod,
        total,
        note: input.note ?? null,
        createdBy: session.userId,
        returnDate: input.returnDate ?? null,
      });

      for (const item of input.items) {
        await this.salesRepo.insertSalesReturnItem(tx, {
          returnId,
          invoiceItemId: item.invoiceItemId ?? null,
          productId: item.productId,
          quantity: item.quantity,
          unitPrice: item.unitPrice ?? 0,
          total: round2(item.quantity * (item.unitPrice ?? 0)),
          uomId: item.uomId ?? null,
        });

        // إعادة المخزون إلى المستودع
        await this.stockEngine.postStockDelta(tx, {
          productId: item.productId,
          warehouseId: input.warehouseId,
          ownerType: "COMPANY",
          ownerId: null,
          signedQty: item.quantity,
          unitCost: item.unitPrice ?? null,
          movementKind: "RECEIPT",
          sourceType: "sales_return",
          sourceId: returnId,
          note: `مرتجع مبيعات رقم: ${returnNumber}`,
          actorId: session.userId,
          // B3: التصنيف يُحسم من sourceType (sales_return → sale_return) لا «تسوية».
          movementTypeLegacy: null,
        });
      }

      // تعديل رصيد العميل إذا كان استرداداً دائناً
      if (input.customerId && isCredit && creditAmount > 0) {
        await this.salesRepo.insertCustomerLedgerEntry(tx, {
          customerId: input.customerId,
          entryType: "PAYMENT",
          amount: creditAmount,
          referenceId: returnId,
          referenceType: "sales_return",
          notes: `رصيد دائن من مرتجع مبيعات ${returnNumber}`,
          createdAt: input.returnDate ?? null,
        });
        await this.salesRepo.recalculateCustomerBalance(tx, input.customerId);
        this.cacheService.delete("catalog:customers");
      }

      return { returnId, returnNumber, total };
    });
  }

  /**
   * تعديل وتحديث نقاط الولاء للعميل
   */
  async adjustLoyalty(
    session: ServerSession,
    input: AdjustLoyaltyDto,
  ): Promise<{ transactionId: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertSalesRole(session, tx);

      const signedPoints =
        input.kind === "redeem" ? -Math.abs(input.points) : Math.abs(input.points);
      const transactionId = await this.salesRepo.insertLoyaltyTransaction(
        tx,
        input.customerId,
        signedPoints,
        input.kind,
        input.note ?? null,
        session.userId,
      );

      await this.salesRepo.applyLoyaltyPoints(tx, input.customerId, signedPoints);
      return { transactionId };
    });
  }
}
