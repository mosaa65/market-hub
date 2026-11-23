import type { ColumnRegistry } from "./column-registry";

/**
 * The column registry for each records screen.
 *
 * These are *declarations only* — they list the fields a screen offers and
 * which of them start hidden. The renderer for each key lives with the screen
 * (`DataTableColumn`), and a key declared here without a matching column is
 * simply never drawn.
 *
 * Defaults follow the plan's rule for each screen: the column that **names** the
 * record is essential, the actions column is essential, and the technical
 * identifiers (English name, SKU, internal codes) start hidden because they are
 * for search and data entry, not for scanning a list (§9.2).
 */

/**
 * Products — §9.2: the Arabic name is the primary identity and is always shown;
 * the English name and SKU are hidden by default but available from the picker
 * and still searchable.
 */
export const PRODUCTS_COLUMNS: ColumnRegistry = {
  id: "products",
  columns: [
    {
      key: "name",
      labelAr: "اسم المنتج",
      labelEn: "Product name",
      essential: true,
      defaultVisible: true,
    },
    { key: "name_ar", labelAr: "الاسم بالعربية", labelEn: "Arabic name", defaultVisible: true },
    {
      key: "name_en",
      labelAr: "الاسم بالإنجليزية",
      labelEn: "English name",
      defaultVisible: false,
    },
    { key: "category", labelAr: "التصنيف", labelEn: "Category", defaultVisible: true },
    { key: "brand", labelAr: "العلامة التجارية", labelEn: "Brand", defaultVisible: false },
    { key: "unit", labelAr: "الوحدة", labelEn: "Unit", defaultVisible: true },
    { key: "sku", labelAr: "رمز الصنف", labelEn: "SKU", defaultVisible: false },
    { key: "barcode", labelAr: "الباركود", labelEn: "Barcode", defaultVisible: false },
    { key: "sale_price", labelAr: "سعر البيع", labelEn: "Sale price", defaultVisible: true },
    { key: "cost_price", labelAr: "سعر التكلفة", labelEn: "Cost price", defaultVisible: false },
    { key: "stock", labelAr: "الكمية المتاحة", labelEn: "Stock", defaultVisible: true },
    { key: "min_stock", labelAr: "حد الطلب الأدنى", labelEn: "Min stock", defaultVisible: false },
    { key: "tax_rate", labelAr: "نسبة الضريبة", labelEn: "Tax rate", defaultVisible: false },
    {
      key: "role",
      labelAr: "دور الصنف",
      labelEn: "Item role",
      defaultVisible: false,
      groupAr: "متقدم",
      groupEn: "Advanced",
    },
    {
      key: "shelf_location",
      labelAr: "موقع الرف",
      labelEn: "Shelf location",
      defaultVisible: false,
      groupAr: "متقدم",
      groupEn: "Advanced",
    },
    { key: "is_active", labelAr: "الحالة", labelEn: "Status", defaultVisible: true },
    {
      key: "actions",
      labelAr: "الإجراءات",
      labelEn: "Actions",
      essential: true,
      defaultVisible: true,
    },
  ],
};

/**
 * Custody items (أصناف الأمانات) — حبوب خام ونواتج طحن.
 *
 * واجهة مستقلة عن كتالوج البيع، لكنها تشارك نفس شريط السجلات الموحّد، لذا
 * تحتاج تعريفاً مستقلاً حتى لا تخلط تفضيلات أعمدة المنتجات بأعمدة الأمانات.
 */
export const CUSTODY_PRODUCTS_COLUMNS: ColumnRegistry = {
  id: "custody-products",
  columns: [
    {
      key: "name",
      labelAr: "اسم الصنف",
      labelEn: "Item name",
      essential: true,
      defaultVisible: true,
    },
    { key: "role", labelAr: "نوع الأمانة", labelEn: "Custody type", defaultVisible: true },
    {
      key: "package_weight_kg",
      labelAr: "سعة العبوة",
      labelEn: "Package weight",
      defaultVisible: true,
    },
    { key: "sku", labelAr: "رمز الصنف", labelEn: "SKU", defaultVisible: false },
    {
      key: "created_at",
      labelAr: "تاريخ الإضافة",
      labelEn: "Created at",
      defaultVisible: false,
      groupAr: "متقدم",
      groupEn: "Advanced",
    },
    { key: "is_active", labelAr: "الحالة", labelEn: "Status", defaultVisible: true },
    {
      key: "actions",
      labelAr: "الإجراءات",
      labelEn: "Actions",
      essential: true,
      defaultVisible: true,
    },
  ],
};

/** Inventory movements / balances — the identifier is the product itself. */
export const INVENTORY_COLUMNS: ColumnRegistry = {
  id: "inventory",
  columns: [
    {
      key: "product",
      labelAr: "الصنف",
      labelEn: "Item",
      essential: true,
      defaultVisible: true,
    },
    { key: "sku", labelAr: "رمز الصنف", labelEn: "SKU", defaultVisible: false },
    { key: "warehouse", labelAr: "المستودع", labelEn: "Warehouse", defaultVisible: true },
    { key: "quantity", labelAr: "الكمية", labelEn: "Quantity", defaultVisible: true },
    { key: "unit", labelAr: "الوحدة", labelEn: "Unit", defaultVisible: true },
    { key: "min_stock", labelAr: "حد الطلب الأدنى", labelEn: "Min stock", defaultVisible: false },
    { key: "cost", labelAr: "التكلفة", labelEn: "Cost", defaultVisible: false },
    { key: "value", labelAr: "قيمة المخزون", labelEn: "Stock value", defaultVisible: true },
    { key: "status", labelAr: "الحالة", labelEn: "Status", defaultVisible: true },
    {
      key: "actions",
      labelAr: "الإجراءات",
      labelEn: "Actions",
      essential: true,
      defaultVisible: true,
    },
  ],
};

/** Sales invoices. */
export const SALES_COLUMNS: ColumnRegistry = {
  id: "sales",
  columns: [
    {
      key: "invoice_number",
      labelAr: "رقم الفاتورة",
      labelEn: "Invoice no.",
      essential: true,
      defaultVisible: true,
    },
    { key: "date", labelAr: "التاريخ", labelEn: "Date", defaultVisible: true },
    { key: "customer", labelAr: "العميل", labelEn: "Customer", defaultVisible: true },
    { key: "total", labelAr: "الإجمالي", labelEn: "Total", defaultVisible: true },
    { key: "paid", labelAr: "المدفوع", labelEn: "Paid", defaultVisible: true },
    { key: "balance", labelAr: "المتبقي", labelEn: "Balance", defaultVisible: true },
    {
      key: "payment_method",
      labelAr: "طريقة الدفع",
      labelEn: "Payment method",
      defaultVisible: false,
    },
    { key: "status", labelAr: "الحالة", labelEn: "Status", defaultVisible: true },
    { key: "items", labelAr: "عدد الأصناف", labelEn: "Item count", defaultVisible: false },
    {
      key: "actions",
      labelAr: "الإجراءات",
      labelEn: "Actions",
      essential: true,
      defaultVisible: true,
    },
  ],
};

/** Purchase invoices. */
export const PURCHASES_COLUMNS: ColumnRegistry = {
  id: "purchases",
  columns: [
    {
      key: "invoice_number",
      labelAr: "رقم الفاتورة",
      labelEn: "Invoice no.",
      essential: true,
      defaultVisible: true,
    },
    { key: "date", labelAr: "التاريخ", labelEn: "Date", defaultVisible: true },
    { key: "supplier", labelAr: "المورد", labelEn: "Supplier", defaultVisible: true },
    { key: "total", labelAr: "الإجمالي", labelEn: "Total", defaultVisible: true },
    { key: "paid", labelAr: "المدفوع", labelEn: "Paid", defaultVisible: true },
    { key: "balance", labelAr: "المتبقي", labelEn: "Balance", defaultVisible: true },
    { key: "status", labelAr: "الحالة", labelEn: "Status", defaultVisible: true },
    { key: "items", labelAr: "عدد الأصناف", labelEn: "Item count", defaultVisible: false },
    {
      key: "actions",
      labelAr: "الإجراءات",
      labelEn: "Actions",
      essential: true,
      defaultVisible: true,
    },
  ],
};

/** Customers directory. */
export const CUSTOMERS_COLUMNS: ColumnRegistry = {
  id: "customers",
  columns: [
    {
      key: "name",
      labelAr: "اسم العميل",
      labelEn: "Customer",
      essential: true,
      defaultVisible: true,
    },
    { key: "phone", labelAr: "الهاتف", labelEn: "Phone", defaultVisible: true },
    { key: "balance", labelAr: "الرصيد", labelEn: "Balance", defaultVisible: true },
    {
      key: "credit_limit",
      labelAr: "سقف المديونية",
      labelEn: "Credit limit",
      defaultVisible: false,
    },
    { key: "address", labelAr: "العنوان", labelEn: "Address", defaultVisible: false },
    { key: "status", labelAr: "الحالة", labelEn: "Status", defaultVisible: true },
    {
      key: "actions",
      labelAr: "الإجراءات",
      labelEn: "Actions",
      essential: true,
      defaultVisible: true,
    },
  ],
};

/** Suppliers directory. */
export const SUPPLIERS_COLUMNS: ColumnRegistry = {
  id: "suppliers",
  columns: [
    {
      key: "name",
      labelAr: "اسم المورد",
      labelEn: "Supplier",
      essential: true,
      defaultVisible: true,
    },
    { key: "phone", labelAr: "الهاتف", labelEn: "Phone", defaultVisible: true },
    { key: "balance", labelAr: "الرصيد", labelEn: "Balance", defaultVisible: true },
    { key: "address", labelAr: "العنوان", labelEn: "Address", defaultVisible: false },
    { key: "status", labelAr: "الحالة", labelEn: "Status", defaultVisible: true },
    {
      key: "actions",
      labelAr: "الإجراءات",
      labelEn: "Actions",
      essential: true,
      defaultVisible: true,
    },
  ],
};

/** Payment methods — managed in Settings, but shares the same toolbar. */
export const PAYMENT_METHODS_COLUMNS: ColumnRegistry = {
  id: "payment-methods",
  columns: [
    {
      key: "name",
      labelAr: "الطريقة",
      labelEn: "Method",
      essential: true,
      defaultVisible: true,
    },
    { key: "enabled", labelAr: "الحالة", labelEn: "Status", defaultVisible: true },
    { key: "contexts", labelAr: "أماكن الظهور", labelEn: "Appears in", defaultVisible: true },
    {
      key: "ledger_kind",
      labelAr: "عائلة التسوية",
      labelEn: "Settlement family",
      defaultVisible: false,
    },
    {
      key: "account",
      labelAr: "الحساب المحاسبي",
      labelEn: "Ledger account",
      defaultVisible: false,
    },
    { key: "order", labelAr: "الترتيب", labelEn: "Order", defaultVisible: true },
    {
      key: "actions",
      labelAr: "الإجراءات",
      labelEn: "Actions",
      essential: true,
      defaultVisible: true,
    },
  ],
};

/** Stock movements / settlements. Source and user are available on demand,
 * but are not part of the default scanning view. */
export const SETTLEMENTS_COLUMNS: ColumnRegistry = {
  id: "settlements",
  columns: [
    {
      key: "product",
      labelAr: "المنتج",
      labelEn: "Product",
      essential: true,
      defaultVisible: true,
    },
    { key: "warehouse", labelAr: "المستودع", labelEn: "Warehouse", defaultVisible: true },
    { key: "type", labelAr: "النوع", labelEn: "Type", defaultVisible: true },
    {
      key: "document",
      labelAr: "المستند والتاريخ",
      labelEn: "Document & date",
      essential: true,
      defaultVisible: true,
    },
    {
      key: "source",
      labelAr: "المستند المصدر",
      labelEn: "Source document",
      defaultVisible: false,
    },
    { key: "quantity", labelAr: "الكمية", labelEn: "Quantity", defaultVisible: true },
    { key: "unit_cost", labelAr: "تكلفة الوحدة", labelEn: "Unit cost", defaultVisible: true },
    { key: "total_cost", labelAr: "إجمالي التكلفة", labelEn: "Total cost", defaultVisible: true },
    { key: "reason", labelAr: "السبب", labelEn: "Reason", defaultVisible: true },
    { key: "user", labelAr: "المستخدم", labelEn: "User", defaultVisible: false },
    { key: "date", labelAr: "التاريخ والوقت", labelEn: "Date & time", defaultVisible: false },
    {
      key: "actions",
      labelAr: "الإجراءات",
      labelEn: "Actions",
      essential: true,
      defaultVisible: true,
    },
  ],
};

/**
 * Opening balances — the unified log holds both the accounting opening
 * documents and the milling-custody opening snapshots. The document number is
 * the identity of the record, so it is essential; the section breakdowns are
 * available on demand because the totals already answer the scanning question.
 */
export const OPENING_BALANCES_COLUMNS: ColumnRegistry = {
  id: "opening-balances",
  columns: [
    {
      // تاريخ السريان يُعرض تحت الرقم في الخلية نفسها، فيبقى جزءًا من العمود
      // ولا يُعلن عمودًا مستقلًا في قائمة الأعمدة (لا يوجد عمود بهذا المفتاح).
      key: "document_number",
      labelAr: "رقم السند والتاريخ والوقت",
      labelEn: "Doc Number & Date/Time",
      keywords: ["تاريخ السريان", "effective date", "الوقت", "time"],
      essential: true,
      defaultVisible: true,
    },
    {
      key: "kind",
      labelAr: "نوع القيد",
      labelEn: "Entry type",
      defaultVisible: true,
      groupAr: "التصنيف",
      groupEn: "Classification",
    },
    {
      key: "status",
      labelAr: "الحالة",
      labelEn: "Status",
      defaultVisible: true,
      groupAr: "التصنيف",
      groupEn: "Classification",
    },
    {
      key: "total_debits",
      labelAr: "إجمالي المدين (الأصول)",
      labelEn: "Total debits (assets)",
      defaultVisible: true,
      groupAr: "القيم",
      groupEn: "Amounts",
    },
    {
      key: "total_credits",
      labelAr: "إجمالي الدائن (الخصوم)",
      labelEn: "Total credits (liabilities)",
      defaultVisible: true,
      groupAr: "القيم",
      groupEn: "Amounts",
    },
    {
      key: "stock_amount",
      labelAr: "قيمة المخزون",
      labelEn: "Stock value",
      defaultVisible: false,
      groupAr: "تفصيل الأقسام",
      groupEn: "Section breakdown",
    },
    {
      key: "receivable_amount",
      labelAr: "ذمم العملاء",
      labelEn: "Customer receivables",
      defaultVisible: false,
      groupAr: "تفصيل الأقسام",
      groupEn: "Section breakdown",
    },
    {
      key: "payable_amount",
      labelAr: "ذمم الموردين",
      labelEn: "Supplier payables",
      defaultVisible: false,
      groupAr: "تفصيل الأقسام",
      groupEn: "Section breakdown",
    },
    {
      key: "cash_amount",
      labelAr: "النقدية بالصندوق",
      labelEn: "Cash on hand",
      defaultVisible: false,
      groupAr: "تفصيل الأقسام",
      groupEn: "Section breakdown",
    },
    {
      key: "bank_amount",
      labelAr: "الأرصدة البنكية",
      labelEn: "Bank balances",
      defaultVisible: false,
      groupAr: "تفصيل الأقسام",
      groupEn: "Section breakdown",
    },
    {
      key: "asset_amount",
      labelAr: "الأصول الثابتة",
      labelEn: "Fixed assets",
      defaultVisible: false,
      groupAr: "تفصيل الأقسام",
      groupEn: "Section breakdown",
    },
    {
      key: "liability_amount",
      labelAr: "التزامات أخرى",
      labelEn: "Other liabilities",
      defaultVisible: false,
      groupAr: "تفصيل الأقسام",
      groupEn: "Section breakdown",
    },
    {
      key: "capital_amount",
      labelAr: "رأس المال",
      labelEn: "Capital",
      defaultVisible: false,
      groupAr: "تفصيل الأقسام",
      groupEn: "Section breakdown",
    },
    {
      key: "notes",
      labelAr: "الملاحظات",
      labelEn: "Notes",
      defaultVisible: false,
      groupAr: "بيانات إضافية",
      groupEn: "Additional",
    },
    {
      key: "actions",
      labelAr: "الإجراءات",
      labelEn: "Actions",
      essential: true,
      defaultVisible: true,
    },
  ],
};

/** All registries by screen id. */
export const DAILY_JOURNAL_COLUMNS: ColumnRegistry = {
  id: "daily-journal",
  columns: [
    {
      key: "entry",
      labelAr: "رقم القيد والتاريخ",
      labelEn: "Entry & date",
      essential: true,
      defaultVisible: true,
    },
    { key: "source", labelAr: "المصدر", labelEn: "Source", defaultVisible: true },
    { key: "debit", labelAr: "الحساب المدين", labelEn: "Debit account", defaultVisible: true },
    { key: "credit", labelAr: "الحساب الدائن", labelEn: "Credit account", defaultVisible: true },
    { key: "amount", labelAr: "المبلغ", labelEn: "Amount", essential: true, defaultVisible: true },
    { key: "memo", labelAr: "البيان", labelEn: "Memo", defaultVisible: true },
    {
      key: "actions",
      labelAr: "الإجراءات",
      labelEn: "Actions",
      essential: true,
      defaultVisible: true,
    },
  ],
};

export const TREASURY_REGISTERS_COLUMNS: ColumnRegistry = {
  id: "treasury-registers",
  columns: [
    {
      key: "occurredAt",
      labelAr: "التاريخ والوقت",
      labelEn: "Date & Time",
      essential: true,
      defaultVisible: true,
    },
    {
      key: "reference",
      labelAr: "رقم المرجع / السند",
      labelEn: "Reference",
      essential: true,
      defaultVisible: true,
    },
    {
      key: "kind",
      labelAr: "نوع العملية",
      labelEn: "Type",
      defaultVisible: true,
    },
    {
      key: "description",
      labelAr: "البيان / الملاحظات",
      labelEn: "Description",
      defaultVisible: true,
    },
    {
      key: "party",
      labelAr: "الطرف المقابل",
      labelEn: "Party",
      defaultVisible: true,
    },
    {
      key: "vessel",
      labelAr: "وعاء التسوية",
      labelEn: "Vessel",
      essential: true,
      defaultVisible: true,
    },
    {
      key: "paymentMethod",
      labelAr: "طريقة الدفع",
      labelEn: "Payment Method",
      defaultVisible: true,
    },
    {
      key: "debit",
      labelAr: "وارد (مدين)",
      labelEn: "Inflow (Debit)",
      essential: true,
      defaultVisible: true,
    },
    {
      key: "credit",
      labelAr: "صادر (دائن)",
      labelEn: "Outflow (Credit)",
      essential: true,
      defaultVisible: true,
    },
    {
      key: "actions",
      labelAr: "إجراءات",
      labelEn: "Actions",
      essential: true,
      defaultVisible: true,
    },
  ],
};

export const TREASURY_VOUCHERS_COLUMNS: ColumnRegistry = {
  id: "treasury-vouchers",
  columns: [
    {
      key: "voucherNumber",
      labelAr: "رقم السند",
      labelEn: "Voucher #",
      essential: true,
      defaultVisible: true,
    },
    {
      key: "voucherDate",
      labelAr: "التاريخ",
      labelEn: "Date",
      essential: true,
      defaultVisible: true,
    },
    {
      key: "partyName",
      labelAr: "الطرف المقابل",
      labelEn: "Party",
      essential: true,
      defaultVisible: true,
    },
    {
      key: "vessel",
      labelAr: "الوعاء المالي",
      labelEn: "Vessel",
      essential: true,
      defaultVisible: true,
    },
    {
      key: "counterAccount",
      labelAr: "الحساب المقابل",
      labelEn: "Counter Account",
      defaultVisible: true,
    },
    {
      key: "amount",
      labelAr: "المبلغ",
      labelEn: "Amount",
      essential: true,
      defaultVisible: true,
    },
    {
      key: "status",
      labelAr: "الحالة",
      labelEn: "Status",
      essential: true,
      defaultVisible: true,
    },
    {
      key: "description",
      labelAr: "البيان التوضيحي",
      labelEn: "Description",
      defaultVisible: true,
    },
    {
      key: "actions",
      labelAr: "إجراءات",
      labelEn: "Actions",
      essential: true,
      defaultVisible: true,
    },
  ],
};

export const COLUMN_REGISTRIES: Record<string, ColumnRegistry> = {
  "treasury-vouchers": TREASURY_VOUCHERS_COLUMNS,
  "treasury-registers": TREASURY_REGISTERS_COLUMNS,
  "daily-journal": DAILY_JOURNAL_COLUMNS,
  products: PRODUCTS_COLUMNS,
  "custody-products": CUSTODY_PRODUCTS_COLUMNS,
  inventory: INVENTORY_COLUMNS,
  sales: SALES_COLUMNS,
  purchases: PURCHASES_COLUMNS,
  customers: CUSTOMERS_COLUMNS,
  suppliers: SUPPLIERS_COLUMNS,
  "payment-methods": PAYMENT_METHODS_COLUMNS,
  settlements: SETTLEMENTS_COLUMNS,
  "opening-balances": OPENING_BALANCES_COLUMNS,
};

export function getColumnRegistry(screen: string): ColumnRegistry | undefined {
  return COLUMN_REGISTRIES[screen];
}
