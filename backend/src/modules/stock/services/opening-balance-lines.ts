export type OpeningBalanceSection =
  | "STOCK"
  | "RECEIVABLE"
  | "PAYABLE"
  | "CURRENT_ASSET"
  | "CASH"
  | "BANK"
  | "ASSET"
  | "LIABILITY"
  | "CAPITAL";

export interface OpeningBalanceLineInput {
  section: OpeningBalanceSection;
  side: "DEBIT" | "CREDIT";
  amount: number;
  description: string;
  product_id: string | null;
  warehouse_id: string | null;
  customer_id: string | null;
  supplier_id: string | null;
  cashbox_id: string | null;
  bank_account_id: string | null;
  ref_type: string | null;
  ref_id: string | null;
  quantity: number | null;
  unit_cost: number | null;
  ledger_account_code: string | null;
  /** M4 (النموذج B): عملة السطر النقدي — إلزامية لسطور CASH/BANK. */
  currency_code: string | null;
  /** سعر الصرف المجمّد إلى العملة الأساسية (1 للأساسية). */
  exchange_rate: number | null;
  /** المبلغ الأصلي بعملة السطر قبل التحويل. */
  original_amount: number | null;
}

type RawOpeningBalanceLine = Record<string, unknown> & {
  section?: unknown;
  side?: unknown;
  amount?: unknown;
  debit?: unknown;
  credit?: unknown;
};

const SECTIONS = new Set<OpeningBalanceSection>([
  "STOCK",
  "RECEIVABLE",
  "PAYABLE",
  "CURRENT_ASSET",
  "CASH",
  "BANK",
  "ASSET",
  "LIABILITY",
  "CAPITAL",
]);

const NATURAL_DEBIT_SECTIONS = new Set<OpeningBalanceSection>([
  "STOCK",
  "RECEIVABLE",
  "CURRENT_ASSET",
  "CASH",
  "BANK",
  "ASSET",
]);

function cents(value: unknown, label: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new Error(`${label} must be a finite number`);
  return Math.round((parsed + Number.EPSILON) * 100);
}

function optionalNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed))
    throw new Error("Opening balance quantity and cost must be numbers");
  return parsed;
}

function optionalString(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  return String(value);
}

function field(line: RawOpeningBalanceLine, snake: string, camel: string): unknown {
  return line[snake] ?? line[camel];
}

function normalizeLine(
  raw: unknown,
  index: number,
  baseCurrency?: string | null,
): OpeningBalanceLineInput {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`Opening balance line ${index + 1} is invalid`);
  }

  const line = raw as RawOpeningBalanceLine;
  const section = String(line.section ?? "") as OpeningBalanceSection;
  if (!SECTIONS.has(section))
    throw new Error(`Opening balance line ${index + 1} has an invalid section`);

  const debit = line.debit == null || line.debit === "" ? 0 : cents(line.debit, "Debit");
  const credit = line.credit == null || line.credit === "" ? 0 : cents(line.credit, "Credit");
  if (debit > 0 && credit > 0) {
    throw new Error(`Opening balance line ${index + 1} cannot have both debit and credit`);
  }

  const amountValue = line.amount ?? (credit > 0 ? credit / 100 : debit / 100);
  const amountCents = cents(amountValue, "Opening balance amount");
  if (amountCents <= 0)
    throw new Error(`Opening balance line ${index + 1} must be greater than zero`);

  const side =
    line.side === "DEBIT" || line.side === "CREDIT"
      ? line.side
      : credit > 0
        ? "CREDIT"
        : debit > 0
          ? "DEBIT"
          : NATURAL_DEBIT_SECTIONS.has(section)
            ? "DEBIT"
            : "CREDIT";

  const productId = optionalString(field(line, "product_id", "productId"));
  const warehouseId = optionalString(field(line, "warehouse_id", "warehouseId"));
  const customerId = optionalString(field(line, "customer_id", "customerId"));
  const supplierId = optionalString(field(line, "supplier_id", "supplierId"));
  if (section === "STOCK" && (!productId || !warehouseId)) {
    throw new Error("Stock opening lines require a product and warehouse");
  }
  if (section === "STOCK" && (optionalNumber(line.quantity) ?? 0) <= 0) {
    throw new Error("Stock opening lines require a positive quantity");
  }
  if (section === "STOCK") {
    // قيمة بند المخزون في القيد يجب أن تساوي الكمية × تكلفة الوحدة، وإلا اختلف
    // رصيد حساب المخزون في الأستاذ العام عن قيمة طبقة التكلفة في المخزون.
    const qty = optionalNumber(line.quantity) ?? 0;
    const unitCost = optionalNumber(field(line, "unit_cost", "unitCost"));
    if (unitCost === null || unitCost <= 0) {
      throw new Error(
        `Opening balance line ${index + 1}: stock lines require a positive unit cost`,
      );
    }
    const expected = Math.round(qty * unitCost * 100) / 100;
    if (Math.abs(expected - amountCents / 100) > 0.01) {
      throw new Error(
        `Opening balance line ${index + 1}: stock amount ${amountCents / 100} must equal quantity × unit cost (${expected})`,
      );
    }
  }
  if (section === "RECEIVABLE" && !customerId) {
    throw new Error("Customer receivable lines require a customer");
  }
  if (section === "PAYABLE" && !supplierId) {
    throw new Error("Supplier payable lines require a supplier");
  }

  const accountCode = optionalString(field(line, "ledger_account_code", "ledgerAccountCode"));
  if (section === "CURRENT_ASSET" && !accountCode) {
    throw new Error("Current asset lines require a ledger account");
  }

  // M4 (النموذج B / H-7): أي سطر نقدي (CASH/BANK) يجب أن يحمل عملته صراحةً حتى بلا وعاء محدد.
  const cashboxId = optionalString(field(line, "cashbox_id", "cashboxId"));
  const bankAccountId = optionalString(field(line, "bank_account_id", "bankAccountId"));
  const isCashLine = section === "CASH" || section === "BANK";
  const currencyCode =
    optionalString(field(line, "currency_code", "currencyCode"))
      ?.trim()
      .toUpperCase() ?? null;
  if (isCashLine && !currencyCode) {
    throw new Error(
      `Opening balance line ${index + 1}: cash/bank lines require a currency (multi-currency cashbox)`,
    );
  }
  const exchangeRateRaw = optionalNumber(field(line, "exchange_rate", "exchangeRate"));
  const originalAmountRaw = optionalNumber(field(line, "original_amount", "originalAmount"));
  if (!isCashLine && (currencyCode || exchangeRateRaw != null || originalAmountRaw != null)) {
    throw new Error(
      `Opening balance line ${index + 1}: currency fields are only valid on cash/bank lines`,
    );
  }
  if (currencyCode && !/^[A-Z]{3}$/.test(currencyCode)) {
    throw new Error(`Opening balance line ${index + 1}: invalid currency code ${currencyCode}`);
  }
  // H-7: لا يُفترض سعر 1 صامتًا لعملة أجنبية — العملة غير الأساسية تتطلب سعر صرف > 0 صريحًا.
  // حين تُعرف العملة الأساسية: تطابقها ⇒ السعر 1 (ولا يُقبل سعر غير 1)، وغيرها ⇒ يتطلب سعرًا صريحًا.
  // وحين لا تُعرف: أي عملة تتطلب سعرًا صريحًا (لا افتراض 1).
  const base = baseCurrency ? baseCurrency.trim().toUpperCase() : null;
  if (currencyCode && exchangeRateRaw == null) {
    if (base && currencyCode === base) {
      // العملة الأساسية بسعر 1 — مسموح.
    } else {
      throw new Error(
        `Opening balance line ${index + 1}: currency ${currencyCode} requires an explicit positive exchange rate` +
          (base ? ` (base currency is ${base})` : ""),
      );
    }
  }
  if (exchangeRateRaw != null && (!(exchangeRateRaw > 0) || !Number.isFinite(exchangeRateRaw))) {
    throw new Error(`Opening balance line ${index + 1}: exchange rate must be positive`);
  }
  if (
    currencyCode != null &&
    base != null &&
    currencyCode === base &&
    exchangeRateRaw != null &&
    exchangeRateRaw !== 1
  ) {
    throw new Error(
      `Opening balance line ${index + 1}: base currency ${currencyCode} must use exchange rate 1`,
    );
  }
  const exchangeRate =
    currencyCode != null ? (base != null && currencyCode === base ? 1 : exchangeRateRaw) : null;
  const originalAmount = currencyCode != null ? (originalAmountRaw ?? amountCents / 100) : null;

  return {
    section,
    side,
    amount: amountCents / 100,
    description: String(line.description ?? section),
    product_id: productId,
    warehouse_id: warehouseId,
    customer_id: customerId,
    supplier_id: supplierId,
    cashbox_id: cashboxId,
    bank_account_id: bankAccountId,
    ref_type: optionalString(field(line, "ref_type", "refType")),
    ref_id: optionalString(field(line, "ref_id", "refId")),
    quantity: optionalNumber(line.quantity),
    unit_cost: optionalNumber(field(line, "unit_cost", "unitCost")),
    ledger_account_code: accountCode ?? (section === "CAPITAL" ? "3111" : null),
    currency_code: currencyCode,
    exchange_rate: exchangeRate,
    original_amount: originalAmount,
  };
}

export function normalizeAndBalanceOpeningLines(
  input: unknown,
  baseCurrency?: string | null,
): OpeningBalanceLineInput[] {
  if (!Array.isArray(input) || input.length === 0) {
    throw new Error("Add at least one opening balance line");
  }

  const lines = input.map((raw, index) => normalizeLine(raw, index, baseCurrency));
  const debitCents = lines.reduce(
    (total, line) => total + (line.side === "DEBIT" ? cents(line.amount, "Amount") : 0),
    0,
  );
  const creditCents = lines.reduce(
    (total, line) => total + (line.side === "CREDIT" ? cents(line.amount, "Amount") : 0),
    0,
  );
  const difference = debitCents - creditCents;

  if (difference !== 0) {
    if (!lines.some((line) => line.section !== "CAPITAL")) {
      throw new Error(
        "Opening balances need at least one asset or liability line to balance capital",
      );
    }
    lines.push({
      section: "CAPITAL",
      side: difference > 0 ? "CREDIT" : "DEBIT",
      amount: Math.abs(difference) / 100,
      description: "رأس المال الموازن للقيد الافتتاحي",
      product_id: null,
      warehouse_id: null,
      customer_id: null,
      supplier_id: null,
      cashbox_id: null,
      bank_account_id: null,
      ref_type: null,
      ref_id: null,
      quantity: null,
      unit_cost: null,
      ledger_account_code: "3111",
      currency_code: null,
      exchange_rate: null,
      original_amount: null,
    });
  }

  return lines;
}
