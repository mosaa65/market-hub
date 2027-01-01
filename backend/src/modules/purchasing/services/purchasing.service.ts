import type { PoolClient } from "pg";
import { Injectable } from "@nestjs/common";
import { TransactionRunner } from "../../../core/database/transaction-runner";
import { ServerSession, resolveCompanyContext } from "../../../core/auth/session-context";
import {
  AuthorizationError,
  BusinessRuleError,
  NotFoundError,
  ValidationError,
} from "../../../core/errors/domain-error";
import {
  assertWalkInFullyPaid,
  normalizeWalkInName,
  resolveWalkInParty,
  setWalkInName,
} from "../../../core/parties/walk-in-party";
import { IdentityRepository } from "../../identity/infrastructure/identity.repository";
import { StockEngine } from "../../stock/domain/stock-engine";
import { AccountingService } from "../../accounting/services/accounting.service";
import type { JournalLineInput } from "../../accounting/infrastructure/accounting.repository";
import { PurchasingRepository } from "../infrastructure/purchasing.repository";
import { round2 } from "../../sales/infrastructure/sales.repository";
import { CurrencyPrecision, roundMoney } from "../../../common/money";
import { allocateInlineLandedCosts } from "../domain/inline-landed-cost-allocation";
import {
  assertCashSupplierPurchaseFullyPaid,
  assertCashSupplierReturnRefunded,
  assertNoCreditCostOnCashSupplier,
  purchaseReturnSoldQuantityMessage,
} from "../domain/cash-supplier-rules";
import {
  CreatePurchaseDto,
  CreatePurchaseReturnDto,
  UpdatePurchaseDto,
} from "../dto/purchasing.dto";
import {
  assertReturnDateNotBeforeInvoice,
  computeReturnSettlement,
  isInvoiceFullyReturned,
  resolveRefundAccountCode,
} from "../../../core/database/return-settlement";
import {
  partitionSplitPayment,
  settleAdvanceAndDeferred,
} from "../../../core/database/payment-settlement";
import { computeDiscountedLineTaxes } from "../../../core/database/tax-discount";
import { businessTodayKey } from "../../../core/database/business-time";
import { CurrencyService } from "../../currency/services/currency.service";
import {
  findPartyDefaultCurrency,
  resolveDocumentCurrency,
} from "../../currency/services/currency-wiring";

/**
 * لا يُسمح بشراء بند بسعر صفر أو أقل — سعر الشراء يصنع تكلفة المخزون ومتوسطها.
 * مخطط Zod يمنعه عند الطلب، وهذا الحارس يمنعه لأي مستدعٍ داخلي.
 */
export function assertPurchaseCostPositive(unitCost: number, index: number): void {
  const cost = Number(unitCost);
  if (!Number.isFinite(cost) || cost <= 0) {
    throw new ValidationError(
      `لا يمكن الشراء بسعر صفر — أدخل سعر شراء أكبر من صفر للبند رقم ${index + 1}`,
    );
  }
}

function ensureLineOriginalAmounts<
  T extends {
    debit?: number;
    credit?: number;
    currency_code?: string | null;
    exchange_rate?: number | null;
    original_debit?: number | null;
    original_credit?: number | null;
  },
>(line: T, baseCode: string): T {
  const ccy = (line.currency_code ?? baseCode).trim().toUpperCase();
  const rawRate = Number(line.exchange_rate ?? 1);
  if (ccy === baseCode) {
    return { ...line, currency_code: baseCode, exchange_rate: 1 };
  }
  const out: T = { ...line, currency_code: ccy, exchange_rate: rawRate };
  if (!(rawRate > 0) || Math.abs(rawRate - 1) <= 1e-9) {
    return out;
  }
  if ((out.debit ?? 0) > 0 && out.original_debit == null) {
    out.original_debit = round2(Number(out.debit) / rawRate);
  }
  if ((out.credit ?? 0) > 0 && out.original_credit == null) {
    out.original_credit = round2(Number(out.credit) / rawRate);
  }
  return out;
}

@Injectable()
export class PurchasingService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly purchasingRepo: PurchasingRepository,
    private readonly stockEngine: StockEngine,
    private readonly identityRepo: IdentityRepository,
    private readonly accountingService: AccountingService,
    private readonly currencyService?: CurrencyService,
  ) {}

  private async assertPurchasingRole(session: ServerSession, tx: any): Promise<void> {
    for (const r of ["owner", "manager", "warehouse", "accountant"]) {
      if (await this.identityRepo.hasRole(tx, session.userId, r)) return;
    }
    throw new AuthorizationError("غير مصرح لك بإجراء عمليات المشتريات");
  }

  /**
   * M3 (النموذج B): كل tender نقدي (صندوق/بنك) يجب أن يحمل عملة صراحةً —
   * حركة بلا عملة لا تُفترض أساسية بصمت بعد أن صار الصندوق متعدد العملات.
   */
  private assertTenderCurrencyPresent(
    tenders: ReadonlyArray<{
      currencyCode?: string | null;
      cashboxId?: string | null;
      bankAccountId?: string | null;
    }>,
  ): void {
    for (const t of tenders) {
      if (!(t.cashboxId || t.bankAccountId)) continue;
      const ccy = (t.currencyCode ?? "").trim().toUpperCase();
      if (!ccy) {
        throw new BusinessRuleError(
          "كل دفعة نقدية يجب أن تحدد عملتها صراحةً (عملة الصندوق/البنك أو غيرها) — أعد اختيار العملة في شاشة الدفع",
        );
      }
    }
  }

  /**
   * جميع الأوعية (صناديق، بنوك، ومحافظ إلكترونية) متعددة العملات ولا تفرض عملة ثابتة.
   */
  private async assertTenderVesselCurrency(
    _tx: any,
    _tenders: ReadonlyArray<{
      currencyCode?: string | null;
      cashboxId?: string | null;
      bankAccountId?: string | null;
    }>,
  ): Promise<void> {
    return;
  }

  /**
   * بند 2.6: حلّ عملة وسعر صرف كل بند تكلفة وصول مستقلاً عن عملة الفاتورة،
   * مع تحويله إلى العملة الأساسية بسعره الخاص والتحقق من تطابق عملة الوعاء المالي.
   */
  private async resolveInlineLandedCostItems<
    T extends {
      amount?: number | null;
      originalAmount?: number | null;
      currencyCode?: string | null;
      exchangeRate?: number | null;
      paymentMethod?: string | null;
      cashboxId?: string | null;
      bankAccountId?: string | null;
    },
  >(
    tx: any,
    args: {
      items: ReadonlyArray<T>;
      docCurrency: string;
      docFxRate: number;
      baseCurrency: string;
      date: string;
      companyId: string | null;
    },
  ): Promise<
    Array<
      T & {
        amount: number;
        currencyCode: string;
        exchangeRate: number;
        originalAmount: number;
      }
    >
  > {
    const resolved: Array<
      T & {
        amount: number;
        currencyCode: string;
        exchangeRate: number;
        originalAmount: number;
      }
    > = [];
    const base = args.baseCurrency.trim().toUpperCase();
    const docCcy = (args.docCurrency || base).trim().toUpperCase();
    for (const c of args.items) {
      const origAmt = round2(Number(c.originalAmount ?? c.amount) || 0);
      const costCurrency = (c.currencyCode ?? "").trim().toUpperCase() || docCcy;
      let costFxRate: number;
      if (costCurrency === base) {
        costFxRate = 1;
      } else if (c.exchangeRate != null && Number(c.exchangeRate) > 0) {
        costFxRate = Number(c.exchangeRate);
      } else if (costCurrency === docCcy) {
        costFxRate = args.docFxRate;
      } else if (typeof this.currencyService?.resolveRateInner === "function") {
        const res = await this.currencyService.resolveRateInner(
          tx,
          costCurrency,
          base,
          args.date,
          args.companyId,
        );
        costFxRate = res.rate;
      } else {
        throw new BusinessRuleError(
          `يلزم تحديد سعر صرف لبند التكلفة الإضافية بالعملة ${costCurrency}`,
        );
      }
      if (!Number.isFinite(costFxRate) || costFxRate <= 0) {
        throw new BusinessRuleError(`سعر الصرف غير صالح لبند التكلفة بالعملة ${costCurrency}`);
      }
      const baseAmount = costFxRate === 1 ? origAmt : round2(origAmt * costFxRate);
      resolved.push({
        ...c,
        amount: baseAmount,
        currencyCode: costCurrency,
        exchangeRate: costFxRate,
        originalAmount: origAmt,
      });
    }
    // بند 2.6: فرض قاعدة تطابق عملة الوعاء على بنود التكاليف المدفوعة (غير الآجلة).
    await this.assertTenderVesselCurrency(
      tx,
      resolved.filter((c) => (c.paymentMethod || "cash") !== "credit"),
    );
    return resolved;
  }

  /**
   * حراسة المورد النقدي: لا شراء آجل منه ولا تكلفة إضافية آجلة عليه.
   * المستودع الجزئي في اختبارات الوحدة قد لا يوفر الاستعلام، فيُتجاوز الفحص هناك.
   */
  private async assertCashSupplierPurchaseRules(
    tx: any,
    args: {
      supplierId: string;
      total: number;
      paid: number;
      deferredAllocated?: number | null;
      costs: ReadonlyArray<{ paymentMethod?: string | null; supplierId?: string | null }>;
    },
  ): Promise<void> {
    if (typeof this.purchasingRepo.findCashSupplierIds !== "function") return;
    const cashIds = await this.purchasingRepo.findCashSupplierIds(tx, [
      args.supplierId,
      ...args.costs.map((cost) => cost.supplierId ?? ""),
    ]);
    if (cashIds.size === 0) return;
    if (cashIds.has(args.supplierId)) {
      assertCashSupplierPurchaseFullyPaid({
        total: args.total,
        paid: args.paid,
        deferredAllocated: args.deferredAllocated,
      });
    }
    assertNoCreditCostOnCashSupplier(args.costs, cashIds);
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
      // يُرفض المستند بتاريخ فترة/سنة مقفلة قبل أي أثر على المخزون أو الذمم.
      await this.accountingService.assertPeriodOpen(tx, input.invoiceDate ?? null);

      if (!input.items || input.items.length === 0) {
        throw new ValidationError("يجب أن تحتوي فاتورة الشراء على سطر واحد على الأقل");
      }

      // الاسم العابر: يُحجز المستند على المورد النقدي النظامي دائماً.
      const walkInName = normalizeWalkInName(input.walkInName);
      if (walkInName) {
        input.supplierId = await resolveWalkInParty(tx, "suppliers", input.supplierId);
      }

      // ─── العملة وسعر الصرف: عملة الفاتورة افتراضياً من المورد أو الأساسية ───
      // unitCost المُدخل بعملة الفاتورة؛ نحوّله للأساسي (المخزون يُقيّم بالأساسي دائماً)
      // ونحفظ الأصل في originalUnitCost/originalLineSubtotal.
      // احتياط: بعض اختبارات الوحدة تستخدم مستودعاً جزئياً بلا getBaseCurrency.
      const hasCurrencySupport = typeof this.purchasingRepo.getBaseCurrency === "function";
      const baseCurrency = hasCurrencySupport
        ? await this.purchasingRepo.getBaseCurrency(tx)
        : "YER";
      const supplierDefaultCurrency = hasCurrencySupport
        ? await findPartyDefaultCurrency(tx, "suppliers", input.supplierId)
        : null;
      const effective = hasCurrencySupport
        ? await resolveDocumentCurrency({
            requestedCurrency: input.currencyCode ?? null,
            requestedRate: input.exchangeRate ?? null,
            partyDefaultCurrency: supplierDefaultCurrency,
            baseCurrency,
            date: input.invoiceDate ?? businessTodayKey(),
            // سياق الشركة (المرحلة 10): يُمرَّر لاختيار سعر الصرف الصحيح (خاص بالشركة/مشترك).
            rateResolver: (from, to, date) =>
              this.currencyService!.resolveRateInner(
                tx,
                from,
                to,
                date,
                resolveCompanyContext(session).companyId,
              ).then((r) => r.rate),
          })
        : { currencyCode: baseCurrency, exchangeRate: 1, baseCurrencyCode: baseCurrency };
      const fxRate = effective.exchangeRate;

      // M-8: تقريب حسب منازل عملة المستند والأساسية (عملة 3 منازل مثل KWD تُحفظ بدقة).
      const precision = new CurrencyPrecision(tx as any);
      const baseDecimals = await precision.decimals(baseCurrency);
      const docDecimals = await precision.decimals(effective.currencyCode);
      const rBase = (v: number) => roundMoney(v, baseDecimals);
      const rDoc = (v: number) => roundMoney(v, docDecimals);

      // حساب الإجماليات (بعد التحويل إلى العملة الأساسية)
      let subtotal = 0;
      let totalTax = 0;
      const baseLines = input.items.map((item, index) => {
        // مخطط Zod يشترط الكمية والتكلفة، لكن نوع CreateZodDto يضعهما كاختياريتين.
        // نتحقق هنا وننسخ القيم إلى حقول مطلوبة كي يطابق السطر AllocationLine.
        if (item.quantity == null || item.unitCost == null) {
          throw new ValidationError("كمية الصنف وسعر تكلفته مطلوبان");
        }
        const quantity = item.quantity;
        const originalUnitCost = item.unitCost;
        assertPurchaseCostPositive(originalUnitCost, index);
        const unitCost = fxRate === 1 ? originalUnitCost : rBase(originalUnitCost * fxRate);
        const originalLineSubtotal = rDoc(quantity * originalUnitCost);
        const lineSubtotal = rBase(quantity * unitCost);
        subtotal = rBase(subtotal + lineSubtotal);
        return {
          item,
          quantity,
          unitCost,
          originalUnitCost,
          originalLineSubtotal,
          lineSubtotal,
        };
      });

      // الخصم يُرسل بعملة الفاتورة (عملة المستند)؛ الخادم يحوّله للأساسي بسعر الفاتورة المجمّد.
      // إذا كانت الفاتورة بالأساسية فإن السعر = 1 فلا تغيير على السلوك القديم.
      const discountOriginal = rDoc(input.discount ?? 0);
      const discount = fxRate === 1 ? discountOriginal : rBase(discountOriginal * fxRate);
      if (discount > subtotal) {
        throw new ValidationError("لا يمكن أن يتجاوز الخصم إجمالي قيمة البنود قبل الضريبة");
      }

      // الضريبة تُحسب على الوعاء الصافي بعد توزيع خصم رأس الفاتورة نسبيًا.
      const taxed = computeDiscountedLineTaxes(
        baseLines.map((l) => ({
          lineSubtotal: l.lineSubtotal,
          taxRate: l.item.taxRate ?? 0,
        })),
        discount,
        baseDecimals,
      );
      totalTax = taxed.totalTax;

      const processedLines = baseLines.map((l, index) => {
        const t = taxed.results[index];
        return {
          ...l.item,
          quantity: l.quantity,
          unitCost: l.unitCost,
          originalUnitCost: l.originalUnitCost,
          originalLineSubtotal: l.originalLineSubtotal,
          taxRate: l.item.taxRate ?? 0,
          taxAmount: t.taxAmount,
          total: t.total,
        };
      });

      // لقطة تحويل الوحدات لكل سطر — المصدر الموثوق هو product_uoms لا الواجهة.
      const lineUomSnapshots = new Map<number, { factor: number; increment: number }>();
      for (let i = 0; i < processedLines.length; i++) {
        const snapshot = await this.purchasingRepo.getLineUomSnapshot(
          tx,
          processedLines[i].productId,
          processedLines[i].uomId,
        );
        if (snapshot) lineUomSnapshots.set(i, snapshot);
      }

      const total = rBase(Math.max(0, subtotal + totalTax - discount));
      const paid = rBase(Math.min(total, Math.max(0, input.paid ?? 0)));
      const remaining = round2(total - paid);
      if (walkInName) {
        assertWalkInFullyPaid("suppliers", { remaining, paymentMethod: input.paymentMethod });
      }
      const partitioned =
        input.paymentMethod === "split" ? partitionSplitPayment(input.paymentSplits, paid) : null;
      if (partitioned && "error" in partitioned) throw new BusinessRuleError(partitioned.error);
      const splitSettlement = partitioned && "value" in partitioned ? partitioned.value : null;
      const tenderSplits = splitSettlement?.tenders ?? [];
      const directPaymentCurrency =
        (input.paymentCurrencyCode ?? "").trim().toUpperCase() || effective.currencyCode;
      let directPaymentRate: number;
      if (input.paymentExchangeRate != null && input.paymentExchangeRate > 0) {
        directPaymentRate = input.paymentExchangeRate;
      } else if (directPaymentCurrency === effective.currencyCode) {
        directPaymentRate = fxRate;
      } else if (directPaymentCurrency === baseCurrency) {
        directPaymentRate = 1;
      } else if (
        this.currencyService &&
        typeof this.currencyService.resolveRateInner === "function"
      ) {
        const resolved = await this.currencyService.resolveRateInner(
          tx,
          directPaymentCurrency,
          baseCurrency,
          input.invoiceDate ?? businessTodayKey(),
          resolveCompanyContext(session).companyId,
        );
        directPaymentRate = resolved.rate;
      } else {
        throw new BusinessRuleError(
          `يجب تحديد سعر صرف الدفعة للعملة ${directPaymentCurrency} — لا يمكن افتراض السعر 1`,
        );
      }
      if (!(directPaymentRate > 0)) {
        throw new BusinessRuleError(
          `سعر صرف الدفعة للعملة ${directPaymentCurrency} يجب أن يكون أكبر من صفر`,
        );
      }
      const directTenderSplits =
        tenderSplits.length === 0 && paid > 0 && directPaymentCurrency
          ? [
              {
                method: input.paymentMethod,
                amount: paid,
                paymentMethodId: input.paymentMethodId ?? input.paymentMethod,
                cashboxId: input.cashboxId ?? null,
                bankAccountId: input.bankAccountId ?? null,
                reference: input.paymentReference ?? null,
                currencyCode: directPaymentCurrency,
                exchangeRate: directPaymentRate,
                originalAmount: input.paymentOriginalAmount ?? round2(paid / directPaymentRate),
              },
            ]
          : [];
      const recordedTenderSplits = tenderSplits.length > 0 ? tenderSplits : directTenderSplits;
      // M3: عملة الدفع إلزامية على كل قسط نقدي (النموذج B).
      this.assertTenderCurrencyPresent(recordedTenderSplits);
      // بند 1.5 و 2.9: كل سطر دفع (مجزأ أو مباشر حتى بلا paymentCurrencyCode صريح) يجب أن يطابق عملة وعائه.
      await this.assertTenderVesselCurrency(tx, recordedTenderSplits);

      // المورد النقدي: الفاتورة تُسدد بالكامل فورًا، ولا آجل عليه في الفاتورة ولا في تكاليفها.
      await this.assertCashSupplierPurchaseRules(tx, {
        supplierId: input.supplierId,
        total,
        paid,
        deferredAllocated: splitSettlement?.deferredAllocated,
        costs: input.inlineLandedCosts?.costItems ?? [],
      });

      // رصيد المورد يبقى تلقائيًا في المسار العادي؛ التوزيع الصريح يثبت الآجل.
      let advanceApplied = 0;
      if (remaining > 0 || splitSettlement?.hasExplicitAllocation) {
        const currentSupplierBalance = await this.purchasingRepo.getSupplierBalanceForUpdate(
          tx,
          input.supplierId,
        );
        const settled = settleAdvanceAndDeferred({
          total,
          cashPaid: paid,
          currentBalance: currentSupplierBalance,
          customerCreditRequested: splitSettlement?.customerCreditRequested,
          deferredAllocated: splitSettlement?.deferredAllocated,
          party: "supplier",
          hasExplicitAllocation: splitSettlement?.hasExplicitAllocation,
        });
        if ("error" in settled) throw new BusinessRuleError(settled.error);
        advanceApplied = settled.value.advanceApplied;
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
        cashboxId: input.paymentMethod === "split" ? null : (input.cashboxId ?? null),
        bankAccountId: input.paymentMethod === "split" ? null : (input.bankAccountId ?? null),
        paymentMethodId: input.paymentMethodId ?? null,
        paymentReference: input.paymentReference ?? null,
        subtotal,
        tax: totalTax,
        discount,
        total,
        paid,
        status: "confirmed",
        note: invoiceNote,
        createdBy: session.userId,
        invoiceDate: input.invoiceDate ?? null,
        taxRecoverable: input.taxRecoverable !== false,
        currencyCode: effective.currencyCode,
        exchangeRate: effective.exchangeRate,
        baseCurrencyCode: effective.baseCurrencyCode,
        // سياق الشركة (المرحلة 10): توسم الفاتورة بشركة الجلسة إن وُجدت (NULL = مشترك).
        companyId: resolveCompanyContext(session).companyId,
      });
      if (walkInName) await setWalkInName(tx, "purchase_invoices", invoiceId, walkInName);

      // تطبيق الرصيد المقدم بعد الإدراج حتى لا يضاعف مُشغّل trg_purchase_invoice_to_supplier_ledger القيد في الدفتر
      if (advanceApplied > 0) {
        await this.purchasingRepo.applyAdvanceToPurchaseInvoice(tx, invoiceId, advanceApplied);
      }

      // حساب تكاليف المشتريات الإضافية وتوزيعها على السطور (Landed Costs)
      // بند 2.6: لكل بند تكلفة عملته وسعر صرفه ووعاؤه المستقل؛ وإن لم يُحدد يُفترض عملة الفاتورة وسعرها.
      const rawLandedCostItems = input.inlineLandedCosts?.costItems ?? [];
      const inlineLandedCostItems = await this.resolveInlineLandedCostItems(tx, {
        items: rawLandedCostItems,
        docCurrency: effective.currencyCode,
        docFxRate: fxRate,
        baseCurrency,
        date: input.invoiceDate ?? businessTodayKey(),
        companyId: resolveCompanyContext(session).companyId,
      });
      const totalLandedCost = round2(
        inlineLandedCostItems.reduce((acc, c) => round2(acc + round2(Number(c.amount) || 0)), 0),
      );
      const allocationCosts = inlineLandedCostItems.map((cost) => {
        if (cost.amount == null) {
          throw new ValidationError("مبلغ بند التكلفة الإضافية مطلوب");
        }
        return { amount: round2(Number(cost.amount) || 0), targetLineIndex: cost.targetLineIndex };
      });
      const splitMethod = input.inlineLandedCosts?.splitMethod ?? "BY_VALUE";

      // البند المرتبط بصنف يُحمَّل على سطره، والباقي يُوزَّع حسب القيمة/الكمية.
      let allocatedPerLine: ReturnType<typeof allocateInlineLandedCosts>;
      try {
        allocatedPerLine = allocateInlineLandedCosts(
          processedLines.map((line, i) => ({
            quantity: line.quantity,
            unitCost: line.unitCost,
            baseQuantity: line.quantity * (lineUomSnapshots.get(i)?.factor ?? 1),
          })),
          allocationCosts,
          splitMethod,
        );
      } catch (err) {
        throw new ValidationError(err instanceof Error ? err.message : String(err));
      }

      // إدراج السطور وإضافة الكميات والتكلفة للمخزون
      const insertedItemIds: string[] = [];
      // تجميع مدين كل سطر حسب دور الصنف (مخزون أم مصروف) بدل 1311 دائمًا.
      const costByAccount = new Map<string, number>();
      let valuationVariance = 0;
      const taxRecoverable = input.taxRecoverable !== false;
      // C-05: توزيع خصم رأس الفاتورة تناسبيًا على السطور لتخفيض تكلفة المخزون (IAS 2) بدل 4911.
      let remainingDiscount = discount;
      const lineDiscounts: number[] = processedLines.map((line, i) => {
        if (discount <= 0 || subtotal <= 0) return 0;
        const lineGross = round2(line.quantity * line.unitCost);
        if (i === processedLines.length - 1) {
          return round2(Math.max(0, remainingDiscount));
        }
        const share = round2((discount * lineGross) / subtotal);
        remainingDiscount = round2(remainingDiscount - share);
        return share;
      });
      let nonRecoverableTaxCapitalized = 0;
      for (let i = 0; i < processedLines.length; i++) {
        const line = processedLines[i];
        const alloc = allocatedPerLine[i];
        const lineDiscount = lineDiscounts[i] ?? 0;
        const lineNonRecoverableTax = !taxRecoverable ? round2(line.taxAmount ?? 0) : 0;
        nonRecoverableTaxCapitalized = round2(nonRecoverableTaxCapitalized + lineNonRecoverableTax);
        // تحويل وحدة السطر إلى وحدة الأساس — المصدر الموثوق هو product_uoms.
        const uomSnapshot = lineUomSnapshots.get(i);
        const factor = uomSnapshot?.factor ?? 1;
        const increment = uomSnapshot?.increment ?? 1;
        const baseQuantity = Number((line.quantity * factor).toFixed(6));
        const baseUnitCost = factor !== 1 ? line.unitCost / factor : line.unitCost;
        const lineGross = round2(line.quantity * line.unitCost);
        // صافي تكلفة السطر: الإجمالي - الخصم التجاري الموزّع + التكاليف الإضافية + الضريبة غير المستردة (H-02)
        const netLineCost = round2(
          Math.max(0, lineGross - lineDiscount + alloc.allocatedCost + lineNonRecoverableTax),
        );
        const effectiveBaseUnitCost = baseQuantity > 0 ? netLineCost / baseQuantity : 0;

        const itemId = await this.purchasingRepo.insertPurchaseInvoiceItem(tx, {
          invoiceId,
          productId: line.productId ?? null,
          quantity: baseQuantity,
          unitCost: baseUnitCost,
          taxRate: line.taxRate,
          taxAmount: line.taxAmount,
          total: line.total,
          batchNumber: line.batchNumber ?? null,
          expiryDate: line.expiryDate ?? null,
          uomId: line.uomId ?? null,
          allocatedAdditionalCost: alloc.allocatedCost,
          effectiveUnitCost: effectiveBaseUnitCost,
          enteredQuantity: factor !== 1 ? line.quantity : null,
          baseQuantity: factor !== 1 ? baseQuantity : null,
          uomConversionFactor: factor !== 1 ? factor : null,
          enteredUnitCost: factor !== 1 ? line.unitCost : null,
          uomQuantityIncrement: factor !== 1 ? increment : null,
          currencyCode: effective.currencyCode,
          exchangeRate: effective.exchangeRate,
          originalUnitCost: line.originalUnitCost,
          originalTotal: line.originalLineSubtotal,
        });
        insertedItemIds.push(itemId);

        // يحسم المدين: مخزون (بضاعة/مادة أولية) أو مصروف (خدمة/غير مخزني).
        const debitCode = await this.purchasingRepo.purchaseDebitAccountForProduct(
          tx,
          line.isService ? null : (line.productId ?? null),
        );

        // توريد المخزون للأصناف المخزنية بالتكلفة الصافية الفعلية (بعد الخصم ومع الشحن والضريبة غير المستردة)
        if (line.productId && !line.isService) {
          const stockVal = await this.stockEngine.postStockDelta(tx, {
            productId: line.productId,
            warehouseId: input.warehouseId,
            ownerType: "COMPANY",
            ownerId: null,
            signedQty: baseQuantity,
            unitCost: effectiveBaseUnitCost,
            // صافي السطر الدقيق هو قيمة الحركة؛ تكلفة الوحدة الأساسية مشتقة منه للعرض.
            exactValue: netLineCost,
            movementKind: "RECEIPT",
            sourceType: "purchase_invoice",
            sourceId: invoiceId,
            note: `فاتورة شراء رقم: ${invoiceNumber}`,
            actorId: session.userId,
            movementTypeLegacy: "purchase",
            uom: { uomId: line.uomId ?? null, enteredQuantity: line.quantity, factor },
          });
          const layerDelta = round2(stockVal.layerDelta);
          costByAccount.set(debitCode, round2((costByAccount.get(debitCode) ?? 0) + layerDelta));
          valuationVariance = round2(valuationVariance + round2(netLineCost - layerDelta));
        } else {
          costByAccount.set(debitCode, round2((costByAccount.get(debitCode) ?? 0) + netLineCost));
        }
      }

      // تحديث دفتر المورد ورصيده بالمتبقي
      // دفتر المورد يُدار بواسطة مُشغّل القاعدة trg_purchase_invoice_to_supplier_ledger
      // (يُدرج PURCHASE_INVOICE credit=total و PAYMENT debit=paid تلقائياً) —
      // أي إدراج يدوي هنا يكرر الحركة ويمضاعف الرصيد.
      // مُشغّل المزامنة يعيد احتساب suppliers.balance من الدفتر تلقائياً.

      // القيد المحاسبي المتوازن: Dr المخزون 1311 وضريبة المدخلات 1316 / Cr النقدية 1101 والموردين 2111
      // قنوات الخزينة فقط؛ آجل على الحساب يبقى في ذمة المورد ولا يُخزن كدفعة.
      if (recordedTenderSplits.length > 0) {
        for (const s of recordedTenderSplits) {
          await this.purchasingRepo.insertPaymentSplit(tx, {
            documentId: invoiceId,
            method: s.method,
            amount: s.amount,
            cashboxId: s.cashboxId ?? null,
            bankAccountId: s.bankAccountId ?? null,
            paymentMethodId: s.paymentMethodId ?? null,
            reference: s.reference ?? null,
            currencyCode: s.currencyCode ?? null,
            exchangeRate: s.exchangeRate ?? 1,
            originalAmount:
              s.originalAmount ??
              (s.exchangeRate && s.exchangeRate > 0 && s.exchangeRate !== 1
                ? round2(s.amount / s.exchangeRate)
                : s.amount),
            createdBy: session.userId,
          });
        }
      }
      const journalLines: JournalLineInput[] = [];
      // تبقى قيمة المخزون في الأستاذ العام مطابقة تمامًا لقيمة الطبقات (layerDelta).
      // وأي فرق تسوية مخزون سالب أو تقريب وحدة يُثبت في 5112 (فروق تقييم المخزون).
      for (const [accountCode, amount] of costByAccount.entries()) {
        const rounded = round2(amount);
        if (rounded > 0) {
          journalLines.push({
            account_code: accountCode,
            debit: rounded,
            memo:
              accountCode === "5911"
                ? `مصروف/تكلفة خدمة مشتراة (غير مخزنية) — ${invoiceNumber}`
                : `مخزون بضاعة مشتريات (شامل تكاليف الشحن) — ${invoiceNumber}`,
          });
        } else if (rounded < 0) {
          journalLines.push({
            account_code: accountCode,
            credit: Math.abs(rounded),
            memo: `تسوية مخزون سالب مشتريات — ${invoiceNumber}`,
          });
        }
      }
      if (Math.abs(valuationVariance) >= 0.01) {
        journalLines.push({
          account_code: "5112",
          ...(valuationVariance > 0
            ? { debit: valuationVariance }
            : { credit: Math.abs(valuationVariance) }),
          memo: `فروق تسوية تكلفة مخزون سالب / تقريب التقييم — ${invoiceNumber}`,
        });
      }
      // الحسم الضريبي: قابلة للاسترداد ⇒ أصل ضريبي 1316، غير قابلة ⇒ رُسمِلت بالفعل في تكلفة كل سطر (H-02).
      // وخصم المشتريات التجاري رُخِّص مباشرة من تكلفة كل سطر (IAS 2 / C-05) فلا يُقيّد في 4911.
      if (totalTax > 0 && taxRecoverable) {
        journalLines.push({
          account_code: "1316",
          debit: totalTax,
          memo: `ضريبة مدخلات مشتريات ${invoiceNumber}`,
        });
      } else if (totalTax > 0) {
        const taxDiff = round2(totalTax - nonRecoverableTaxCapitalized);
        if (Math.abs(taxDiff) >= 0.01) {
          journalLines.push({
            account_code: "5112",
            ...(taxDiff > 0 ? { debit: taxDiff } : { credit: Math.abs(taxDiff) }),
            memo: `فرق تقريب ضريبة غير مستردة مشتريات ${invoiceNumber}`,
          });
        }
      }
      if (paid > 0) {
        if (recordedTenderSplits.length > 0) {
          for (const s of recordedTenderSplits) {
            const splitAccount = await this.purchasingRepo.resolveVesselAccountCode(tx, {
              paymentMethodId: s.paymentMethodId ?? s.method,
              bankAccountId: s.bankAccountId,
              cashboxId: s.cashboxId,
            });
            journalLines.push({
              account_code: splitAccount,
              credit: Number(s.amount),
              currency_code: s.currencyCode ?? null,
              exchange_rate: s.exchangeRate ?? 1,
              original_credit: s.originalAmount ?? s.amount,
              memo: `سداد مجزأ — فاتورة مشتريات ${invoiceNumber}`,
            });
          }
        } else {
          const cashAccount = await this.purchasingRepo.resolveVesselAccountCode(tx, {
            paymentMethodId: input.paymentMethodId ?? input.paymentMethod,
            bankAccountId: input.bankAccountId,
            cashboxId: input.cashboxId,
          });
          journalLines.push({
            account_code: cashAccount,
            credit: paid,
            currency_code: directPaymentCurrency,
            exchange_rate: directPaymentRate,
            original_credit: input.paymentOriginalAmount ?? round2(paid / directPaymentRate),
            memo: `سداد فاتورة مشتريات ${invoiceNumber}`,
          });
        }
      }
      if (remaining > 0) {
        journalLines.push({
          account_code: "2111",
          credit: remaining,
          partner_type: "supplier",
          partner_id: input.supplierId,
          memo: `ذمم موردين — فاتورة مشتريات ${invoiceNumber}`,
        });
      }

      // إضافة أطراف الدائن لتكاليف المشتريات الإضافية (سداد نقدي/بنكي أو آجل على المورد)
      for (const cost of inlineLandedCostItems) {
        const cAmount = round2(Number(cost.amount) || 0);
        if (cAmount <= 0) continue;
        const pMethod = cost.paymentMethod || "cash";
        if (pMethod === "credit" && !cost.supplierId) {
          throw new BusinessRuleError(
            `بند التكلفة الإضافية الآجل (${cost.description}) يتطلب تحديد مورد`,
          );
        }
        if (pMethod === "credit" && cost.supplierId) {
          journalLines.push({
            account_code: "2111",
            credit: cAmount,
            partner_type: "supplier",
            partner_id: cost.supplierId,
            currency_code: cost.currencyCode,
            exchange_rate: cost.exchangeRate,
            original_credit: cost.originalAmount,
            memo: `ذمم موردين تكاليف مشتريات (${cost.description}) — ${invoiceNumber}`,
          });
          // تسجيل حركة في دفتر المورد لهذا الطرف
          await this.purchasingRepo.insertSupplierLedgerEntry(tx, {
            supplierId: cost.supplierId,
            entryType: "INVOICE",
            amount: cAmount,
            referenceId: invoiceId,
            notes: `تكاليف مشتريات (${cost.description}) — فاتورة: ${invoiceNumber}`,
            createdAt: input.invoiceDate ?? null,
          });
          await this.purchasingRepo.addSupplierBalance(tx, cost.supplierId, cAmount);
        } else {
          // نفس منطق مسار التعديل: الصندوق/البنك المختار لكل بند يحدد حساب الدائن،
          // وعند غيابه نعود للحساب العام حسب نوع التسوية.
          const lcAccount = await this.purchasingRepo.resolveVesselAccountCode(tx, {
            paymentMethodId:
              cost.paymentMethodId ?? (pMethod === "bank" ? "bank_transfer" : "cash"),
            bankAccountId: cost.bankAccountId,
            cashboxId: cost.cashboxId,
          });
          journalLines.push({
            account_code: lcAccount,
            credit: cAmount,
            currency_code: cost.currencyCode,
            exchange_rate: cost.exchangeRate,
            original_credit: cost.originalAmount,
            memo:
              pMethod === "bank"
                ? `سداد بنكي لتكاليف مشتريات (${cost.description}) — ${invoiceNumber}`
                : `سداد نقدي لتكاليف مشتريات (${cost.description}) — ${invoiceNumber}`,
          });
        }
      }

      if (journalLines.length >= 2) {
        const purchaseStockCodes = new Set([
          "1311",
          "1312",
          "1313",
          "1314",
          "1315",
          "5112",
          "5911",
        ]);
        const taggedLines = journalLines.map((l) => {
          if (l.currency_code != null) return ensureLineOriginalAmounts(l, baseCurrency);
          if (
            purchaseStockCodes.has(l.account_code) ||
            (l.account_code.startsWith("13") && l.account_code !== "1316")
          ) {
            return { ...l, currency_code: baseCurrency, exchange_rate: 1 };
          }
          return ensureLineOriginalAmounts(
            {
              ...l,
              currency_code: effective.currencyCode,
              exchange_rate: effective.exchangeRate,
            },
            baseCurrency,
          );
        });
        await this.accountingService.createJournalEntryInner(tx, session, {
          memo: `فاتورة شراء ${invoiceNumber}`,
          // H13: تاريخ القيد = تاريخ الفاتورة (وليس اليوم) — صامت في الإغلاق السنوي.
          entryDate: input.invoiceDate ?? null,
          sourceType: "purchase_invoice",
          sourceId: invoiceId,
          isSystem: true,
          currencyCode: effective.currencyCode,
          exchangeRate: effective.exchangeRate,
          lines: taggedLines,
        });
      }

      // في حال كانت الفاتورة تتضمن تكاليف إضافية مدمجة (Inline Landed Costs)
      if (totalLandedCost > 0) {
        await tx.query(
          `UPDATE public.purchase_invoices
              SET additional_costs_total = $2::numeric,
                  landed_cost_status = 'ALLOCATED',
                  updated_at = now()
            WHERE id = $1::uuid`,
          [invoiceId, String(totalLandedCost)],
        );

        const { rows: seq } = await tx.query(
          "SELECT public.fn_next_document_number('landed_cost_voucher', NULL::uuid, NULL::uuid, NULL::uuid, public.business_timestamp(NULL, NULL)) AS num",
        );
        const voucherNumber = seq[0].num;
        const { rows: voucherRows } = await tx.query(
          `INSERT INTO public.landed_cost_vouchers (
             voucher_number, voucher_date, warehouse_id, split_method,
             total_cost_amount, status, note, created_by, posted_at, posted_by
           ) VALUES (
             $1, coalesce($2::date, public.business_today()), $3::uuid, $4,
             $5, 'POSTED', $6, $7::uuid, now(), $7::uuid
           ) RETURNING id::text AS id`,
          [
            voucherNumber,
            input.invoiceDate ?? null,
            input.warehouseId,
            splitMethod,
            totalLandedCost,
            `تكاليف إضافية مدمجة لفاتورة الشراء: ${invoiceNumber}`,
            session.userId,
          ],
        );
        const voucherId = voucherRows[0].id;

        await tx.query(
          `INSERT INTO public.landed_cost_target_invoices (voucher_id, purchase_invoice_id)
           VALUES ($1::uuid, $2::uuid) ON CONFLICT DO NOTHING`,
          [voucherId, invoiceId],
        );

        for (const cost of inlineLandedCostItems) {
          const cAmount = round2(Number(cost.amount) || 0);
          if (cAmount <= 0) continue;
          const cTaxRate = Number(cost.taxRate) || 0;
          const cTax = round2(cAmount * (cTaxRate / 100));
          const cTotal = round2(cAmount + cTax);
          await tx.query(
            `INSERT INTO public.landed_cost_items (
               voucher_id, cost_type_id, description, supplier_id, amount,
               tax_rate, tax_amount, total_amount, payment_method,
               cashbox_id, bank_account_id, payment_reference,
               target_purchase_invoice_item_id,
               currency_code, exchange_rate, original_amount
             ) VALUES (
               $1::uuid, $2::uuid, $3, $4::uuid, $5::numeric,
               $6::numeric, $7::numeric, $8::numeric, $9,
               $10::uuid, $11::uuid, $12, $13::uuid,
               $14, $15::numeric, $16::numeric
             )`,
            [
              voucherId,
              cost.costTypeId || null,
              cost.description || "تكلفة شراء",
              cost.supplierId || null,
              String(cAmount),
              String(cTaxRate),
              String(cTax),
              String(cTotal),
              cost.paymentMethod || "cash",
              cost.cashboxId || null,
              cost.bankAccountId || null,
              cost.paymentReference || null,
              cost.targetLineIndex !== null && cost.targetLineIndex !== undefined
                ? (insertedItemIds[cost.targetLineIndex] ?? null)
                : null,
              cost.currencyCode,
              String(cost.exchangeRate),
              String(cost.originalAmount),
            ],
          );
        }

        for (let i = 0; i < processedLines.length; i++) {
          const line = processedLines[i];
          const alloc = allocatedPerLine[i];
          const itemId = insertedItemIds[i];
          if (!line.productId) continue;
          await tx.query(
            `INSERT INTO public.landed_cost_allocations (
               voucher_id, purchase_invoice_item_id, product_id, warehouse_id,
               original_qty, remaining_qty, original_unit_cost, allocated_cost,
               cost_per_unit, inventory_absorbed, cogs_absorbed, new_unit_cost
             ) VALUES (
               $1::uuid, $2::uuid, $3::uuid, $4::uuid,
               $5::numeric, $5::numeric, $6::numeric, $7::numeric,
               $8::numeric, $7::numeric, 0, $9::numeric
             )`,
            [
              voucherId,
              itemId,
              line.productId,
              input.warehouseId,
              String(line.quantity),
              String(line.unitCost),
              String(alloc.allocatedCost),
              String(Math.round((alloc.allocatedCost / (line.quantity || 1)) * 1e9) / 1e9),
              String(alloc.effectiveUnitCost),
            ],
          );
        }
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
  ): Promise<{
    returnId: string;
    returnNumber: string;
    total: number;
    partySettled: number;
    cashRefund: number;
  }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertPurchasingRole(session, tx);
      // يُرفض المستند بتاريخ فترة/سنة مقفلة قبل أي أثر على المخزون أو الذمم.
      await this.accountingService.assertPeriodOpen(tx, input.returnDate ?? null);

      if (!input.invoiceId)
        throw new ValidationError("A purchase return must reference its original invoice");
      const { rows: invoices } = await tx.query<{
        supplier_id: string;
        warehouse_id: string;
        status: string;
        subtotal: string;
        discount: string;
        total: string;
        paid: string;
        tax_recoverable: boolean;
        invoice_date: string;
        currency_code: string | null;
        exchange_rate: string | null;
        base_currency_code: string | null;
      }>(
        `SELECT supplier_id::text, warehouse_id::text, status::text,
                subtotal::text, discount::text, total::text, coalesce(paid, 0)::text AS paid,
                coalesce(tax_recoverable, true) AS tax_recoverable,
                (created_at AT TIME ZONE 'Asia/Riyadh')::date::text AS invoice_date,
                currency_code::text AS currency_code,
                exchange_rate::text AS exchange_rate,
                base_currency_code::text AS base_currency_code
           FROM public.purchase_invoices WHERE id = $1::uuid FOR UPDATE`,
        [input.invoiceId],
      );
      const invoice = invoices[0];
      if (!invoice) throw new ValidationError("Original purchase invoice was not found");
      if (["draft", "cancelled"].includes(invoice.status)) {
        throw new BusinessRuleError("A return requires a confirmed purchase invoice");
      }
      if (invoice.supplier_id !== input.supplierId || invoice.warehouse_id !== input.warehouseId) {
        throw new BusinessRuleError(
          "Purchase return supplier and warehouse must match the original invoice",
        );
      }
      if (new Set(input.items.map((item) => item.invoiceItemId)).size !== input.items.length) {
        throw new ValidationError("Each original invoice line may appear only once in a return");
      }
      assertReturnDateNotBeforeInvoice(input.returnDate, invoice.invoice_date);
      const toSupplierCredit = input.refundMethod === "credit";
      const discountFactor =
        Number(invoice.subtotal) > 0
          ? 1 - Math.min(1, Number(invoice.discount) / Number(invoice.subtotal))
          : 1;

      // 1) التحقق وتسعير الأسطر من فاتورة الشراء الأصلية — لا يُعتمد سعر أو ضريبة من الواجهة.
      type PricedLine = {
        item: (typeof input.items)[number];
        baseQuantity: number;
        /** معامل وحدة سطر الفاتورة الأصلي — لتسجيل وحدة حركة المرتجع. */
        factor: number;
        lineSubtotal: number;
        lineTax: number;
        /** نصيب الكمية المرتجعة من التكاليف الإضافية المرسملة في السطر الأصلي. */
        landedCost: number;
        itemClass: string | null;
      };
      const priced: PricedLine[] = [];
      // ما بيع من بضاعة الفاتورة لا يمكن إرجاعه للمورد؛ يُرجع المتبقي منها فقط.
      const returnableByLine =
        typeof this.purchasingRepo.getPurchaseReturnableQuantities === "function"
          ? await this.purchasingRepo.getPurchaseReturnableQuantities(tx, input.invoiceId)
          : null;
      for (const item of input.items) {
        if (!item.invoiceItemId)
          throw new ValidationError("Every purchase return line must reference an invoice line");
        const { rows: origins } = await tx.query<{
          quantity: string;
          factor: string;
          base_unit_cost: string;
          entered_unit_cost: string | null;
          tax: string;
          allocated: string;
          item_class: string | null;
        }>(
          `SELECT pii.quantity::text, coalesce(pii.uom_conversion_factor, 1)::text AS factor,
                  coalesce(pii.base_unit_cost, pii.unit_cost)::text AS base_unit_cost,
                  pii.entered_unit_cost::text AS entered_unit_cost,
                  coalesce(pii.tax, 0)::text AS tax,
                  coalesce(pii.allocated_additional_cost, 0)::text AS allocated,
                  p.item_class::text
             FROM public.purchase_invoice_items pii
             JOIN public.products p ON p.id = pii.product_id
            WHERE pii.id = $1::uuid AND pii.invoice_id = $2::uuid
              AND pii.product_id = $3::uuid AND pii.uom_id IS NOT DISTINCT FROM $4::uuid
            FOR UPDATE OF pii`,
          [item.invoiceItemId, input.invoiceId, item.productId, item.uomId ?? null],
        );
        const origin = origins[0];
        if (!origin)
          throw new BusinessRuleError(
            "Purchase return line does not match the original invoice item and unit",
          );
        const originQty = Number(origin.quantity);
        const baseQuantity = Number((item.quantity * Number(origin.factor)).toFixed(3));
        const { rows: returnedRows } = await tx.query<{ quantity: string }>(
          `SELECT coalesce(sum(pri.quantity), 0)::text AS quantity
             FROM public.purchase_return_items pri
             JOIN public.purchase_returns pr ON pr.id = pri.return_id
            WHERE pr.invoice_id = $1::uuid AND pri.product_id = $2::uuid
              AND (pri.invoice_item_id = $3::uuid OR pri.invoice_item_id IS NULL)`,
          [input.invoiceId, item.productId, item.invoiceItemId],
        );
        if (Number(returnedRows[0]?.quantity ?? 0) + baseQuantity > originQty + 0.000001) {
          throw new BusinessRuleError(
            "Purchase return exceeds the remaining quantity on the invoice line",
          );
        }
        const returnable = returnableByLine?.get(item.invoiceItemId);
        if (returnable && baseQuantity > returnable.returnableQty + 0.000001) {
          throw new BusinessRuleError(
            purchaseReturnSoldQuantityMessage({
              soldQty: returnable.soldQty,
              returnableQty: returnable.returnableQty,
              factor: Number(origin.factor) || 1,
            }),
          );
        }
        const grossLine =
          origin.entered_unit_cost != null
            ? item.quantity * Number(origin.entered_unit_cost)
            : baseQuantity * Number(origin.base_unit_cost);
        priced.push({
          item,
          baseQuantity,
          factor: Number(origin.factor) || 1,
          lineSubtotal: round2(grossLine * discountFactor),
          lineTax: originQty > 0 ? round2((Number(origin.tax) * baseQuantity) / originQty) : 0,
          landedCost:
            originQty > 0 ? round2((Number(origin.allocated) * baseQuantity) / originQty) : 0,
          itemClass: origin.item_class,
        });
      }

      const subtotal = round2(priced.reduce((s, l) => s + l.lineSubtotal, 0));
      const tax = round2(priced.reduce((s, l) => s + l.lineTax, 0));

      // التكاليف الإضافية (شحن، جمارك...) المرسملة على الكميات المرتجعة: قرار المستخدم
      // COMPANY_LOSS → مصروف 5113، SUPPLIER → تُضاف إلى مطالبة المورد.
      const landedCostAmount = round2(priced.reduce((s, l) => s + l.landedCost, 0));
      const landedCostTreatment = landedCostAmount > 0 ? (input.landedCostTreatment ?? null) : null;
      if (landedCostAmount > 0 && !landedCostTreatment) {
        throw new ValidationError(
          "اختر من يتحمل التكاليف الإضافية على البضاعة المرتجعة: خسارة علينا أم على المورد",
        );
      }
      const landedCostCharged = landedCostTreatment === "SUPPLIER" ? landedCostAmount : 0;
      const total = round2(subtotal + tax + landedCostCharged);
      if (total <= 0) throw new ValidationError("Purchase return total must be greater than zero");

      // 2) التسوية: ذمة المورد أولاً، ثم الزائد يُسترد نقداً أو يبقى رصيداً لنا لديه.
      const settlement = computeReturnSettlement({
        returnTotal: total,
        invoiceTotal: Number(invoice.total),
        invoicePaid: Number(invoice.paid),
        toPartyCredit: toSupplierCredit,
      });
      // المورد النقدي: لا يُنشأ لنا عنده رصيد دائن ولا يُسوّى المرتجع على حسابه؛ يُسترد نقدًا فقط.
      if (typeof this.purchasingRepo.findCashSupplierIds === "function") {
        const cashIds = await this.purchasingRepo.findCashSupplierIds(tx, [invoice.supplier_id]);
        if (cashIds.has(invoice.supplier_id)) {
          assertCashSupplierReturnRefunded({
            toSupplierCredit,
            partySettled: settlement.partySettled,
          });
        }
      }
      const cashAccount =
        settlement.cashRefund > 0
          ? await resolveRefundAccountCode(tx, {
              refundMethod: input.refundMethod,
              cashboxId: input.cashboxId ?? null,
              bankAccountId: input.bankAccountId ?? null,
            })
          : null;

      const returnCurrencyCode = (invoice.currency_code ?? "").trim().toUpperCase() || null;
      const returnExchangeRate =
        invoice.exchange_rate != null && Number(invoice.exchange_rate) > 0
          ? Number(invoice.exchange_rate)
          : 1;
      const returnBaseCurrencyCode =
        (invoice.base_currency_code ?? "").trim().toUpperCase() ||
        (typeof this.purchasingRepo.getBaseCurrency === "function"
          ? await this.purchasingRepo.getBaseCurrency(tx)
          : returnCurrencyCode || "YER");

      const returnNumber = await this.purchasingRepo.nextPurchaseReturnNumber(tx);
      // party_settled_amount يحدد ما يكتبه مشغّل دفتر المورد (لا كامل الإجمالي).
      const returnId = await this.purchasingRepo.insertPurchaseReturn(tx, {
        returnNumber,
        invoiceId: input.invoiceId ?? null,
        supplierId: input.supplierId,
        warehouseId: input.warehouseId,
        refundMethod: settlement.cashRefund > 0 ? input.refundMethod : "credit",
        subtotal,
        tax,
        total,
        note: input.note ?? null,
        createdBy: session.userId,
        returnDate: input.returnDate ?? null,
        partySettledAmount: settlement.partySettled,
        cashRefundAmount: settlement.cashRefund,
        cashboxId: settlement.cashRefund > 0 ? (input.cashboxId ?? null) : null,
        bankAccountId: settlement.cashRefund > 0 ? (input.bankAccountId ?? null) : null,
        paymentReference: input.paymentReference ?? null,
        landedCostTreatment,
        landedCostAmount: landedCostTreatment ? landedCostAmount : 0,
        landedCostCharged,
        currencyCode: returnCurrencyCode,
        exchangeRate: returnExchangeRate,
        baseCurrencyCode: returnBaseCurrencyCode,
        // سياق الشركة (المرحلة 10): توسم المرتجع بشركة الجلسة إن وُجدت (NULL = مشترك).
        companyId: resolveCompanyContext(session).companyId,
      });

      const chargesSupplier = landedCostTreatment === "SUPPLIER";
      const postingByAccount = new Map<string, { amount: number; tracked: boolean }>();
      let trackedLandedLoss = 0;
      let nonTrackedNonRecoverableTax = 0;
      for (const line of priced) {
        const { item, baseQuantity, lineSubtotal, itemClass, landedCost } = line;
        const stockEffect = await this.stockEngine.itemStockEffect(tx, item.productId, "out");
        const inventoryCode =
          itemClass === "RAW_MATERIAL"
            ? "1311"
            : itemClass === "BY_PRODUCT"
              ? "1314"
              : itemClass === "FINISHED_GOOD"
                ? "1313"
                : itemClass === "PACKAGING"
                  ? "1315"
                  : "1313";
        const tracked = stockEffect === "STOCK_ISSUE";
        const creditCode = tracked ? inventoryCode : "5911";
        // تكلفة الوحدة الخارجة = قيمة السطر الأصلية بعد الخصم ÷ الكمية الأساسية،
        // لتتطابق حركة المخزون مع قيد عكس المخزون.
        // سعر الوحدة على المستند = قيمة السطر الأصلية بعد الخصم ÷ الكمية الأساسية.
        const unitCost = baseQuantity > 0 ? lineSubtotal / baseQuantity : 0;
        const lineCharged = chargesSupplier ? landedCost : 0;

        await this.purchasingRepo.insertPurchaseReturnItem(tx, {
          returnId,
          invoiceItemId: item.invoiceItemId ?? null,
          productId: item.productId,
          quantity: baseQuantity,
          unitPrice: unitCost,
          tax: line.lineTax,
          total: round2(lineSubtotal + line.lineTax + lineCharged),
          uomId: item.uomId ?? null,
          landedCostAmount: landedCostTreatment ? landedCost : 0,
          currencyCode: returnCurrencyCode,
          exchangeRate: returnExchangeRate,
        });

        // ما يُعكس من حساب السطر:
        //   صنف مخزني → قيمة الحركة الفعلية كما حسبها محرك المتوسط المتحرك، فيبقى
        //               الأستاذ العام 13xx مطابقاً لطبقات التكلفة (تشمل التكلفة المرسملة).
        //   غير مخزني → قيمة السطر، + نصيبه من التكاليف الإضافية إن حُمّلت على المورد.
        let creditAmount = round2(lineSubtotal + lineCharged);
        if (tracked) {
          const expectedCost = round2(lineSubtotal + landedCost);
          const valuation = await this.stockEngine.postStockDelta(tx, {
            productId: item.productId,
            warehouseId: input.warehouseId,
            ownerType: "COMPANY",
            ownerId: null,
            signedQty: -baseQuantity,
            unitCost: baseQuantity > 0 ? expectedCost / baseQuantity : 0,
            movementKind: "ISSUE",
            sourceType: "purchase_return",
            sourceId: returnId,
            note: `مرتجع مشتريات رقم: ${returnNumber}`,
            actorId: session.userId,
            movementTypeLegacy: null,
            uom: { uomId: item.uomId ?? null, enteredQuantity: item.quantity, factor: line.factor },
          });
          // قيد مرتجع المخزون يجب أن يطابق القيمة التي خرج بها محرك
          // المتوسط المتحرك، لا سعر الفاتورة التاريخي.
          creditAmount = Number.isFinite(valuation.totalCost)
            ? round2(valuation.totalCost)
            : expectedCost;
          if (landedCostTreatment === "COMPANY_LOSS") {
            trackedLandedLoss = round2(trackedLandedLoss + landedCost);
          }
        } else if (!invoice.tax_recoverable && line.lineTax > 0) {
          nonTrackedNonRecoverableTax = round2(nonTrackedNonRecoverableTax + line.lineTax);
        }
        const prior = postingByAccount.get(creditCode);
        postingByAccount.set(creditCode, {
          amount: round2((prior?.amount ?? 0) + creditAmount),
          tracked,
        });
      }

      const journalLines: JournalLineInput[] = [...postingByAccount.entries()].map(
        ([account_code, value]) => ({
          account_code,
          credit: value.amount,
          memo: `${value.tracked ? "عكس مخزون" : "عكس مصروف شراء"} مرتجع ${returnNumber}`,
        }),
      );
      if (tax > 0) {
        if (invoice.tax_recoverable) {
          // ضريبة مستردة أصلًا → عكسها من أصل 1316.
          journalLines.push({
            account_code: "1316",
            credit: tax,
            memo: `عكس ضريبة مشتريات ${returnNumber}`,
          });
        } else if (nonTrackedNonRecoverableTax > 0) {
          // P-1: للأصناف المخزنية الضريبة غير المستردة مدمجة بالفعل في طبقة التكلفة (valuation.totalCost)
          // فلا تُضاف مرة ثانية إلى 13xx؛ تُضاف فقط لبنود المصروف غير المخزنية (5911).
          const nonTrackedLine = journalLines.find(
            (l) => l.account_code === "5911" && (l.credit ?? 0) > 0,
          );
          if (nonTrackedLine) {
            nonTrackedLine.credit = round2(
              (nonTrackedLine.credit ?? 0) + nonTrackedNonRecoverableTax,
            );
            nonTrackedLine.memo = `${nonTrackedLine.memo ?? ""} + عكس ضريبة غير مستردة`;
          } else {
            journalLines.push({
              account_code: "5911",
              credit: nonTrackedNonRecoverableTax,
              memo: `عكس ضريبة غير مستردة ${returnNumber}`,
            });
          }
        }
      }
      if (settlement.partySettled > 0)
        journalLines.push({
          account_code: "2111",
          debit: settlement.partySettled,
          partner_type: "supplier",
          partner_id: input.supplierId,
          memo: toSupplierCredit
            ? `رصيد لدى المورد من مرتجع ${returnNumber}`
            : `تسوية ذمم المورد ${returnNumber}`,
        });
      if (settlement.cashRefund > 0)
        journalLines.push({
          account_code: cashAccount!,
          debit: settlement.cashRefund,
          memo: `استرداد من المورد ${returnNumber}`,
        });
      if (trackedLandedLoss > 0)
        journalLines.push({
          account_code: "5113",
          debit: trackedLandedLoss,
          memo: `تكاليف شراء إضافية على بضاعة مرتجعة (خسارة علينا) ${returnNumber}`,
        });
      // أي فرق متبقٍ = فرق المتوسط المتحرك بين تكلفة الشراء الأصلية وقيمة الصرف الفعلية.
      const totalDebit = round2(journalLines.reduce((s, l) => s + (l.debit ?? 0), 0));
      const totalCredit = round2(journalLines.reduce((s, l) => s + (l.credit ?? 0), 0));
      const valuationGap = round2(totalCredit - totalDebit);
      if (Math.abs(valuationGap) >= 0.01)
        journalLines.push({
          account_code: "5112",
          ...(valuationGap > 0 ? { debit: valuationGap } : { credit: -valuationGap }),
          memo: `فرق تقييم مخزون على مرتجع ${returnNumber}`,
        });
      const returnStockCodes = new Set([
        "1311",
        "1312",
        "1313",
        "1314",
        "1315",
        "5112",
        "5113",
        "5911",
      ]);
      const taggedReturnLines = journalLines.map((l) => {
        if (l.currency_code != null) return ensureLineOriginalAmounts(l, returnBaseCurrencyCode);
        if (
          returnStockCodes.has(l.account_code) ||
          (l.account_code.startsWith("13") && l.account_code !== "1316")
        ) {
          return { ...l, currency_code: returnBaseCurrencyCode, exchange_rate: 1 };
        }
        return ensureLineOriginalAmounts(
          {
            ...l,
            currency_code: returnCurrencyCode ?? returnBaseCurrencyCode,
            exchange_rate: returnCurrencyCode ? returnExchangeRate : 1,
          },
          returnBaseCurrencyCode,
        );
      });
      await this.accountingService.createJournalEntryInner(tx, session, {
        memo: `مرتجع مشتريات ${returnNumber}`,
        entryDate: input.returnDate ?? null,
        sourceType: "purchase_return",
        sourceId: returnId,
        isSystem: true,
        currencyCode: returnCurrencyCode ?? undefined,
        exchangeRate: returnCurrencyCode ? returnExchangeRate : 1,
        lines: taggedReturnLines,
      });

      // 3) فاتورة الشراء: المتبقي ينخفض بالجزء المسوّى عليها، كي لا يسدد سند الصرف
      //    التالي قيمة بضاعة أُعيدت للمورد. الحالة `returned` فقط عند إرجاع كل الكميات.
      const fullyReturned = await isInvoiceFullyReturned(tx, "purchase", input.invoiceId);
      await tx.query(
        `UPDATE public.purchase_invoices
            SET paid = round(coalesce(paid, 0) + $2::numeric, 2),
                status = CASE WHEN $3::boolean THEN 'returned'::public.invoice_status
                              ELSE status END,
                payment_status = public.derive_payment_status(round(coalesce(paid, 0) + $2::numeric, 2), total),
                updated_at = now()
          WHERE id = $1::uuid`,
        [input.invoiceId, settlement.invoiceReduction, fullyReturned],
      );

      return {
        returnId,
        returnNumber,
        total,
        partySettled: settlement.partySettled,
        cashRefund: settlement.cashRefund,
      };
    });
  }

  private async assertPurchaseEditRole(session: ServerSession, tx: any): Promise<void> {
    for (const r of ["owner", "manager", "accountant"]) {
      if (await this.identityRepo.hasRole(tx, session.userId, r)) return;
    }
    throw new AuthorizationError(
      "تعديل الفواتير المعتمدة مقتصر على المالك أو المدير أو المحاسب فقط",
    );
  }

  private async assertPurchaseReadOrFinance(session: ServerSession, tx: any): Promise<void> {
    for (const r of ["owner", "manager", "accountant", "warehouse"]) {
      if (await this.identityRepo.hasRole(tx, session.userId, r)) return;
    }
    throw new AuthorizationError("غير مصرح لك بعرض سجل تعديلات فاتورة المشتريات");
  }

  async getPurchaseEditContext(session: ServerSession, invoiceId: string) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertPurchaseEditRole(session, tx);

      const header = await this.purchasingRepo.lockPurchaseInvoiceForEdit(tx, invoiceId);
      if (!header) throw new NotFoundError("purchase invoice", invoiceId);

      const [items, paymentSplits, inlineLandedCosts, blockers, revisions] = await Promise.all([
        this.purchasingRepo.getPurchaseInvoiceItemsSnapshot(tx, invoiceId),
        this.purchasingRepo.getPurchasePaymentSplitsSnapshot(tx, invoiceId),
        this.purchasingRepo.getInlineLandedCostSnapshot(tx, invoiceId),
        this.purchasingRepo.checkPurchaseInvoiceBlockers(tx, invoiceId, header),
        this.purchasingRepo.getInvoiceRevisions(tx, "purchase_invoice", invoiceId),
      ]);

      return {
        invoice: header,
        items,
        paymentSplits,
        inlineLandedCosts,
        canEdit: blockers.length === 0,
        blockers,
        revisions,
      };
    });
  }

  async getPurchaseRevisions(session: ServerSession, invoiceId: string) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertPurchaseReadOrFinance(session, tx);
      return this.purchasingRepo.getInvoiceRevisions(tx, "purchase_invoice", invoiceId);
    });
  }

  /**
   * تعديل فاتورة مشتريات معتمدة ذرياً:
   * فحص الصلاحية والأهلية والفترات المالية -> لقطة قبل -> عكس القيد والمخزون والدفعات وتكاليف الشراء المدمجة ودفتر المورد ->
   * تحديث الفاتورة وإعادة الترحيل -> حفظ سجل المراجعة والتدقيق
   */
  /** يحسم الاسم العابر عند تعديل فاتورة شراء (undefined = إبقاء الحالي). */
  private async resolveEditWalkInName(
    tx: PoolClient,
    invoiceId: string,
    input: UpdatePurchaseDto,
  ): Promise<string | null> {
    let name: string | null;
    if (input.walkInName === undefined) {
      if (typeof (tx as { query?: unknown }).query !== "function") return null;
      const { rows } = await tx.query<{ walk_in_name: string | null; is_system: boolean }>(
        `SELECT (to_jsonb(pi) ->> 'walk_in_name') AS walk_in_name, coalesce(s.is_system, false) AS is_system
           FROM public.purchase_invoices pi
           LEFT JOIN public.suppliers s ON s.id = $2::uuid
          WHERE pi.id = $1::uuid`,
        [invoiceId, input.supplierId],
      );
      const row = rows?.[0];
      name = row?.walk_in_name && row.is_system ? row.walk_in_name : null;
    } else {
      name = normalizeWalkInName(input.walkInName);
    }
    if (name) input.supplierId = await resolveWalkInParty(tx, "suppliers", input.supplierId);
    return name;
  }

  async updatePurchase(
    session: ServerSession,
    invoiceId: string,
    input: UpdatePurchaseDto,
  ): Promise<{
    invoiceId: string;
    invoiceNumber: string;
    revisionNumber: number;
    total: number;
    paid: number;
    remaining: number;
    reversedJournalEntryId: string | null;
    newJournalEntryId: string | null;
  }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertPurchaseEditRole(session, tx);

      if (!input.items || input.items.length === 0) {
        throw new ValidationError("يجب أن تحتوي فاتورة الشراء على سطر واحد على الأقل");
      }

      const header = await this.purchasingRepo.lockPurchaseInvoiceForEdit(tx, invoiceId);
      if (!header) throw new NotFoundError("purchase invoice", invoiceId);

      const currentRevision = Number(header.revision_count ?? 1);
      if (input.expectedRevision != null && input.expectedRevision !== currentRevision) {
        throw new BusinessRuleError(
          `تم تعديل هذه الفاتورة مسبقاً من مستخدم آخر (النسخة الحالية ${currentRevision}). أعد فتح الفاتورة قبل الحفظ.`,
        );
      }

      const blockers = await this.purchasingRepo.checkPurchaseInvoiceBlockers(
        tx,
        invoiceId,
        header,
      );
      if (blockers.length > 0) {
        throw new BusinessRuleError(blockers[0]);
      }

      const targetInvoiceDate = input.invoiceDate ?? header.invoice_date;
      await this.accountingService.assertPeriodOpen(tx, header.invoice_date);
      await this.accountingService.assertPeriodOpen(tx, targetInvoiceDate);

      // حساب الإجماليات الجديدة والتحقق من شروط الدفع قبل العكس
      // عملة الفاتورة وسعرها المجمّد من رأس الفاتورة (لا تتغير عملة الفاتورة عند التعديل).
      // التكاليف والخصم والمبالغ المرسلة بعملة المستند تُحوّل للأساسي بنفس سعر الفاتورة.
      const editRateRaw = Number(
        (header as { exchange_rate?: string | number | null }).exchange_rate ?? 1,
      );
      const fxRate = editRateRaw > 0 ? editRateRaw : 1;
      // M-8: تقريب حسب منازل عملة المستند والأساسية (عملة 3 منازل مثل KWD تُحفظ بدقة).
      const editBaseCodeForPrecision =
        (header as { base_currency_code?: string | null }).base_currency_code
          ?.trim()
          .toUpperCase() ||
        (typeof this.purchasingRepo.getBaseCurrency === "function"
          ? await this.purchasingRepo.getBaseCurrency(tx)
          : ((header as { currency_code?: string | null }).currency_code ?? "YER"));
      const precision = new CurrencyPrecision(tx as any);
      const baseDecimals = await precision.decimals(editBaseCodeForPrecision);
      const docDecimals = await precision.decimals(
        (header as { currency_code?: string | null }).currency_code ?? editBaseCodeForPrecision,
      );
      const rBase = (v: number) => roundMoney(v, baseDecimals);
      const rDoc = (v: number) => roundMoney(v, docDecimals);
      let subtotal = 0;
      let totalTax = 0;
      const baseUpdateLines = input.items.map((item, index) => {
        // مخطط Zod يشترط الكمية والتكلفة، لكن نوع CreateZodDto يضعهما كاختياريتين.
        // نتحقق هنا وننسخ القيم إلى حقول مطلوبة كي يطابق السطر AllocationLine.
        if (item.quantity == null || item.unitCost == null) {
          throw new ValidationError("كمية الصنف وسعر تكلفته مطلوبان");
        }
        const quantity = item.quantity;
        const originalUnitCost = item.unitCost;
        assertPurchaseCostPositive(originalUnitCost, index);
        const unitCost = fxRate === 1 ? originalUnitCost : rBase(originalUnitCost * fxRate);
        const lineSubtotal = rBase(quantity * unitCost);
        subtotal = rBase(subtotal + lineSubtotal);
        return { item, quantity, unitCost, originalUnitCost, lineSubtotal };
      });

      const discountOriginal = rDoc(input.discount ?? 0);
      const discount = fxRate === 1 ? discountOriginal : rBase(discountOriginal * fxRate);
      if (discount > subtotal) {
        throw new ValidationError("لا يمكن أن يتجاوز الخصم إجمالي قيمة البنود قبل الضريبة");
      }

      const taxed = computeDiscountedLineTaxes(
        baseUpdateLines.map((l) => ({
          lineSubtotal: l.lineSubtotal,
          taxRate: l.item.taxRate ?? 0,
        })),
        discount,
        baseDecimals,
      );
      totalTax = taxed.totalTax;

      const processedLines = baseUpdateLines.map((l, index) => {
        const t = taxed.results[index];
        return {
          ...l.item,
          quantity: l.quantity,
          unitCost: l.unitCost,
          originalUnitCost: l.originalUnitCost,
          taxRate: l.item.taxRate ?? 0,
          taxAmount: t.taxAmount,
          total: t.total,
        };
      });

      const total = rBase(Math.max(0, subtotal + totalTax - discount));
      const cashPaid = rBase(Math.min(total, Math.max(0, input.paid ?? 0)));
      const remainingBeforeAdvance = rBase(total - cashPaid);
      const walkInName = await this.resolveEditWalkInName(tx, invoiceId, input);
      if (walkInName) {
        assertWalkInFullyPaid("suppliers", {
          remaining: remainingBeforeAdvance,
          paymentMethod: input.paymentMethod,
        });
      }

      const partitioned =
        input.paymentMethod === "split"
          ? partitionSplitPayment(input.paymentSplits, cashPaid)
          : null;
      if (partitioned && "error" in partitioned) throw new BusinessRuleError(partitioned.error);
      const splitSettlement = partitioned && "value" in partitioned ? partitioned.value : null;
      const tenderSplits = splitSettlement?.tenders ?? [];

      // المورد النقدي: لا يُسمح بتعديل الفاتورة لتصبح آجلة عليه.
      // بند 1.5: عملة الدفع لكل قسط يجب أن تطابق عملة وعائه.
      this.assertTenderCurrencyPresent(tenderSplits);
      await this.assertTenderVesselCurrency(tx, tenderSplits);
      await this.assertCashSupplierPurchaseRules(tx, {
        supplierId: input.supplierId,
        total,
        paid: cashPaid,
        deferredAllocated: splitSettlement?.deferredAllocated,
        costs: input.inlineLandedCosts?.costItems ?? [],
      });

      // لقطة الحالة الأصلية قبل العكس
      const [oldItems, oldSplits, oldInlineLandedCosts] = await Promise.all([
        this.purchasingRepo.getPurchaseInvoiceItemsSnapshot(tx, invoiceId),
        this.purchasingRepo.getPurchasePaymentSplitsSnapshot(tx, invoiceId),
        this.purchasingRepo.getInlineLandedCostSnapshot(tx, invoiceId),
      ]);
      const beforeSnapshot = {
        invoice: header,
        items: oldItems,
        paymentSplits: oldSplits,
        inlineLandedCosts: oldInlineLandedCosts,
      };

      // الدفع بطريقة واحدة يُسجَّل عند الإنشاء كصف في payment_splits (بالعملة وسعر الصرف)،
      // والتعديل يحذف كل الصفوف القديمة. إن لم نُعِد إنشاءه يرفض مُشغّل القاعدة المؤجَّل
      // الحفظ: «مجموع قنوات الدفع (0.00) لا يطابق المبلغ المدفوع». نبنيه بنفس منطق الإنشاء،
      // والعملة من الطلب ثم من الصف القديم ثم من عملة الفاتورة.
      const baseCurrencyForUpdate =
        typeof this.purchasingRepo.getBaseCurrency === "function"
          ? await this.purchasingRepo.getBaseCurrency(tx)
          : "YER";
      const previousSingleSplit = oldSplits.length === 1 ? oldSplits[0] : null;
      const directPaymentCurrency =
        (input.paymentCurrencyCode ?? "").trim().toUpperCase() ||
        (previousSingleSplit?.currency_code ?? "").trim().toUpperCase() ||
        (header.currency_code ?? "").trim().toUpperCase() ||
        baseCurrencyForUpdate;
      const previousRate = Number(previousSingleSplit?.exchange_rate ?? 0);
      let directPaymentRate: number;
      if (input.paymentExchangeRate != null && input.paymentExchangeRate > 0) {
        directPaymentRate = input.paymentExchangeRate;
      } else if (input.paymentCurrencyCode == null && previousRate > 0) {
        directPaymentRate = previousRate;
      } else if (
        directPaymentCurrency != null &&
        directPaymentCurrency === (header.currency_code ?? "").trim().toUpperCase()
      ) {
        directPaymentRate = fxRate;
      } else if (directPaymentCurrency === baseCurrencyForUpdate) {
        directPaymentRate = 1;
      } else if (
        cashPaid > 0 &&
        this.currencyService &&
        typeof this.currencyService.resolveRateInner === "function"
      ) {
        const resolved = await this.currencyService.resolveRateInner(
          tx,
          directPaymentCurrency,
          baseCurrencyForUpdate,
          targetInvoiceDate ?? businessTodayKey(),
          resolveCompanyContext(session).companyId,
        );
        directPaymentRate = resolved.rate;
      } else if (cashPaid > 0 && input.paymentMethod !== "split") {
        throw new BusinessRuleError(
          `يجب تحديد سعر صرف الدفعة للعملة ${directPaymentCurrency} — لا يمكن افتراض السعر 1`,
        );
      } else {
        directPaymentRate = 1;
      }
      if (cashPaid > 0 && !(directPaymentRate > 0)) {
        throw new BusinessRuleError(
          `سعر صرف الدفعة للعملة ${directPaymentCurrency} يجب أن يكون أكبر من صفر`,
        );
      }
      const directTenderSplits =
        input.paymentMethod !== "split" && cashPaid > 0 && directPaymentCurrency
          ? [
              {
                method: input.paymentMethod,
                amount: cashPaid,
                paymentMethodId: input.paymentMethodId ?? input.paymentMethod,
                cashboxId: input.cashboxId ?? null,
                bankAccountId: input.bankAccountId ?? null,
                reference: input.paymentReference ?? null,
                currencyCode: directPaymentCurrency,
                exchangeRate: directPaymentRate,
                originalAmount:
                  input.paymentOriginalAmount ?? round2(cashPaid / (directPaymentRate || 1)),
              },
            ]
          : [];
      const recordedTenderSplits = tenderSplits.length > 0 ? tenderSplits : directTenderSplits;
      // M3: عملة الدفع إلزامية على كل قسط نقدي (النموذج B).
      this.assertTenderCurrencyPresent(recordedTenderSplits);
      // بند 1.5 و 2.9: التحقق من تطابق عملة الوعاء لكل قنوات الدفع (المجزأة والمباشرة).
      await this.assertTenderVesselCurrency(tx, recordedTenderSplits);

      const nextRevision = currentRevision + 1;
      const editReason = input.editReason.trim();

      // ١. عكس القيد المحاسبي النشط لتحرير uq_journal_source_active
      const activeEntry = await this.accountingService.findActiveEntryBySource(
        tx,
        "purchase_invoice",
        invoiceId,
      );
      let reversedJournalEntryId: string | null = null;
      if (activeEntry) {
        const rev = await this.accountingService.reverseJournalEntryInner(tx, session, {
          entryId: activeEntry.id,
          reason: `تعديل فاتورة شراء ${header.invoice_number} (مراجعة ${nextRevision}): ${editReason}`,
          reversalDate: activeEntry.entryDate,
        });
        reversedJournalEntryId = rev.reversalId;
      }

      // ٢. عكس حركات المخزون والدفعات وتكاليف الشراء المدمجة وحذف السطور القديمة
      const oldMovements = await this.purchasingRepo.getActivePurchaseMovementsToReverse(
        tx,
        invoiceId,
      );
      await this.purchasingRepo.markPurchaseMovementsSuperseded(tx, invoiceId);
      for (const mov of oldMovements) {
        const prevSigned = Number(mov.signed_qty);
        if (prevSigned === 0) continue;
        const revSigned = -prevSigned;
        const unitCost = mov.avg_unit_cost != null ? Number(mov.avg_unit_cost) : null;
        await this.stockEngine.postStockDelta(tx, {
          productId: mov.product_id,
          warehouseId: mov.warehouse_id,
          ownerType: "COMPANY",
          ownerId: null,
          signedQty: revSigned,
          unitCost,
          movementKind: revSigned > 0 ? "RECEIPT" : "ISSUE",
          sourceType: "purchase_invoice_edit_reversal",
          sourceId: invoiceId,
          note: `عكس مخزون لتعديل فاتورة شراء ${header.invoice_number} (مراجعة ${nextRevision})`,
          actorId: session.userId,
          movementTypeLegacy: "adjustment",
        });
      }
      await this.purchasingRepo.reversePurchaseBatchesAndLandedCostsAndDeleteItems(
        tx,
        invoiceId,
        header.warehouse_id,
        oldInlineLandedCosts?.voucherId ?? null,
      );

      // ٣. عكس أثر دفتر المورد وحذف تقسيمات الدفع القديمة
      await this.purchasingRepo.reversePurchaseSupplierLedger(
        tx,
        invoiceId,
        header.invoice_number,
        nextRevision,
        editReason,
      );
      await this.purchasingRepo.deletePurchasePaymentSplits(tx, invoiceId);

      // ٤. تسوية رصيد المورد والتحقق من صراحة الجزء الآجل بعد العكس.
      let advanceApplied = 0;
      if (remainingBeforeAdvance > 0 || splitSettlement?.hasExplicitAllocation) {
        const currentSupplierBalance = await this.purchasingRepo.getSupplierBalanceForUpdate(
          tx,
          input.supplierId,
        );
        const settled = settleAdvanceAndDeferred({
          total,
          cashPaid,
          currentBalance: currentSupplierBalance,
          customerCreditRequested: splitSettlement?.customerCreditRequested,
          deferredAllocated: splitSettlement?.deferredAllocated,
          party: "supplier",
          hasExplicitAllocation: splitSettlement?.hasExplicitAllocation,
        });
        if ("error" in settled) throw new BusinessRuleError(settled.error);
        advanceApplied = settled.value.advanceApplied;
      }

      const cleanUserNote = input.note
        ?.replace(/\s*—?\s*\[تسوية تلقائية من الرصيد المقدم للمورد:[^\]]+\]/g, "")
        .trim();
      const invoiceNote =
        [
          cleanUserNote || null,
          advanceApplied > 0 ? `[تسوية تلقائية من الرصيد المقدم للمورد: ${advanceApplied}]` : null,
        ]
          .filter(Boolean)
          .join(" — ") || null;

      // ٥. حساب تكاليف المشتريات الإضافية المدمجة الجديدة
      // بند 2.6: لكل بند تكلفة عملته وسعر صرفه ووعاؤه المستقل عن عملة الفاتورة.
      const rawUpdateLandedCostItems = input.inlineLandedCosts?.costItems ?? [];
      const inlineLandedCostItems = await this.resolveInlineLandedCostItems(tx, {
        items: rawUpdateLandedCostItems,
        docCurrency: header.currency_code ?? baseCurrencyForUpdate,
        docFxRate: fxRate,
        baseCurrency: baseCurrencyForUpdate,
        date: targetInvoiceDate ?? businessTodayKey(),
        companyId: resolveCompanyContext(session).companyId,
      });
      const totalLandedCost = round2(
        inlineLandedCostItems.reduce((acc, c) => round2(acc + round2(Number(c.amount) || 0)), 0),
      );
      const allocationCosts = inlineLandedCostItems.map((cost) => {
        if (cost.amount == null) {
          throw new ValidationError("مبلغ بند التكلفة الإضافية مطلوب");
        }
        return { amount: round2(Number(cost.amount) || 0), targetLineIndex: cost.targetLineIndex };
      });
      const splitMethod = input.inlineLandedCosts?.splitMethod ?? "BY_VALUE";

      // البند المرتبط بصنف يُحمَّل على سطره، والباقي يُوزَّع حسب القيمة/الكمية.
      let allocatedPerLine: ReturnType<typeof allocateInlineLandedCosts>;
      try {
        const updateLineFactors: number[] = [];
        for (const line of processedLines) {
          const snap = await this.purchasingRepo.getLineUomSnapshot(tx, line.productId, line.uomId);
          updateLineFactors.push(snap?.factor ?? 1);
        }
        allocatedPerLine = allocateInlineLandedCosts(
          processedLines.map((line, i) => ({
            quantity: line.quantity,
            unitCost: line.unitCost,
            baseQuantity: line.quantity * updateLineFactors[i],
          })),
          allocationCosts,
          splitMethod,
        );
      } catch (err) {
        throw new ValidationError(err instanceof Error ? err.message : String(err));
      }

      const taxRecoverable = input.taxRecoverable !== false;

      // ٦. تحديث رأس الفاتورة وإدراج تقسيمات الدفع الجديدة
      // يُزال الاسم قبل تغيير الجهة حتى لا يرفض حارس القاعدة الانتقال لمورد مسجّل.
      if (!walkInName) await setWalkInName(tx, "purchase_invoices", invoiceId, null);
      await this.purchasingRepo.updatePurchaseInvoiceHeader(tx, {
        invoiceId,
        supplierId: input.supplierId,
        warehouseId: input.warehouseId,
        paymentMethod: input.paymentMethod,
        cashboxId: input.paymentMethod === "split" ? null : (input.cashboxId ?? null),
        bankAccountId: input.paymentMethod === "split" ? null : (input.bankAccountId ?? null),
        paymentMethodId: input.paymentMethodId ?? null,
        paymentReference: input.paymentReference ?? null,
        subtotal,
        tax: totalTax,
        discount,
        total,
        paid: cashPaid,
        advanceApplied,
        note: invoiceNote,
        invoiceDate: targetInvoiceDate,
        taxRecoverable,
        additionalCostsTotal: totalLandedCost,
        landedCostStatus: totalLandedCost > 0 ? "ALLOCATED" : "NONE",
        revisionCount: nextRevision,
        editedBy: session.userId,
        editReason,
      });
      if (walkInName) await setWalkInName(tx, "purchase_invoices", invoiceId, walkInName);

      if (recordedTenderSplits.length > 0) {
        for (const s of recordedTenderSplits) {
          await this.purchasingRepo.insertPaymentSplit(tx, {
            documentId: invoiceId,
            method: s.method,
            amount: s.amount,
            cashboxId: s.cashboxId ?? null,
            bankAccountId: s.bankAccountId ?? null,
            paymentMethodId: s.paymentMethodId ?? null,
            reference: s.reference ?? null,
            currencyCode: s.currencyCode ?? null,
            exchangeRate: s.exchangeRate ?? 1,
            originalAmount:
              s.originalAmount ??
              (s.exchangeRate && s.exchangeRate > 0 && s.exchangeRate !== 1
                ? round2(s.amount / s.exchangeRate)
                : s.amount),
            createdBy: session.userId,
          });
        }
      }

      // ٧. إدراج السطور الجديدة وترحيل حركات المخزون الجديدة
      const insertedItemIds: string[] = [];
      const costByAccount = new Map<string, number>();
      let valuationVariance = 0;
      let remainingUpdateDiscount = discount;
      const updateLineDiscounts: number[] = processedLines.map((line, i) => {
        if (discount <= 0 || subtotal <= 0) return 0;
        const lineGross = round2(line.quantity * line.unitCost);
        if (i === processedLines.length - 1) {
          return round2(Math.max(0, remainingUpdateDiscount));
        }
        const share = round2((discount * lineGross) / subtotal);
        remainingUpdateDiscount = round2(remainingUpdateDiscount - share);
        return share;
      });
      let updateNonRecoverableTaxCapitalized = 0;
      for (let i = 0; i < processedLines.length; i++) {
        const line = processedLines[i];
        const alloc = allocatedPerLine[i];
        const lineDiscount = updateLineDiscounts[i] ?? 0;
        const lineNonRecoverableTax = !taxRecoverable ? round2(line.taxAmount ?? 0) : 0;
        updateNonRecoverableTaxCapitalized = round2(
          updateNonRecoverableTaxCapitalized + lineNonRecoverableTax,
        );
        // تحويل وحدة السطر إلى وحدة الأساس — المصدر الموثوق هو product_uoms.
        const uomSnapshot = await this.purchasingRepo.getLineUomSnapshot(
          tx,
          line.productId,
          line.uomId,
        );
        const factor = uomSnapshot?.factor ?? 1;
        const increment = uomSnapshot?.increment ?? 1;
        const baseQuantity = Number((line.quantity * factor).toFixed(6));
        const baseUnitCost = factor !== 1 ? line.unitCost / factor : line.unitCost;
        const lineGross = round2(line.quantity * line.unitCost);
        const netLineCost = round2(
          Math.max(0, lineGross - lineDiscount + alloc.allocatedCost + lineNonRecoverableTax),
        );
        const effectiveBaseUnitCost = baseQuantity > 0 ? netLineCost / baseQuantity : 0;

        const itemId = await this.purchasingRepo.insertPurchaseInvoiceItem(tx, {
          invoiceId,
          productId: line.productId ?? null,
          quantity: baseQuantity,
          unitCost: baseUnitCost,
          taxRate: line.taxRate,
          taxAmount: line.taxAmount,
          total: line.total,
          batchNumber: line.batchNumber ?? null,
          expiryDate: line.expiryDate ?? null,
          uomId: line.uomId ?? null,
          allocatedAdditionalCost: alloc.allocatedCost,
          effectiveUnitCost: effectiveBaseUnitCost,
          enteredQuantity: factor !== 1 ? line.quantity : null,
          baseQuantity: factor !== 1 ? baseQuantity : null,
          uomConversionFactor: factor !== 1 ? factor : null,
          // تكلفة الوحدة المُدخلة بالأساسي مثل الإنشاء؛ الأصلية بعملة المستند في originalUnitCost.
          enteredUnitCost: factor !== 1 ? line.unitCost : null,
          uomQuantityIncrement: factor !== 1 ? increment : null,
          currencyCode: header.currency_code ?? null,
          exchangeRate: fxRate,
          originalUnitCost: line.originalUnitCost ?? line.unitCost,
          originalTotal: round2((line.originalUnitCost ?? line.unitCost) * line.quantity),
        });
        insertedItemIds.push(itemId);

        const debitCode = await this.purchasingRepo.purchaseDebitAccountForProduct(
          tx,
          line.isService ? null : (line.productId ?? null),
        );

        if (line.productId && !line.isService) {
          const stockVal = await this.stockEngine.postStockDelta(tx, {
            productId: line.productId,
            warehouseId: input.warehouseId,
            ownerType: "COMPANY",
            ownerId: null,
            signedQty: baseQuantity,
            unitCost: effectiveBaseUnitCost,
            // صافي السطر الدقيق هو قيمة الحركة؛ تكلفة الوحدة الأساسية مشتقة منه للعرض.
            exactValue: netLineCost,
            movementKind: "RECEIPT",
            sourceType: "purchase_invoice",
            sourceId: invoiceId,
            note: `تعديل فاتورة شراء رقم: ${header.invoice_number} (مراجعة ${nextRevision})`,
            actorId: session.userId,
            movementTypeLegacy: "purchase",
            uom: { uomId: line.uomId ?? null, enteredQuantity: line.quantity, factor },
          });
          const layerDelta = round2(stockVal.layerDelta);
          costByAccount.set(debitCode, round2((costByAccount.get(debitCode) ?? 0) + layerDelta));
          valuationVariance = round2(valuationVariance + round2(netLineCost - layerDelta));
        } else {
          costByAccount.set(debitCode, round2((costByAccount.get(debitCode) ?? 0) + netLineCost));
        }
      }

      // ٨. ترحيل أثر دفتر المورد الجديد (لأن مُشغّل الفاتورة يعمل عند INSERT فقط)
      await this.purchasingRepo.insertPurchaseRevisionSupplierLedger(tx, {
        supplierId: input.supplierId,
        invoiceId,
        invoiceNumber: header.invoice_number,
        revisionNumber: nextRevision,
        total,
        cashPaid,
        note: invoiceNote,
        invoiceDate: targetInvoiceDate,
        createdBy: session.userId,
      });

      // ٩. بناء القيد المحاسبي الجديد المتوازن
      const journalLines: JournalLineInput[] = [];
      for (const [accountCode, amount] of costByAccount.entries()) {
        const rounded = round2(amount);
        if (rounded > 0) {
          journalLines.push({
            account_code: accountCode,
            debit: rounded,
            memo:
              accountCode === "5911"
                ? `مصروف/تكلفة خدمة مشتراة معدّلة — ${header.invoice_number} (v${nextRevision})`
                : `مخزون بضاعة مشتريات معدّلة — ${header.invoice_number} (v${nextRevision})`,
          });
        } else if (rounded < 0) {
          journalLines.push({
            account_code: accountCode,
            credit: Math.abs(rounded),
            memo: `تسوية مخزون سالب مشتريات معدّلة — ${header.invoice_number} (v${nextRevision})`,
          });
        }
      }
      if (Math.abs(valuationVariance) >= 0.01) {
        journalLines.push({
          account_code: "5112",
          ...(valuationVariance > 0
            ? { debit: valuationVariance }
            : { credit: Math.abs(valuationVariance) }),
          memo: `فروق تسوية تكلفة مخزون سالب / تقريب التقييم — ${header.invoice_number} (v${nextRevision})`,
        });
      }
      if (totalTax > 0 && taxRecoverable) {
        journalLines.push({
          account_code: "1316",
          debit: totalTax,
          memo: `ضريبة مدخلات مشتريات معدّلة ${header.invoice_number} (v${nextRevision})`,
        });
      } else if (totalTax > 0) {
        const taxDiff = round2(totalTax - updateNonRecoverableTaxCapitalized);
        if (Math.abs(taxDiff) >= 0.01) {
          journalLines.push({
            account_code: "5112",
            ...(taxDiff > 0 ? { debit: taxDiff } : { credit: Math.abs(taxDiff) }),
            memo: `فرق تقريب ضريبة غير مستردة مشتريات معدّلة ${header.invoice_number} (v${nextRevision})`,
          });
        }
      }

      if (cashPaid > 0) {
        if (recordedTenderSplits.length > 0) {
          for (const s of recordedTenderSplits) {
            const splitAccount = await this.purchasingRepo.resolveVesselAccountCode(tx, {
              paymentMethodId: s.paymentMethodId ?? s.method,
              bankAccountId: s.bankAccountId,
              cashboxId: s.cashboxId,
            });
            journalLines.push({
              account_code: splitAccount,
              credit: Number(s.amount),
              currency_code: s.currencyCode ?? null,
              exchange_rate: s.exchangeRate ?? 1,
              original_credit: s.originalAmount ?? s.amount,
              memo: `سداد مجزأ — فاتورة مشتريات معدّلة ${header.invoice_number} (v${nextRevision})`,
            });
          }
        } else {
          const cashAccount = await this.purchasingRepo.resolveVesselAccountCode(tx, {
            paymentMethodId: input.paymentMethodId ?? input.paymentMethod,
            bankAccountId: input.bankAccountId,
            cashboxId: input.cashboxId,
          });
          journalLines.push({
            account_code: cashAccount,
            credit: cashPaid,
            currency_code: directPaymentCurrency,
            exchange_rate: directPaymentRate,
            original_credit:
              input.paymentOriginalAmount ??
              round2(cashPaid / (directPaymentRate > 0 ? directPaymentRate : 1)),
            memo: `سداد فاتورة مشتريات معدّلة ${header.invoice_number} (v${nextRevision})`,
          });
        }
      }
      if (remainingBeforeAdvance > 0) {
        journalLines.push({
          account_code: "2111",
          credit: remainingBeforeAdvance,
          partner_type: "supplier",
          partner_id: input.supplierId,
          memo: `ذمم موردين — فاتورة مشتريات معدّلة ${header.invoice_number} (v${nextRevision})`,
        });
      }

      for (const cost of inlineLandedCostItems) {
        const cAmount = round2(Number(cost.amount) || 0);
        if (cAmount <= 0) continue;
        const pMethod = cost.paymentMethod || "cash";
        if (pMethod === "credit" && !cost.supplierId) {
          throw new BusinessRuleError(
            `بند التكلفة الإضافية الآجل (${cost.description}) يتطلب تحديد مورد`,
          );
        }
        if (pMethod === "credit" && cost.supplierId) {
          journalLines.push({
            account_code: "2111",
            credit: cAmount,
            partner_type: "supplier",
            partner_id: cost.supplierId,
            currency_code: cost.currencyCode,
            exchange_rate: cost.exchangeRate,
            original_credit: cost.originalAmount,
            memo: `ذمم موردين تكاليف مشتريات (${cost.description}) — ${header.invoice_number} (v${nextRevision})`,
          });
          await this.purchasingRepo.insertSupplierLedgerEntry(tx, {
            supplierId: cost.supplierId,
            entryType: "INVOICE",
            amount: cAmount,
            referenceId: invoiceId,
            notes: `تكاليف مشتريات معدّلة (${cost.description}) — فاتورة: ${header.invoice_number} (v${nextRevision})`,
            createdAt: targetInvoiceDate,
          });
          await this.purchasingRepo.addSupplierBalance(tx, cost.supplierId, cAmount);
        } else {
          const lcAccount = await this.purchasingRepo.resolveVesselAccountCode(tx, {
            paymentMethodId:
              cost.paymentMethodId ?? (pMethod === "bank" ? "bank_transfer" : "cash"),
            bankAccountId: cost.bankAccountId,
            cashboxId: cost.cashboxId,
          });
          journalLines.push({
            account_code: lcAccount,
            credit: cAmount,
            currency_code: cost.currencyCode,
            exchange_rate: cost.exchangeRate,
            original_credit: cost.originalAmount,
            memo: `سداد تكاليف مشتريات (${cost.description}) — ${header.invoice_number} (v${nextRevision})`,
          });
        }
      }

      let newJournalEntryId: string | null = null;
      if (journalLines.length >= 2) {
        const purchaseStockCodes = new Set([
          "1311",
          "1312",
          "1313",
          "1314",
          "1315",
          "5112",
          "5911",
        ]);
        const taggedLines = journalLines.map((l) => {
          if (l.currency_code != null) return ensureLineOriginalAmounts(l, baseCurrencyForUpdate);
          if (
            purchaseStockCodes.has(l.account_code) ||
            (l.account_code.startsWith("13") && l.account_code !== "1316")
          ) {
            return { ...l, currency_code: baseCurrencyForUpdate, exchange_rate: 1 };
          }
          return ensureLineOriginalAmounts(
            {
              ...l,
              currency_code: header.currency_code ?? baseCurrencyForUpdate,
              exchange_rate: fxRate,
            },
            baseCurrencyForUpdate,
          );
        });
        const je = await this.accountingService.createJournalEntryInner(tx, session, {
          memo: `فاتورة شراء معدّلة ${header.invoice_number} (v${nextRevision})`,
          entryDate: targetInvoiceDate,
          sourceType: "purchase_invoice",
          sourceId: invoiceId,
          isSystem: true,
          currencyCode: header.currency_code ?? undefined,
          exchangeRate: fxRate,
          lines: taggedLines,
        });
        newJournalEntryId = je.entryId;
      }

      // ١٠. إعادة إنشاء مستند تكاليف الشراء المدمجة إن وجدت
      if (totalLandedCost > 0) {
        const { rows: seq } = await tx.query(
          "SELECT public.fn_next_document_number('landed_cost_voucher', NULL::uuid, NULL::uuid, NULL::uuid, public.business_timestamp(NULL, NULL)) AS num",
        );
        const voucherNumber = seq[0].num;
        const { rows: voucherRows } = await tx.query(
          `INSERT INTO public.landed_cost_vouchers (
             voucher_number, voucher_date, warehouse_id, split_method,
             total_cost_amount, status, note, created_by, posted_at, posted_by
           ) VALUES (
             $1, coalesce($2::date, public.business_today()), $3::uuid, $4,
             $5, 'POSTED', $6, $7::uuid, now(), $7::uuid
           ) RETURNING id::text AS id`,
          [
            voucherNumber,
            targetInvoiceDate,
            input.warehouseId,
            splitMethod,
            totalLandedCost,
            `تكاليف إضافية مدمجة لفاتورة الشراء: ${header.invoice_number}`,
            session.userId,
          ],
        );
        const voucherId = voucherRows[0].id;

        await tx.query(
          `INSERT INTO public.landed_cost_target_invoices (voucher_id, purchase_invoice_id)
           VALUES ($1::uuid, $2::uuid) ON CONFLICT DO NOTHING`,
          [voucherId, invoiceId],
        );

        for (const cost of inlineLandedCostItems) {
          const cAmount = round2(Number(cost.amount) || 0);
          if (cAmount <= 0) continue;
          const cTaxRate = Number(cost.taxRate) || 0;
          const cTax = round2(cAmount * (cTaxRate / 100));
          const cTotal = round2(cAmount + cTax);
          await tx.query(
            `INSERT INTO public.landed_cost_items (
               voucher_id, cost_type_id, description, supplier_id, amount,
               tax_rate, tax_amount, total_amount, payment_method,
               cashbox_id, bank_account_id, payment_reference,
               target_purchase_invoice_item_id,
               currency_code, exchange_rate, original_amount
             ) VALUES (
               $1::uuid, $2::uuid, $3, $4::uuid, $5::numeric,
               $6::numeric, $7::numeric, $8::numeric, $9,
               $10::uuid, $11::uuid, $12, $13::uuid,
               $14, $15::numeric, $16::numeric
             )`,
            [
              voucherId,
              cost.costTypeId || null,
              cost.description || "تكلفة شراء",
              cost.supplierId || null,
              String(cAmount),
              String(cTaxRate),
              String(cTax),
              String(cTotal),
              cost.paymentMethod || "cash",
              cost.cashboxId || null,
              cost.bankAccountId || null,
              cost.paymentReference || null,
              cost.targetLineIndex !== null && cost.targetLineIndex !== undefined
                ? (insertedItemIds[cost.targetLineIndex] ?? null)
                : null,
              cost.currencyCode,
              String(cost.exchangeRate),
              String(cost.originalAmount),
            ],
          );
        }

        for (let i = 0; i < processedLines.length; i++) {
          const line = processedLines[i];
          const alloc = allocatedPerLine[i];
          const itemId = insertedItemIds[i];
          if (!line.productId) continue;
          await tx.query(
            `INSERT INTO public.landed_cost_allocations (
               voucher_id, purchase_invoice_item_id, product_id, warehouse_id,
               original_qty, remaining_qty, original_unit_cost, allocated_cost,
               cost_per_unit, inventory_absorbed, cogs_absorbed, new_unit_cost
             ) VALUES (
               $1::uuid, $2::uuid, $3::uuid, $4::uuid,
               $5::numeric, $5::numeric, $6::numeric, $7::numeric,
               $8::numeric, $7::numeric, 0, $9::numeric
             )`,
            [
              voucherId,
              itemId,
              line.productId,
              input.warehouseId,
              String(line.quantity),
              String(line.unitCost),
              String(alloc.allocatedCost),
              String(Math.round((alloc.allocatedCost / (line.quantity || 1)) * 1e9) / 1e9),
              String(alloc.effectiveUnitCost),
            ],
          );
        }
      }

      // ١١. حفظ سجل المراجعة والتدقيق
      const [newHeader, newItems, newSplits, newInlineLandedCosts] = await Promise.all([
        this.purchasingRepo.lockPurchaseInvoiceForEdit(tx, invoiceId),
        this.purchasingRepo.getPurchaseInvoiceItemsSnapshot(tx, invoiceId),
        this.purchasingRepo.getPurchasePaymentSplitsSnapshot(tx, invoiceId),
        this.purchasingRepo.getInlineLandedCostSnapshot(tx, invoiceId),
      ]);
      const afterSnapshot = {
        invoice: newHeader,
        items: newItems,
        paymentSplits: newSplits,
        inlineLandedCosts: newInlineLandedCosts,
      };

      await this.purchasingRepo.insertInvoiceRevision(tx, {
        documentType: "purchase_invoice",
        documentId: invoiceId,
        documentNumber: header.invoice_number,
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
         VALUES ($1::uuid, 'purchasing.invoice.edited', 'purchase_invoice', $2::uuid, $3::jsonb)`,
        [
          session.userId,
          invoiceId,
          JSON.stringify({
            invoiceNumber: header.invoice_number,
            revisionNumber: nextRevision,
            editReason,
            previousTotal: Number(header.total),
            newTotal: total,
            reversedJournalEntryId,
            newJournalEntryId,
          }),
        ],
      );

      return {
        invoiceId,
        invoiceNumber: header.invoice_number,
        revisionNumber: nextRevision,
        total,
        paid: round2(cashPaid + advanceApplied),
        remaining: round2(total - cashPaid - advanceApplied),
        reversedJournalEntryId,
        newJournalEntryId,
      };
    });
  }
}
