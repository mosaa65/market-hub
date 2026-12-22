/**
 * Market-Hub ERP — Sales invoice, two selling modes.
 *
 * THE TWO MODES ARE DIFFERENT ACTS, NOT TWO SKINS ON ONE FORM
 * ----------------------------------------------------------
 * POS sells a KNOWN product: the operator scans or picks it, and price, tax
 * rate, unit and stock effect are all properties of that product. The only
 * thing the operator supplies is a quantity.
 *
 * A milling ticket sells a SERVICE whose terms are negotiated at the counter:
 * how much grain, ground to what grade, into how many sacks, and at what fee.
 * None of that exists in the catalogue, because it is particular to this
 * customer on this day.
 *
 * Forcing the second through the first is what produces a "service product"
 * created on the fly for every sale, which then pollutes the catalogue with
 * hundreds of near-identical entries and makes every margin report useless.
 * The engine already supports an ad-hoc service line - `resolve_sale_line`
 * returns AD_HOC_SERVICE with stock effect NONE when there is no product id -
 * so the ticket mode uses that deliberately rather than fighting it.
 *
 * A NOTE ON WHAT THE TICKET DOES NOT DO
 * -------------------------------------
 * A milling ticket here is a SERVICE sale: the mill charges for grinding and
 * does not transfer ownership of any stock. If the customer is depositing
 * their own grain and collecting their own flour, that is custody, and it is
 * handled by the milling desk with its own documents - not by a sale. Mixing
 * the two would put customer grain through the mill's revenue, which is the
 * one thing the whole custody design exists to prevent.
 */
import { supabase } from "@/integrations/supabase/client";
import { executeSale } from "@/lib/api/sales-bridge";
import { toCreateSaleItems } from "./sale-payload";
import { formatUnitLabel } from "@/lib/unit-label";
import { todayKey } from "@/lib/time/business-date";
import { formatAmountNumber } from "@/lib/format-preferences";
import { splitCashTenderTotal } from "@/lib/payments/split-tenders";

const db = supabase as any;

/**
 * The value a document stores.
 *
 * Kept as a union of the ENUM's own labels — NOT widened to `string` — because
 * `createSalesInvoice` passes it straight to a Postgres function that casts to
 * the payment_method type. A named Yemeni method such as بنك الكريمي is
 * converted to its stored value by `toLegacyPaymentValue` at the call site, so
 * this type stays an honest description of what the column can hold.
 */
export type PaymentMethod = "cash" | "card" | "bank_transfer" | "credit" | "mobile_money" | "split";

/** A ready-made catalogue line, as POS sells it. */
export interface CatalogLine {
  kind: "catalog";
  product_id: string;
  name: string;
  sku?: string | null;
  quantity: number;
  unit_price: number;
  tax_rate: number;
  unit_label?: string | null;
  uom_id?: string | null;
  batch_id?: string | null;
  batch_number?: string | null;
  is_service?: boolean;
}

/**
 * A negotiated service line, as a milling ticket sells it.
 *
 * `product_id` is deliberately absent and stays absent: the line is priced by
 * the terms on it, and `name` is what the customer sees on the invoice.
 */
export interface ServiceLineInput {
  kind: "service";
  name: string;
  quantity: number;
  unit_price: number;
  tax_rate?: number;
  /** Free-form detail printed under the line: grade, sacks, fee basis. */
  detail?: string;
}

export type InvoiceLine = CatalogLine | ServiceLineInput;

/** Map the invoice's view model to the camelCase server-function contract. */
export interface CreateSalesInvoiceInput {
  warehouseId: string;
  customerId?: string | null;
  /** اسم عابر على فاتورة العميل النقدي — بلا حساب ولا رصيد. */
  walkInName?: string | null;
  saleDate?: string;
  paymentMethod: PaymentMethod;
  paid: number;
  discount?: number;
  note?: string;
  /** عملة الفاتورة (ISO 4217) وسعر الصرف المجمّد مقابل العملة الأساسية (اختياريان). */
  currencyCode?: string | null;
  exchangeRate?: number | null;
  paymentCurrencyCode?: string | null;
  paymentExchangeRate?: number | null;
  paymentOriginalAmount?: number | null;
  lines: InvoiceLine[];
  cashboxId?: string | null;
  bankAccountId?: string | null;
  paymentMethodId?: string | null;
  paymentReference?: string | null;
  chequeNumber?: string | null;
  chequeBank?: string | null;
  chequeDueDate?: string | null;
  chequeDrawer?: string | null;
  paymentSplits?:
    | {
        method: string;
        amount: number;
        payment_method_id?: string;
        cashboxId?: string | null;
        bankAccountId?: string | null;
        reference?: string | null;
        /** عملة قسط الدفع وسعره ومبلغه الأصلي (مستقلة عن عملة الفاتورة). */
        currencyCode?: string | null;
        exchangeRate?: number | null;
        originalAmount?: number | null;
      }[]
    | null;
}

export interface SalesInvoiceResult {
  ok: boolean;
  message?: string;
  invoiceId?: string;
  invoiceNumber?: string;
  total?: number;
  paid?: number;
}

/* ------------------------------------------------------------------ reads */

/** Products the mill can actually sell: sellable, active, company-owned. */
export async function fetchSellableProducts(
  warehouseId?: string,
  lang: "ar" | "en" = "ar",
  includeCost = false,
) {
  const { data, error } = await db
    .from("products")
    .select(
      `id, sku, barcode, name, name_ar, sale_price, ${includeCost ? "cost_price, " : ""}tax_rate, unit_id, item_class, item_nature, inventory_policy, tracking, batch_dispatch_strategy, is_service, is_active, unit:units!products_unit_id_fkey(name, name_ar, short_name)`,
    )
    .eq("is_active", true)
    .eq("is_sellable", true)
    .order("name_ar");

  if (error) throw new Error(`تعذّر تحميل الأصناف القابلة للبيع: ${error.message}`);
  const rows = (data ?? []) as any[];

  // Stock on hand, when a warehouse is known, so the operator sees what can
  // actually leave today rather than discovering it at posting time.
  const onHand: Record<string, number> = {};
  if (warehouseId) {
    const { data: inv, error: inventoryError } = await db
      .from("stock_positions")
      .select("item_id, quantity, is_company_owned")
      .eq("warehouse_id", warehouseId);
    if (inventoryError) {
      throw new Error(`تعذّر تحميل رصيد المستودع: ${inventoryError.message}`);
    }
    for (const r of (inv ?? []) as any[]) {
      if (r.is_company_owned) {
        onHand[r.item_id] = (onHand[r.item_id] ?? 0) + Number(r.quantity ?? 0);
      }
    }
  }

  const saleUomsByProduct = new Map<string, SellableUom[]>();
  const barcodeByUom = new Map<string, string[]>();
  const basePrices = new Map<string, number>();
  const baseCosts = new Map<string, number>();
  if (rows.length) {
    const ids = rows.map((row) => row.id);
    const [uomResult, companyPriceResult] = await Promise.all([
      db
        .from("product_uoms")
        .select(
          "id, product_id, unit_id, factor_to_base, quantity_increment, can_sell, is_default_sale, unit:units!product_uoms_unit_id_fkey(name, name_ar, short_name)",
        )
        .in("product_id", ids)
        .eq("is_active", true)
        .eq("can_sell", true),
      db
        .from("company_items")
        .select(`item_id, default_sale_price${includeCost ? ", default_cost" : ""}`)
        .eq("company_id", 1)
        .eq("is_active", true)
        .in("item_id", ids),
    ]);
    const missingUomSchema =
      uomResult.error && ["42P01", "PGRST205"].includes(uomResult.error.code ?? "");
    if (uomResult.error && !missingUomSchema)
      throw new Error(`تعذّر تحميل وحدات البيع: ${uomResult.error.message}`);
    if (companyPriceResult.error)
      throw new Error(`تعذّر تحميل أسعار المنشأة: ${companyPriceResult.error.message}`);
    for (const row of companyPriceResult.data ?? []) {
      if (row.default_sale_price != null)
        basePrices.set(row.item_id, Number(row.default_sale_price));
    }
    if (includeCost) {
      for (const row of companyPriceResult.data ?? []) {
        const cost =
          row.default_cost ?? rows.find((product) => product.id === row.item_id)?.cost_price;
        if (cost != null) baseCosts.set(row.item_id, Number(cost));
      }
      for (const product of rows) {
        if (!baseCosts.has(product.id) && product.cost_price != null)
          baseCosts.set(product.id, Number(product.cost_price));
      }
    }
    if (!missingUomSchema && uomResult.data?.length) {
      const uomIds = uomResult.data.map((row: any) => row.id);
      const [priceResult, barcodeResult] = await Promise.all([
        db
          .from("product_uom_prices")
          .select(`product_uom_id, sale_price${includeCost ? ", purchase_price" : ""}`)
          .in("product_uom_id", uomIds)
          .eq("company_id", 1),
        db
          .from("product_uom_barcodes")
          .select("product_uom_id, barcode")
          .in("product_uom_id", uomIds)
          .eq("company_id", 1)
          .eq("is_active", true),
      ]);
      if (priceResult.error)
        throw new Error(`تعذّر تحميل أسعار وحدات البيع: ${priceResult.error.message}`);
      if (barcodeResult.error)
        throw new Error(`تعذّر تحميل باركودات وحدات البيع: ${barcodeResult.error.message}`);
      const prices = new Map<string, number>();
      const costs = new Map<string, number>();
      for (const row of priceResult.data ?? [])
        if (row.sale_price != null) prices.set(row.product_uom_id, Number(row.sale_price));
      if (includeCost) {
        for (const row of priceResult.data ?? [])
          if (row.purchase_price != null) costs.set(row.product_uom_id, Number(row.purchase_price));
      }
      for (const row of barcodeResult.data ?? []) {
        const list = barcodeByUom.get(row.product_uom_id) ?? [];
        list.push(row.barcode);
        barcodeByUom.set(row.product_uom_id, list);
      }
      for (const row of uomResult.data as any[]) {
        const basePrice =
          basePrices.get(row.product_id) ??
          Number(rows.find((product) => product.id === row.product_id)?.sale_price ?? 0);
        const baseCost = baseCosts.get(row.product_id);
        const unit = row.unit;
        const list = saleUomsByProduct.get(row.product_id) ?? [];
        list.push({
          unit_id: row.unit_id,
          factor_to_base: Number(row.factor_to_base),
          sale_price: prices.get(row.id) ?? basePrice * Number(row.factor_to_base),
          ...(includeCost
            ? { cost_price: costs.get(row.id) ?? (baseCost ?? 0) * Number(row.factor_to_base) }
            : {}),
          quantity_increment: Number(row.quantity_increment ?? 1),
          label: unit
            ? formatUnitLabel(
                lang === "ar" ? unit.name_ar || unit.name : unit.name || unit.name_ar,
                unit.short_name,
              )
            : "",
          is_default_sale: row.is_default_sale === true,
          barcodes: barcodeByUom.get(row.id) ?? [],
        });
        saleUomsByProduct.set(row.product_id, list);
      }
    }
  }

  return rows.map((r) => {
    const secondaryUoms = saleUomsByProduct.get(r.id) ?? [];
    const basePrice = basePrices.get(r.id) ?? Number(r.sale_price ?? 0);
    const baseCost = includeCost ? (baseCosts.get(r.id) ?? Number(r.cost_price ?? 0)) : undefined;
    const baseUnitLabel = r.unit
      ? r.unit.short_name ||
        (lang === "ar" ? r.unit.name_ar || r.unit.name : r.unit.name || r.unit.name_ar)
      : null;
    const hasSecondaryDefault = secondaryUoms.some((unit) => unit.is_default_sale);
    const baseUom: SellableUom = {
      unit_id: r.unit_id || "",
      factor_to_base: 1,
      sale_price: basePrice,
      ...(includeCost ? { cost_price: baseCost } : {}),
      quantity_increment: 1,
      label: baseUnitLabel || (lang === "ar" ? "وحدة الأساس" : "Base unit"),
      ...(includeCost ? { cost_price: baseCost } : {}),
      is_default_sale: !hasSecondaryDefault,
      barcodes: r.barcode ? [r.barcode] : [],
    };
    const saleUoms = [
      baseUom,
      ...secondaryUoms.filter((unit) => unit.unit_id && unit.unit_id !== r.unit_id),
    ];
    const defaultUom = saleUoms.find((unit) => unit.is_default_sale) ?? saleUoms[0];
    return {
      id: r.id as string,
      sku: r.sku as string | null,
      barcode: r.barcode as string | null,
      name: (r.name_ar || r.name) as string,
      sale_price: defaultUom?.sale_price ?? basePrice,
      ...(includeCost ? { cost_price: baseCost } : {}),
      tax_rate: Number(r.tax_rate ?? 0),
      unit_id: r.unit_id as string | null,
      base_unit_label: baseUnitLabel,
      sale_uoms: saleUoms,
      default_sales_uom_id: defaultUom?.unit_id ?? r.unit_id,
      default_sales_factor: defaultUom?.factor_to_base ?? 1,
      default_unit_label: defaultUom?.label ?? baseUnitLabel,
      item_class: (r.item_class ?? (r.is_service ? "SERVICE" : null)) as string | null,
      item_nature: (r.item_nature ?? (r.is_service ? "SERVICE" : null)) as string | null,
      inventory_policy: r.inventory_policy as string | null,
      is_service: r.is_service as boolean | null,
      tracking: r.tracking as string | null,
      batch_dispatch_strategy: r.batch_dispatch_strategy as "FEFO" | "FIFO" | "MANUAL" | null,
      on_hand: onHand[r.id] ?? 0,
    };
  });
}

export interface SellableUom {
  unit_id: string;
  factor_to_base: number;
  sale_price: number;
  cost_price?: number;
  quantity_increment: number;
  label: string;
  is_default_sale: boolean;
  barcodes: string[];
}

export interface SellableProduct {
  id: string;
  sku: string | null;
  barcode: string | null;
  name: string;
  sale_price: number;
  cost_price?: number;
  tax_rate: number;
  unit_id: string | null;
  item_class: string | null;
  item_nature: string | null;
  inventory_policy: string | null;
  is_service?: boolean | null;
  tracking?: string | null;
  batch_dispatch_strategy?: "FEFO" | "FIFO" | "MANUAL" | null;
  on_hand: number;
  base_unit_label: string | null;
  sale_uoms: SellableUom[];
  default_sales_uom_id: string | null;
  default_sales_factor: number;
  default_unit_label: string | null;
}

/**
 * Service products already in the catalogue, for the ticket mode's fee.
 *
 * Offered as a starting point, never as a constraint: a ticket can still be
 * priced freely, because the fee for grinding a specific customer's grain is
 * a negotiation, not a catalogue lookup.
 */
async function fetchMillingServices() {
  const { data, error } = await db
    .from("products")
    .select("id, sku, name, name_ar, sale_price, tax_rate")
    .eq("item_nature", "SERVICE")
    .eq("is_active", true)
    .order("sku");

  if (error) throw new Error(`تعذّر تحميل خدمات الطحن: ${error.message}`);
  return ((data ?? []) as any[]).map((r) => ({
    id: r.id as string,
    sku: r.sku as string | null,
    name: (r.name_ar || r.name) as string,
    sale_price: Number(r.sale_price ?? 0),
    tax_rate: Number(r.tax_rate ?? 0),
  }));
}

/* ----------------------------------------------------------------- writes */

export async function createSalesInvoice(
  input: CreateSalesInvoiceInput,
): Promise<SalesInvoiceResult> {
  try {
    if (!input.warehouseId) throw new Error("المستودع غير محدد.");
    if (!input.lines.length) throw new Error("أضف بنداً واحداً على الأقل.");

    // The engine accepts an ad-hoc service line with a NULL product_id, and
    // that is exactly what a negotiated milling ticket is. Sending a made-up
    // product id here would be rejected by resolve_sale_line, and creating a
    // throwaway product for each sale would fill the catalogue with noise.
    const items = toCreateSaleItems(input.lines);

    const paymentSplits = (input.paymentSplits ?? []).filter((line) => Number(line.amount) > 0);

    // A credit sale collects nothing; every other method records what was
    // actually received and leaves the remainder as a receivable. Deriving
    // this here rather than trusting the form keeps the ledger and the invoice
    // from disagreeing.
    // In a split, only real tender channels are cash received. "From customer
    // credit" and "deferred" lines are allocation instructions the server
    // settles against the customer account, so they never count as paid.
    const paid = paymentSplits.length
      ? splitCashTenderTotal(paymentSplits)
      : input.paymentMethod === "credit"
        ? 0
        : Math.max(0, Math.min(Number(input.paid) || 0, Number.MAX_SAFE_INTEGER));

    const saleArgs = {
      warehouseId: input.warehouseId,
      customerId: input.customerId || null,
      walkInName: input.walkInName || null,
      paymentMethod: paymentSplits.length > 1 ? "split" : input.paymentMethod,
      cashboxId: paymentSplits.length > 1 ? null : input.cashboxId || null,
      bankAccountId: paymentSplits.length > 1 ? null : input.bankAccountId || null,
      paymentMethodId: paymentSplits.length > 1 ? null : input.paymentMethodId || null,
      paymentReference: input.paymentReference || null,
      paid,
      discount: Number(input.discount ?? 0),
      note: input.note ?? null,
      saleDate: input.saleDate ?? todayKey(),
      currencyCode: input.currencyCode ?? null,
      exchangeRate: input.exchangeRate ?? null,
      paymentCurrencyCode: input.paymentCurrencyCode ?? null,
      paymentExchangeRate: input.paymentExchangeRate ?? null,
      paymentOriginalAmount: input.paymentOriginalAmount ?? null,
      paymentSplits: paymentSplits.map((line) => ({
        method: line.method,
        amount: Number(line.amount),
        paymentMethodId: line.payment_method_id || line.method,
        cashboxId: line.cashboxId || null,
        bankAccountId: line.bankAccountId || null,
        reference: line.reference || null,
        currencyCode: line.currencyCode ?? null,
        exchangeRate: line.exchangeRate ?? null,
        originalAmount: line.originalAmount ?? null,
      })),
      items,
    };
    // مسار موحد عبر العميل الجديد — الخادم يحفظ الصندوق/البنك/المرجع ذرياً مع الفاتورة
    const res = await executeSale(saleArgs as any);
    const invoiceId = res.invoiceId;

    // Register cheque if payment is cheque and cheque number was provided
    if (
      (input.paymentMethod === ("cheque" as any) || input.chequeNumber) &&
      input.chequeNumber &&
      paid > 0
    ) {
      try {
        await db.from("cheques_register").insert({
          cheque_number: input.chequeNumber,
          bank_name: input.chequeBank || "شيك مصرفي",
          drawer_name: input.chequeDrawer || null,
          due_date: input.chequeDueDate || todayKey(),
          amount: paid,
          status: "UNDER_COLLECTION",
          customer_id: input.customerId || null,
          invoice_id: invoiceId,
          notes: input.note || null,
        });
      } catch (chequeErr) {
        console.warn("Cheque registration skipped or table not ready:", chequeErr);
      }
    }

    const { data: inv } = await db
      .from("sales_invoices")
      .select("invoice_number, total, paid")
      .eq("id", invoiceId)
      .maybeSingle();

    return {
      ok: true,
      invoiceId,
      invoiceNumber: inv?.invoice_number ?? invoiceId.slice(0, 8),
      total: Number(inv?.total ?? 0),
      paid: Number(inv?.paid ?? res.paid ?? 0),
    };
  } catch (err: any) {
    return { ok: false, message: err.message || "تعذّر إصدار الفاتورة." };
  }
}

/* ---------------------------------------------------------------- helpers */

export function lineTotal(l: InvoiceLine): number {
  return Number(l.quantity) * Number(l.unit_price);
}

function invoiceTotals(lines: InvoiceLine[], discount = 0) {
  const subtotal = lines.reduce((s, l) => s + lineTotal(l), 0);
  const tax = 0; // tax_rate is per line and settled by the engine at posting
  const total = Math.max(0, subtotal - discount);
  return { subtotal, tax, total };
}

const yer = (v: number | null | undefined) => `${formatAmountNumber(v ?? 0)} ر.ي`;
