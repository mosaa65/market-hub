/**
 * واجهة إنشاء القيود الافتتاحية الموحدة — مصممة بنفس أسلوب وهيكل شاشة التسوية الجردية:
 *
 *   يمين (7 أعمدة): أقسام الأرصدة (عملاء، موردون، صناديق، بنوك، أصول، التزامات، رأس مال)
 *                   + نموذج إضافة السطر + قائمة البنود المضافة + ملاحظات القيد.
 *   يسار (5 أعمدة): تاريخ القيد (PosDatePicker) + ملخص الأرصدة (PosTotalsCard)
 *                   + القيد المحاسبي المتوقع (متوازن برأس المال 3111) + أزرار الاعتماد والحفظ.
 */

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import {
  Scale,
  Users,
  Truck,
  Wallet,
  Landmark,
  Building2,
  Coins,
  CheckCircle2,
  BookOpen,
  Trash2,
  Plus,
  Sparkles,
  FileText,
  AlertCircle,
  ClipboardCheck,
  Package,
} from "lucide-react";

import { useI18n } from "@/lib/i18n";
import { getCompanyCurrencySymbol } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { AmountInput } from "@/components/ui/amount-input";
import { QuantityInput } from "@/components/ui/quantity-input";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { PosTotalsCard } from "@/components/commerce/pos-totals-card";
import { PartyPicker, type PartyOption } from "@/components/commerce/party-picker";
import { WarehousePicker } from "@/components/warehouse/warehouse-picker";
import { WarehouseFormDialog } from "@/components/warehouse/warehouse-form-dialog";
import { ProductPicker, type ProductPickerItem } from "@/components/products/product-picker";
import {
  MillingPanel,
  MillingSectionTitle,
  MillingField,
  MillingInput,
  fmtNum,
} from "@/components/milling/milling-ui";

import {
  fetchAccounts,
  fetchBankAccounts,
  fetchCashboxes,
  fetchCustomers,
  fetchSuppliers,
  fetchStockWarehouses,
  fetchStockableItems,
  OPENING_SECTIONS,
  type OpeningLineDraft,
  type OpeningSection,
} from "@/lib/opening-balances";
import { useOpeningEntry } from "./use-opening-entry";

const SECTION_CONFIGS: {
  value: OpeningSection;
  labelAr: string;
  labelEn: string;
  icon: React.ComponentType<{ className?: string }>;
  defaultSide: "DEBIT" | "CREDIT";
  defaultAccountCode: string;
}[] = [
  {
    value: "STOCK",
    labelAr: "بضاعة المخزون",
    labelEn: "Stock / Inventory",
    icon: Package,
    defaultSide: "DEBIT",
    defaultAccountCode: "1311",
  },
  {
    value: "RECEIVABLE",
    labelAr: "ذمم العملاء",
    labelEn: "Receivables",
    icon: Users,
    defaultSide: "DEBIT",
    defaultAccountCode: "1211",
  },
  {
    value: "PAYABLE",
    labelAr: "ذمم الموردين",
    labelEn: "Payables",
    icon: Truck,
    defaultSide: "CREDIT",
    defaultAccountCode: "2111",
  },
  {
    value: "CURRENT_ASSET",
    labelAr: "الأصول المتداولة",
    labelEn: "Current Assets",
    icon: Coins,
    defaultSide: "DEBIT",
    defaultAccountCode: "1101",
  },
  {
    value: "ASSET",
    labelAr: "الأصول الثابتة",
    labelEn: "Fixed Assets",
    icon: Building2,
    defaultSide: "DEBIT",
    defaultAccountCode: "1411",
  },
  {
    value: "LIABILITY",
    labelAr: "الالتزامات والقروض",
    labelEn: "Liabilities",
    icon: Scale,
    defaultSide: "CREDIT",
    defaultAccountCode: "2211",
  },
  {
    value: "CAPITAL",
    labelAr: "حقوق الملكية ورأس المال",
    labelEn: "Capital / Equity",
    icon: Sparkles,
    defaultSide: "CREDIT",
    defaultAccountCode: "3111",
  },
];

export interface OpeningBalanceFormProps {
  editDocumentId?: string;
}

export function OpeningBalanceForm({ editDocumentId }: OpeningBalanceFormProps) {
  const { lang, dir } = useI18n();
  const isAr = lang === "ar";
  const navigate = useNavigate();
  const currencySymbol = getCompanyCurrencySymbol();

  const entry = useOpeningEntry(editDocumentId);
  const {
    draft,
    effectiveDate,
    setEffectiveDate,
    notes,
    setNotes,
    editingId,
    totals,
    autoCapital,
    addLine,
    removeLine,
    removeAllLines,
    save,
  } = entry;

  /* ── استعلامات البيانات المرجعية ── */
  const customersQuery = useQuery({
    queryKey: ["opening_customers_list"],
    queryFn: fetchCustomers,
  });
  const suppliersQuery = useQuery({
    queryKey: ["opening_suppliers_list"],
    queryFn: fetchSuppliers,
  });
  const cashboxesQuery = useQuery({
    queryKey: ["opening_cashboxes_list"],
    queryFn: fetchCashboxes,
  });
  const bankAccountsQuery = useQuery({
    queryKey: ["opening_bank_accounts_list"],
    queryFn: fetchBankAccounts,
  });
  const accountsQuery = useQuery({
    queryKey: ["opening_accounts_list"],
    queryFn: fetchAccounts,
  });
  const warehousesQuery = useQuery({
    queryKey: ["opening_warehouses_list"],
    queryFn: fetchStockWarehouses,
  });
  const stockItemsQuery = useQuery({
    queryKey: ["opening_stock_items_list"],
    queryFn: fetchStockableItems,
  });

  const customerOptions: PartyOption[] = useMemo(
    () => (customersQuery.data ?? []).filter((c) => !c.is_system),
    [customersQuery.data],
  );
  const supplierOptions: PartyOption[] = useMemo(
    () => (suppliersQuery.data ?? []).filter((s) => !s.is_system),
    [suppliersQuery.data],
  );
  const cashboxOptions = useMemo(() => cashboxesQuery.data ?? [], [cashboxesQuery.data]);
  const bankOptions = useMemo(() => bankAccountsQuery.data ?? [], [bankAccountsQuery.data]);
  const bankAndWalletOptions = useMemo(
    () => bankOptions.filter((account) => account.kind === "BANK" || account.kind === "WALLET"),
    [bankOptions],
  );
  const allAccounts = useMemo(() => accountsQuery.data ?? [], [accountsQuery.data]);

  const warehouseOptions = useMemo(
    () =>
      (warehousesQuery.data ?? []).map((w) => ({
        id: w.id,
        name: w.name_ar || w.name,
        code: w.code ?? undefined,
        isDefault: w.is_default,
      })),
    [warehousesQuery.data],
  );

  /* ── حالة إدخال السطر الجاري ── */
  const [section, setSection] = useState<OpeningSection>("STOCK");
  const [side, setSide] = useState<"DEBIT" | "CREDIT">("DEBIT");
  const [amount, setAmount] = useState<number | null>(null);
  const [lineDescription, setLineDescription] = useState("");
  const [selectedCustomerId, setSelectedCustomerId] = useState("");
  const [selectedSupplierId, setSelectedSupplierId] = useState("");
  const [selectedCashboxId, setSelectedCashboxId] = useState("");
  const [selectedBankAccountId, setSelectedBankAccountId] = useState("");
  const [selectedAccountCode, setSelectedAccountCode] = useState("");
  const [selectedWarehouseId, setSelectedWarehouseId] = useState("");
  const [selectedProductId, setSelectedProductId] = useState("");
  const [stockClassFilter, setStockClassFilter] = useState<
    "ALL" | "RAW_MATERIAL" | "FINISHED_GOOD"
  >("ALL");
  const [stockQuantity, setStockQuantity] = useState<number | null>(null);
  const [stockUnitCost, setStockUnitCost] = useState<number | null>(null);
  const [quickWarehouseOpen, setQuickWarehouseOpen] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const selectedTreasuryKind = selectedAccountCode === "1131" ? "WALLET" : "BANK";
  const selectedTreasuryBankOptions = useMemo(
    () => bankAndWalletOptions.filter((account) => account.kind === selectedTreasuryKind),
    [bankAndWalletOptions, selectedTreasuryKind],
  );
  const isCashOpening =
    section === "CASH" || (section === "CURRENT_ASSET" && selectedAccountCode === "1101");
  const isBankOpening =
    section === "BANK" ||
    (section === "CURRENT_ASSET" &&
      (selectedAccountCode === "1111" || selectedAccountCode === "1131"));

  const productPickerItems = useMemo<ProductPickerItem[]>(() => {
    let raw = stockItemsQuery.data ?? [];
    if (stockClassFilter === "RAW_MATERIAL") {
      raw = raw.filter((item) => item.item_class === "RAW_MATERIAL");
    } else if (stockClassFilter === "FINISHED_GOOD") {
      raw = raw.filter((item) => item.item_class === "FINISHED_GOOD");
    }
    return raw.map((item) => ({
      id: item.id,
      nameAr: item.name_ar || item.name,
      name: item.name,
      sku: item.sku,
      item_class: item.item_class,
      price: item.cost_price ?? null,
    }));
  }, [stockItemsQuery.data, stockClassFilter]);

  // تحديث المستودع الافتراضي عند توفر البيانات
  useEffect(() => {
    if (!selectedWarehouseId && warehouseOptions.length > 0) {
      const def = warehouseOptions.find((w) => w.isDefault) ?? warehouseOptions[0];
      setSelectedWarehouseId(def.id);
    }
  }, [warehouseOptions, selectedWarehouseId]);

  // تحديث الصندوق الافتراضي عند توفر البيانات
  useEffect(() => {
    if (!selectedCashboxId && cashboxOptions.length > 0) {
      const def = cashboxOptions.find((c) => c.is_default) ?? cashboxOptions[0];
      setSelectedCashboxId(def.id);
    }
  }, [cashboxOptions, selectedCashboxId]);

  // تحديث البنك الافتراضي عند توفر البيانات
  useEffect(() => {
    if (
      !bankAndWalletOptions.some((account) => account.id === selectedBankAccountId) &&
      bankAndWalletOptions.length > 0
    ) {
      setSelectedBankAccountId(bankAndWalletOptions[0].id);
    }
  }, [bankAndWalletOptions, selectedBankAccountId]);

  // تصفية الحسابات المناسبة لكل قسم بدقة ومطابقة لمحاسبة التكاليف والأصول
  const filteredAccounts = useMemo(() => {
    if (section === "CURRENT_ASSET") {
      // النقد والبنوك والمحافظ تُربط بأوعيتها، وباقي الأصول المتداولة تُختار من الدليل.
      const treasuryCodes = ["1101", "1111", "1131"];
      return allAccounts.filter(
        (a) =>
          treasuryCodes.includes(a.code) ||
          (a.code.startsWith("12") && a.code !== "1211") ||
          (a.code.startsWith("13") &&
            a.code !== "1311" &&
            a.code !== "1313" &&
            a.code !== "1314" &&
            a.code !== "1315" &&
            a.code !== "1316" &&
            a.code !== "1331") ||
          (a.code.startsWith("15") && a.account_type === "ASSET"),
      );
    }
    if (section === "ASSET") {
      // الأصول الثابتة فقط: آلات ومعدات، مركبات ووسائل نقل، أثاث ومعدات مكتبية (حسابات 14xx postable).
      // تم استبعاد النقدية، البنوك، المخزون، وسلف الموردين، والذمم، والإيرادات والمصروفات المقدمة كلياً.
      return allAccounts.filter((a) => a.code.startsWith("14") && a.code !== "1491");
    }
    if (section === "LIABILITY") {
      // الالتزامات والقروض — مع استبعاد ذمم الموردين 2111 وأمانات العملاء 2121 لأن لها قسماً مخصصاً
      return allAccounts.filter(
        (a) => a.code.startsWith("2") && a.code !== "2111" && a.code !== "2121",
      );
    }
    if (section === "CAPITAL") {
      return allAccounts.filter((a) => a.code.startsWith("3"));
    }
    return allAccounts;
  }, [allAccounts, section]);

  // ضبط الطرف الافتراضي والحساب عند تغيير القسم
  const currentConfig = useMemo(
    () => SECTION_CONFIGS.find((s) => s.value === section) ?? SECTION_CONFIGS[0],
    [section],
  );

  const handleSectionChange = (newSec: OpeningSection) => {
    setSection(newSec);
    const cfg = SECTION_CONFIGS.find((s) => s.value === newSec) ?? SECTION_CONFIGS[0];
    setSide(cfg.defaultSide);
    setSelectedAccountCode(cfg.defaultAccountCode);
    setLocalError(null);
  };

  /* ── إضافة سطر جديد ── */
  const handleAddLine = () => {
    setLocalError(null);

    if (section === "STOCK") {
      if (!selectedWarehouseId) {
        setLocalError(isAr ? "يرجى اختيار المستودع أولاً." : "Please select warehouse");
        return;
      }
      if (!selectedProductId) {
        setLocalError(isAr ? "يرجى اختيار المنتج أو الصنف." : "Please select product");
        return;
      }
      const qty = Number(stockQuantity) || 0;
      if (qty <= 0) {
        setLocalError(
          isAr ? "يرجى إدخال كمية صحيحة أكبر من الصفر." : "Quantity must be greater than 0",
        );
        return;
      }
      const cost = Number(stockUnitCost) || 0;
      if (cost < 0) {
        setLocalError(
          isAr ? "سعر التكلفة لا يمكن أن يكون سالباً." : "Cost price cannot be negative",
        );
        return;
      }

      const totalAmount = Math.round(qty * cost * 100) / 100;
      const prod = (stockItemsQuery.data ?? []).find((p) => p.id === selectedProductId);
      const wh = warehouseOptions.find((w) => w.id === selectedWarehouseId);
      const prodName = prod?.name_ar || prod?.name || "صنف مخزون";
      const whName = wh?.name || "المستودع";
      const unitName = prod?.unit?.name_ar || prod?.unit?.short_name || "وحدة";
      const autoDesc = `مخزون افتتاحي: ${prodName} (${qty} ${unitName}) في ${whName}`;

      let stockAcct = "1311";
      if (prod?.item_class === "FINISHED_GOOD") stockAcct = "1313";
      else if (prod?.item_class === "BY_PRODUCT") stockAcct = "1314";
      else if (prod?.item_class === "PACKAGING") stockAcct = "1315";

      addLine({
        section: "STOCK",
        side: "DEBIT",
        description: lineDescription.trim() || autoDesc,
        amount: totalAmount,
        product_id: selectedProductId,
        warehouse_id: selectedWarehouseId,
        quantity: qty,
        unit_cost: cost,
        ledger_account_code: stockAcct,
      });

      setSelectedProductId("");
      setStockQuantity(null);
      setStockUnitCost(null);
      setLineDescription("");
      toast.success(
        isAr ? `تمت إضافة الصنف (${prodName}) إلى مسودة القيد.` : "Stock line added to draft",
      );
      return;
    }

    const amt = Number(amount) || 0;
    if (amt <= 0) {
      setLocalError(isAr ? "يرجى إدخال مبلغ صحيح أكبر من الصفر." : "Amount must be greater than 0");
      return;
    }

    let customerId: string | null = null;
    let supplierId: string | null = null;
    let cashboxId: string | null = null;
    let bankAccountId: string | null = null;
    let accountCode = selectedAccountCode || currentConfig.defaultAccountCode;
    let fallbackDesc = "";
    let actualSection: OpeningSection = section;

    if (section === "CURRENT_ASSET") {
      const code = selectedAccountCode || currentConfig.defaultAccountCode;
      const acc = allAccounts.find((x) => x.code === code);
      fallbackDesc = acc?.name_ar ? `رصيد ${acc.name_ar}` : `رصيد حساب (${code})`;
      accountCode = code;
      actualSection = "ASSET";
    } else if (section === "RECEIVABLE") {
      if (!selectedCustomerId) {
        setLocalError(isAr ? "يرجى اختيار العميل." : "Please select a customer");
        return;
      }
      customerId = selectedCustomerId;
      const c = customerOptions.find((x) => x.id === selectedCustomerId);
      fallbackDesc = c?.name ? `رصيد افتتاحي: ${c.name}` : "رصيد افتتاحي عميل";
      accountCode = "1211";
      actualSection = "RECEIVABLE";
    } else if (isCashOpening) {
      if (!selectedCashboxId) {
        setLocalError(isAr ? "يرجى اختيار الصندوق النقدي." : "Please select a cashbox");
        return;
      }
      cashboxId = selectedCashboxId;
      const cashbox = cashboxOptions.find((item) => item.id === selectedCashboxId);
      fallbackDesc = cashbox?.name_ar ? `رصيد صندوق: ${cashbox.name_ar}` : "رصيد نقدية بالصندوق";
      accountCode = "";
      actualSection = "CASH";
    } else if (isBankOpening) {
      if (!selectedBankAccountId) {
        setLocalError(
          isAr ? "يرجى اختيار الحساب البنكي / المحفظة." : "Please select bank / wallet",
        );
        return;
      }
      const bank = selectedTreasuryBankOptions.find((item) => item.id === selectedBankAccountId);
      if (!bank) {
        setLocalError(
          isAr ? "اختر وعاءً مطابقاً لنوع الحساب." : "Select a vessel matching the account type",
        );
        return;
      }
      bankAccountId = selectedBankAccountId;
      fallbackDesc = `رصيد ${bank.kind === "WALLET" ? "محفظة" : "بنك"}: ${bank.name_ar}`;
      accountCode = "";
      actualSection = "BANK";
    } else if (section === "PAYABLE") {
      if (!selectedSupplierId) {
        setLocalError(isAr ? "يرجى اختيار المورد." : "Please select a supplier");
        return;
      }
      supplierId = selectedSupplierId;
      const s = supplierOptions.find((x) => x.id === selectedSupplierId);
      fallbackDesc = s?.name ? `رصيد افتتاحي: ${s.name}` : "رصيد افتتاحي مورد";
      accountCode = "2111";
      actualSection = "PAYABLE";
    } else {
      // ASSET, LIABILITY, CAPITAL
      if (!accountCode) {
        setLocalError(isAr ? "يرجى تحديد حساب الأستاذ العام." : "Please select GL account");
        return;
      }
      const acc = allAccounts.find((x) => x.code === accountCode);
      fallbackDesc = acc?.name_ar ? `رصيد ${acc.name_ar}` : `رصيد حساب (${accountCode})`;
      actualSection = section;
    }

    const finalDescription = lineDescription.trim() || fallbackDesc;

    addLine({
      section: actualSection,
      side,
      description: finalDescription,
      amount: amt,
      customer_id: customerId,
      supplier_id: supplierId,
      cashbox_id: cashboxId,
      bank_account_id: bankAccountId,
      ledger_account_code: accountCode,
    });

    setAmount(null);
    setLineDescription("");
    toast.success(isAr ? "تمت إضافة البند إلى مسودة القيد." : "Line added to draft");
  };

  /* ── اسم وعنوان البند في الجدول ── */
  const getLineDisplayInfo = (line: OpeningLineDraft) => {
    let title = line.description;
    let sub = "";

    if (line.section === "STOCK" && line.product_id) {
      const prod = (stockItemsQuery.data ?? []).find((p) => p.id === line.product_id);
      const wh = warehouseOptions.find((w) => w.id === line.warehouse_id);
      if (prod) title = prod.name_ar || prod.name;
      sub = `${isAr ? "مستودع" : "Warehouse"}: ${wh?.name || "—"} | ${isAr ? "الكمية" : "Qty"}: ${fmtNum(Number(line.quantity || 0))} | ${isAr ? "سعر التكلفة" : "Cost"}: ${fmtNum(Number(line.unit_cost || 0))} ${currencySymbol}`;
    } else if (line.customer_id) {
      const c = customerOptions.find((x) => x.id === line.customer_id);
      if (c) title = c.name;
      sub = isAr ? "ذمم عملاء (حـ/ 1211)" : "Receivables (1211)";
    } else if (line.supplier_id) {
      const s = supplierOptions.find((x) => x.id === line.supplier_id);
      if (s) title = s.name;
      sub = isAr ? "ذمم موردين (حـ/ 2111)" : "Payables (2111)";
    } else if (line.section === "CASH" || line.cashbox_id || line.ledger_account_code === "1101") {
      const cb = cashboxOptions.find((x) => x.id === line.cashbox_id);
      if (cb) title = cb.name_ar;
      sub = isAr
        ? `أصل متداول — صندوق نقدي${line.ledger_account_code ? ` (${line.ledger_account_code})` : " (حساب الصندوق المرتبط)"}`
        : `Current Asset — Cashbox${line.ledger_account_code ? ` (${line.ledger_account_code})` : " (linked account)"}`;
    } else if (
      line.section === "BANK" ||
      line.bank_account_id ||
      line.ledger_account_code === "1111" ||
      line.ledger_account_code === "1131"
    ) {
      const bk = bankOptions.find((x) => x.id === line.bank_account_id);
      if (bk) title = bk.name_ar;
      sub = isAr
        ? `أصل متداول — بنك/محفظة (${line.ledger_account_code || "حساب الوعاء المرتبط"})`
        : `Current Asset — Bank/Wallet (${line.ledger_account_code || "linked vessel account"})`;
    } else if (line.ledger_account_code) {
      const acc = allAccounts.find((x) => x.code === line.ledger_account_code);
      if (acc) title = `${acc.name_ar} (${acc.code})`;
      if (["1231", "1316", "1511", "1512"].includes(line.ledger_account_code)) {
        sub = isAr
          ? `أصل متداول (${line.ledger_account_code})`
          : `Current Asset (${line.ledger_account_code})`;
      } else if (line.ledger_account_code.startsWith("14")) {
        sub = isAr
          ? `أصل ثابت (${line.ledger_account_code})`
          : `Fixed Asset (${line.ledger_account_code})`;
      } else if (line.ledger_account_code.startsWith("2")) {
        sub = isAr
          ? `التزام (${line.ledger_account_code})`
          : `Liability (${line.ledger_account_code})`;
      } else if (line.ledger_account_code.startsWith("3")) {
        sub = isAr
          ? `حقوق ملكية (${line.ledger_account_code})`
          : `Equity (${line.ledger_account_code})`;
      } else {
        sub = isAr ? "حساب أستاذ عام" : "General Ledger";
      }
    }

    return { title, sub };
  };

  const handlePost = async () => {
    try {
      await save.mutateAsync(true);
      toast.success(
        isAr
          ? "تم حفظ القيد الافتتاحي وترحيله بنجاح إلى دفتر الأستاذ."
          : "Opening entry posted to GL.",
      );
    } catch (err: any) {
      toast.error(err.message || (isAr ? "تعذر ترحيل القيد." : "Failed to post entry"));
    }
  };

  const handleSaveDraft = async () => {
    try {
      await save.mutateAsync(false);
      toast.success(isAr ? "تم حفظ القيد كمسودة متوازنة." : "Saved as draft.");
    } catch (err: any) {
      toast.error(err.message || (isAr ? "تعذر حفظ المسودة." : "Failed to save draft"));
    }
  };

  return (
    <div className="flex w-full min-w-0 flex-col gap-4 p-4 lg:p-6" dir={dir}>
      {/* ══ شريط العنوان العلوي ══ */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="grid size-10 place-items-center rounded-2xl bg-primary/10 text-primary">
            <Scale className="size-5" />
          </span>
          <div>
            <h1 className="text-lg font-black tracking-tight text-foreground sm:text-xl">
              {editingId
                ? isAr
                  ? "تعديل مسودة القيد الافتتاحي"
                  : "Edit Opening Entry Draft"
                : isAr
                  ? "إنشاء القيود الافتتاحية"
                  : "Create Opening Entry"}
            </h1>
            <p className="text-xs text-muted-foreground">
              {isAr
                ? "إدخال أرصدة الحسابات والأطراف وموازنتها برأس المال واعتمادها في الأستاذ العام."
                : "Enter accounts and party balances, auto-balanced with equity and posted to GL."}
            </p>
          </div>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => navigate({ to: "/opening-balances" })}
          className="h-9 gap-1.5 rounded-xl border-border bg-card px-3 text-xs font-bold shadow-xs hover:bg-muted"
        >
          <BookOpen className="size-3.5" />
          {isAr ? "سجل الأرصدة الافتتاحية" : "Opening Register"}
        </Button>
      </div>

      {/* ══ شبكة الكاونتر: اللوحة الرئيسية (يمين 7 أعمدة) + سلة الاعتماد (يسار 5 أعمدة) ══ */}
      <div className="grid gap-4 lg:grid-cols-12 lg:items-start">
        {/* ══ اللوحة الرئيسية (يمين — 7 أعمدة) ══ */}
        <MillingPanel className="lg:col-span-7">
          <MillingSectionTitle
            icon={<Scale className="h-4 w-4" />}
            title={isAr ? "بيانات وبنود القيد الافتتاحي" : "Opening Entry Details"}
            subtitle={
              isAr
                ? "اختر القسم وأدخل الحساب أو الطرف والمبلغ لإضافته للقيد."
                : "Select section and enter account or party with amount."
            }
          />

          <div className="space-y-4 p-4">
            {/* اختيار القسم (تبويبات الأزرار) */}
            <div className="space-y-2">
              <label className="text-xs font-bold text-foreground">
                {isAr ? "قسم الحساب المطلوب إضافته *" : "Entry Section *"}
              </label>
              <div className="flex flex-wrap gap-1.5">
                {SECTION_CONFIGS.map((sec) => {
                  const active = section === sec.value;
                  const SecIcon = sec.icon;
                  return (
                    <button
                      key={sec.value}
                      type="button"
                      onClick={() => handleSectionChange(sec.value)}
                      className={cn(
                        "flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition",
                        active
                          ? "bg-primary text-primary-foreground shadow-sm"
                          : "border border-border bg-surface text-muted-foreground hover:bg-muted hover:text-foreground",
                      )}
                    >
                      <SecIcon className="size-3.5" />
                      <span>{isAr ? sec.labelAr : sec.labelEn}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* بطاقة إدخال البند */}
            <div className="space-y-3 rounded-2xl border border-border/80 bg-surface-2/30 p-3.5">
              <div className="text-xs font-bold text-foreground">
                {isAr ? `إدخال رصيد: ${currentConfig.labelAr}` : `Add: ${currentConfig.labelEn}`}
              </div>

              {/* الحقل الخاص بالطرف أو الحساب المالي */}
              {section === "STOCK" && (
                <div className="space-y-3">
                  {/* فلتر نوع المخزون: أولي أم تام */}
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border/80 bg-surface px-3 py-2">
                    <span className="text-[11px] font-bold text-muted-foreground">
                      {isAr ? "نوع الصنف المخزني:" : "Stock Item Type:"}
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setStockClassFilter("ALL");
                          setSelectedProductId("");
                        }}
                        className={cn(
                          "rounded-xl px-2.5 py-1 text-xs font-bold transition",
                          stockClassFilter === "ALL"
                            ? "bg-primary text-primary-foreground shadow-xs"
                            : "text-muted-foreground hover:bg-muted hover:text-foreground",
                        )}
                      >
                        {isAr ? "الكل" : "All"}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setStockClassFilter("RAW_MATERIAL");
                          setSelectedProductId("");
                        }}
                        className={cn(
                          "rounded-xl px-2.5 py-1 text-xs font-bold transition",
                          stockClassFilter === "RAW_MATERIAL"
                            ? "bg-amber-600 text-white shadow-xs"
                            : "text-muted-foreground hover:bg-muted hover:text-foreground",
                        )}
                      >
                        {isAr ? "مواد أولية (حبوب خام)" : "Raw Materials"}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setStockClassFilter("FINISHED_GOOD");
                          setSelectedProductId("");
                        }}
                        className={cn(
                          "rounded-xl px-2.5 py-1 text-xs font-bold transition",
                          stockClassFilter === "FINISHED_GOOD"
                            ? "bg-emerald-600 text-white shadow-xs"
                            : "text-muted-foreground hover:bg-muted hover:text-foreground",
                        )}
                      >
                        {isAr ? "منتجات تامة (نواتج)" : "Finished Goods"}
                      </button>
                    </div>
                  </div>

                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[11px] font-bold text-muted-foreground">
                        {isAr ? "المستودع المستهدف *" : "Target Warehouse *"}
                      </label>
                      <WarehousePicker
                        options={warehouseOptions}
                        value={selectedWarehouseId}
                        onChange={setSelectedWarehouseId}
                        lang={lang}
                        onAddNew={() => setQuickWarehouseOpen(true)}
                        className="h-10 text-xs font-bold"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-bold text-muted-foreground">
                        {isAr ? "المنتج / الصنف *" : "Product / Item *"}
                      </label>
                      <ProductPicker
                        items={productPickerItems}
                        value={selectedProductId}
                        onChange={(item) => {
                          setSelectedProductId(item.id);
                          if (
                            item.price != null &&
                            (stockUnitCost == null || stockUnitCost === 0)
                          ) {
                            setStockUnitCost(item.price);
                          }
                        }}
                        placeholder={
                          stockClassFilter === "RAW_MATERIAL"
                            ? isAr
                              ? "اختر صنف الحبوب / المادة الأولية..."
                              : "Select raw material..."
                            : stockClassFilter === "FINISHED_GOOD"
                              ? isAr
                                ? "اختر صنف المنتج التام..."
                                : "Select finished good..."
                              : isAr
                                ? "اختر الصنف من المخزون..."
                                : "Select product..."
                        }
                        className="h-10 text-xs font-bold"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:items-end">
                    <div className="col-span-1">
                      <label className="mb-1 block text-[11px] font-bold text-muted-foreground">
                        {isAr ? "الكمية الافتتاحية *" : "Quantity *"}
                      </label>
                      <QuantityInput
                        value={stockQuantity}
                        onValueChange={setStockQuantity}
                        placeholder="0.00"
                        className="h-9.5 text-xs font-bold"
                      />
                    </div>

                    <div className="col-span-1">
                      <label className="mb-1 block text-[11px] font-bold text-muted-foreground">
                        {isAr ? "سعر تكلفة الشراء *" : "Cost Price *"}
                      </label>
                      <AmountInput
                        value={stockUnitCost}
                        onValueChange={setStockUnitCost}
                        placeholder="0.00"
                        className="h-9.5 text-xs font-bold"
                      />
                    </div>

                    <div className="col-span-1">
                      <label className="mb-1 block text-[11px] font-bold text-muted-foreground">
                        {isAr ? "إجمالي التكلفة" : "Total Cost"}
                      </label>
                      <div className="flex h-9.5 items-center justify-between rounded-xl border border-border/80 bg-muted/40 px-3 text-xs font-black text-foreground">
                        <span>
                          {fmtNum(
                            Math.round((stockQuantity ?? 0) * (stockUnitCost ?? 0) * 100) / 100,
                          )}
                        </span>
                        <span className="text-[10px] font-bold text-muted-foreground">
                          {currencySymbol}
                        </span>
                      </div>
                    </div>

                    <div className="col-span-1">
                      <Button
                        type="button"
                        onClick={handleAddLine}
                        className="h-9.5 w-full gap-1.5 rounded-xl bg-primary text-xs font-bold text-primary-foreground shadow-xs hover:opacity-95"
                      >
                        <Plus className="size-3.5" />
                        {isAr ? "إضافة الصنف" : "Add Product"}
                      </Button>
                    </div>
                  </div>
                </div>
              )}

              {section === "RECEIVABLE" && (
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-muted-foreground">
                    {isAr ? "العميل المستهدف *" : "Customer *"}
                  </label>
                  <PartyPicker
                    options={customerOptions}
                    value={selectedCustomerId}
                    onChange={setSelectedCustomerId}
                    lang={lang}
                    kind="customer"
                    label={isAr ? "العميل" : "Customer"}
                    emptyLabel={isAr ? "اختر العميل" : "Select customer"}
                    className="h-10 text-xs font-bold"
                  />
                </div>
              )}

              {section === "PAYABLE" && (
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-muted-foreground">
                    {isAr ? "المورد المستهدف *" : "Supplier *"}
                  </label>
                  <PartyPicker
                    options={supplierOptions}
                    value={selectedSupplierId}
                    onChange={setSelectedSupplierId}
                    lang={lang}
                    kind="supplier"
                    label={isAr ? "المورد" : "Supplier"}
                    emptyLabel={isAr ? "اختر المورد" : "Select supplier"}
                    className="h-10 text-xs font-bold"
                  />
                </div>
              )}

              {(section === "CURRENT_ASSET" || section === "CASH" || section === "BANK") && (
                <div className="space-y-3">
                  {section === "CURRENT_ASSET" && (
                    <div>
                      <label className="mb-1 block text-[11px] font-bold text-muted-foreground">
                        {isAr ? "حساب الأصل المتداول *" : "Current Asset Account *"}
                      </label>
                      <select
                        value={selectedAccountCode || "1101"}
                        onChange={(e) => {
                          setSelectedAccountCode(e.target.value);
                          setLocalError(null);
                        }}
                        className="h-10 w-full rounded-2xl border border-border bg-surface px-3 text-xs font-bold text-foreground shadow-xs outline-hidden focus:border-primary"
                      >
                        {filteredAccounts.map((a) => (
                          <option key={a.id} value={a.code}>
                            {a.code} — {a.name_ar}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {selectedAccountCode === "1101" && (
                    <div>
                      <label className="mb-1 block text-[11px] font-bold text-muted-foreground">
                        {isAr ? "الصندوق النقدي المرتبط *" : "Linked Cashbox *"}
                      </label>
                      <select
                        value={selectedCashboxId}
                        onChange={(e) => setSelectedCashboxId(e.target.value)}
                        className="h-10 w-full rounded-2xl border border-border bg-surface px-3 text-xs font-bold text-foreground shadow-xs outline-hidden focus:border-primary"
                      >
                        {cashboxOptions.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name_ar} {c.is_default ? (isAr ? "(الافتراضي)" : "(Default)") : ""}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {isBankOpening && (
                    <div>
                      <label className="mb-1 block text-[11px] font-bold text-muted-foreground">
                        {isAr
                          ? selectedTreasuryKind === "WALLET"
                            ? "المحفظة الإلكترونية المرتبطة *"
                            : "الحساب البنكي المرتبط *"
                          : selectedTreasuryKind === "WALLET"
                            ? "Linked wallet *"
                            : "Linked bank account *"}
                      </label>
                      <select
                        value={selectedBankAccountId}
                        onChange={(e) => setSelectedBankAccountId(e.target.value)}
                        className="h-10 w-full rounded-2xl border border-border bg-surface px-3 text-xs font-bold text-foreground shadow-xs outline-hidden focus:border-primary"
                      >
                        {selectedTreasuryBankOptions.map((bank) => (
                          <option key={bank.id} value={bank.id}>
                            {bank.name_ar} — {bank.bank_name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  {(isCashOpening || isBankOpening) && (
                    <div className="rounded-xl border-primary/20 bg-primary/5 px-3 py-2 text-[11px] font-medium text-muted-foreground">
                      {isAr
                        ? "سيُرحّل الرصيد إلى حساب دليل الأستاذ المرتبط بالوعاء المختار."
                        : "The balance posts to the chart-of-accounts account linked to the selected vessel."}
                    </div>
                  )}
                </div>
              )}

              {["ASSET", "LIABILITY", "CAPITAL"].includes(section) && (
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-muted-foreground">
                    {section === "ASSET"
                      ? isAr
                        ? "حساب الأصول الثابتة *"
                        : "Fixed Asset Account *"
                      : section === "LIABILITY"
                        ? isAr
                          ? "حساب الالتزام أو القرض *"
                          : "Liability Account *"
                        : isAr
                          ? "حساب حقوق الملكية ورأس المال *"
                          : "Capital / Equity Account *"}
                  </label>
                  <select
                    value={selectedAccountCode}
                    onChange={(e) => setSelectedAccountCode(e.target.value)}
                    className="h-10 w-full rounded-2xl border border-border bg-surface px-3 text-xs font-bold text-foreground shadow-xs outline-hidden focus:border-primary"
                  >
                    <option value="">{isAr ? "اختر الحساب..." : "Select account..."}</option>
                    {filteredAccounts.map((a) => (
                      <option key={a.id} value={a.code}>
                        {a.code} — {a.name_ar}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* سطر المبلغ والاتجاه وزر الإضافة للأقسام المالية والطرفية */}
              {section !== "STOCK" && (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:items-end">
                  <div className="col-span-1">
                    <label className="mb-1 block text-[11px] font-bold text-muted-foreground">
                      {isAr ? "طبيعة الرصيد *" : "Side *"}
                    </label>
                    <div className="flex rounded-xl border border-border bg-muted/40 p-0.5">
                      <button
                        type="button"
                        onClick={() => setSide("DEBIT")}
                        className={cn(
                          "flex-1 rounded-lg py-1.5 text-xs font-bold transition",
                          side === "DEBIT"
                            ? "bg-emerald-600 text-white shadow-xs"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {isAr ? "مدين" : "Debit"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setSide("CREDIT")}
                        className={cn(
                          "flex-1 rounded-lg py-1.5 text-xs font-bold transition",
                          side === "CREDIT"
                            ? "bg-sky-600 text-white shadow-xs"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {isAr ? "دائن" : "Credit"}
                      </button>
                    </div>
                  </div>

                  <div className="col-span-1 sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-bold text-muted-foreground">
                      {isAr ? "المبلغ الافتتاحي *" : "Amount *"}
                    </label>
                    <AmountInput
                      value={amount}
                      onValueChange={setAmount}
                      placeholder="0.00"
                      className="h-9.5 text-xs font-bold"
                    />
                  </div>

                  <div className="col-span-2 sm:col-span-1">
                    <Button
                      type="button"
                      onClick={handleAddLine}
                      className="h-9.5 w-full gap-1.5 rounded-xl bg-primary text-xs font-bold text-primary-foreground shadow-xs hover:opacity-95"
                    >
                      <Plus className="size-3.5" />
                      {isAr ? "إضافة للقيد" : "Add Line"}
                    </Button>
                  </div>
                </div>
              )}

              {/* بيان السطر الاختياري */}
              <div>
                <label className="mb-1 block text-[10px] font-medium text-muted-foreground">
                  {isAr
                    ? "البيان / الوصف التفصيلي للبند (اختياري)"
                    : "Line description / memo (optional)"}
                </label>
                <MillingInput
                  value={lineDescription}
                  onChange={(e) => setLineDescription(e.target.value)}
                  placeholder={
                    isAr
                      ? "اتركه فارغاً لإنشاء بيان آلي حسب الحساب المختار"
                      : "Leave empty for auto-generated description"
                  }
                  className="h-9 text-xs"
                />
              </div>

              {localError && (
                <div className="flex items-center gap-1.5 text-[11px] font-bold text-destructive">
                  <AlertCircle className="size-3.5 shrink-0" />
                  <span>{localError}</span>
                </div>
              )}
            </div>

            {/* ══ قائمة البنود المضافة إلى مسودة القيد ══ */}
            <div className="space-y-2.5 rounded-2xl border border-border/80 bg-surface-2/30 p-3">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-xs font-bold text-foreground">
                    {isAr ? "بنود القيد الافتتاحي المضافة" : "Added Opening Entry Lines"}
                  </h4>
                  <p className="text-[11px] text-muted-foreground">
                    {isAr
                      ? `إجمالي السطور الحالية: ${draft.length}`
                      : `Current lines: ${draft.length}`}
                  </p>
                </div>
                {draft.length > 0 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={removeAllLines}
                    className="h-7 gap-1 text-[11px] font-bold text-destructive hover:bg-destructive/10"
                  >
                    <Trash2 className="size-3" />
                    {isAr ? "مسح الكل" : "Clear all"}
                  </Button>
                )}
              </div>

              {draft.length === 0 ? (
                <div className="flex flex-col items-center gap-1.5 rounded-xl border border-dashed border-border/80 bg-muted/20 p-6 text-center">
                  <Sparkles className="size-5 text-muted-foreground" />
                  <p className="text-xs font-semibold text-foreground">
                    {isAr ? "لا بنود في القيد بعد" : "No lines yet"}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    {isAr
                      ? "اختر قسماً من الأعلى وأدخل الرصيد لإضافته للقيد الافتتاحي"
                      : "Select a section above and enter a balance to start the entry"}
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  {draft.map((line, idx) => {
                    const info = getLineDisplayInfo(line);
                    const isDebit =
                      line.side === "DEBIT" ||
                      (!line.side &&
                        ["RECEIVABLE", "CASH", "BANK", "ASSET", "STOCK", "CURRENT_ASSET"].includes(
                          line.section,
                        ));
                    return (
                      <div
                        key={idx}
                        className="flex items-center justify-between gap-3 rounded-xl border border-border/70 bg-card p-3 shadow-2xs transition hover:border-border"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span className="grid size-6 shrink-0 place-items-center rounded-lg bg-muted text-[10px] font-mono font-bold text-muted-foreground">
                            {idx + 1}
                          </span>
                          <div className="min-w-0">
                            <div className="truncate text-xs font-bold text-foreground">
                              {info.title}
                            </div>
                            <div className="truncate text-[10px] text-muted-foreground">
                              {info.sub} {line.description && `— ${line.description}`}
                            </div>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          <span
                            className={cn(
                              "rounded-lg px-2 py-0.5 text-[10px] font-bold",
                              isDebit
                                ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                                : "bg-sky-500/10 text-sky-600 dark:text-sky-400",
                            )}
                          >
                            {isDebit ? (isAr ? "مدين" : "Dr") : isAr ? "دائن" : "Cr"}
                          </span>
                          <span className="font-mono text-xs font-extrabold text-foreground">
                            {fmtNum(Number(line.amount) || 0)} {currencySymbol}
                          </span>
                          <button
                            type="button"
                            onClick={() => removeLine(idx)}
                            className="grid size-7 place-items-center rounded-lg text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive"
                            title={isAr ? "حذف البند" : "Delete line"}
                          >
                            <Trash2 className="size-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* ملاحظات القيد العامة */}
            <MillingField
              label={isAr ? "ملاحظات القيد الافتتاحي (عامة)" : "Document Notes (General)"}
              hint={
                isAr
                  ? "مثال: القيد الافتتاحي للسنة المالية 2026 أو أرصدة البداية"
                  : "e.g. Opening entry for FY2026 or initial balances"
              }
            >
              <MillingInput
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={
                  isAr
                    ? "سجّل أي إيضاحات أو مراجع مستندية للقيد الافتتاحي..."
                    : "Record notes or document references..."
                }
              />
            </MillingField>
          </div>
        </MillingPanel>

        {/* ══ سلة الاعتماد والموازنة (يسار — 5 أعمدة) ══ */}
        <div className="space-y-3 lg:sticky lg:top-4 lg:col-span-5">
          {/* تاريخ القيد — PosDatePicker */}
          <MillingPanel>
            <div className="flex items-center justify-between p-3.5">
              <div className="flex items-center gap-2.5">
                <span className="grid size-8 place-items-center rounded-lg bg-primary/10 text-primary">
                  <ClipboardCheck className="size-4" />
                </span>
                <div>
                  <h3 className="text-xs font-bold text-foreground">
                    {isAr ? "تاريخ القيد الافتتاحي" : "Entry Date"}
                  </h3>
                  <p className="text-[10px] text-muted-foreground">
                    {isAr
                      ? "يُوثق على قيد اليومية الافتتاحي في الأستاذ"
                      : "Stamped on the opening journal entry in GL"}
                  </p>
                </div>
              </div>
              <PosDatePicker
                value={effectiveDate}
                onChange={setEffectiveDate}
                lang={lang}
                label={isAr ? "تاريخ القيد" : "Entry Date"}
              />
            </div>
          </MillingPanel>

          {/* ملخص إجماليات القيد — PosTotalsCard */}
          <PosTotalsCard
            countLabel={isAr ? "بنود القيد" : "Entry lines"}
            count={draft.length}
            rows={[
              {
                label: isAr ? "إجمالي المدين" : "Total Debit",
                value: `${fmtNum(totals.debit)} ${currencySymbol}`,
                className:
                  totals.debit > 0 ? "text-emerald-600 dark:text-emerald-400 font-bold" : "",
              },
              {
                label: isAr ? "إجمالي الدائن" : "Total Credit",
                value: `${fmtNum(totals.credit)} ${currencySymbol}`,
                className: totals.credit > 0 ? "text-sky-600 dark:text-sky-400 font-bold" : "",
              },
              {
                label: isAr ? "الفارق قبل الموازنة" : "Difference before equity",
                value: `${fmtNum(Math.abs(totals.diff))} ${currencySymbol}`,
                className:
                  totals.diff !== 0
                    ? "text-amber-600 dark:text-amber-400 font-bold"
                    : "text-muted-foreground",
              },
              {
                label: isAr ? "رأس المال الموازن (حـ/ 3111)" : "Balancing Capital (3111)",
                value: `${fmtNum(autoCapital)} ${currencySymbol}`,
                className: "text-primary font-bold",
              },
            ]}
            totalLabel={isAr ? "إجمالي القيد بعد الموازنة" : "Balanced Total"}
            total={`${fmtNum(Math.max(totals.debit, totals.credit))} ${currencySymbol}`}
          />

          {/* القيد المحاسبي المتوقع */}
          {draft.length > 0 && (
            <div className="space-y-2 rounded-2xl border border-border/70 bg-surface-1/80 p-3.5">
              <div className="flex items-center gap-2 text-xs font-bold text-foreground">
                <Landmark className="size-4 text-primary" />
                {isAr ? "القيد المحاسبي المتوقع في الأستاذ العام" : "Expected GL Journal Entry"}
              </div>
              <div className="space-y-1 font-mono text-[11px]">
                {totals.debit > 0 && (
                  <div className="flex justify-between rounded-lg bg-emerald-500/8 px-2.5 py-1.5">
                    <span>
                      {isAr
                        ? "مدين · الأصول والصناديق والعملاء"
                        : "Dr · Assets, Cash & Receivables"}
                    </span>
                    <span className="font-bold text-emerald-600 dark:text-emerald-400">
                      {fmtNum(totals.debit)}
                    </span>
                  </div>
                )}
                {totals.credit > 0 && (
                  <div className="flex justify-between rounded-lg bg-sky-500/8 px-2.5 py-1.5">
                    <span>
                      {isAr ? "دائن · الالتزامات والموردين" : "Cr · Liabilities & Payables"}
                    </span>
                    <span className="font-bold text-sky-600 dark:text-sky-400">
                      {fmtNum(totals.credit)}
                    </span>
                  </div>
                )}
                {autoCapital > 0 && (
                  <div className="flex justify-between rounded-lg bg-primary/10 px-2.5 py-1.5">
                    <span>
                      {totals.diff > 0
                        ? isAr
                          ? "دائن · رأس المال وحقوق الملكية (3111)"
                          : "Cr · Equity / Capital (3111)"
                        : isAr
                          ? "مدين · رأس المال وحقوق الملكية (3111)"
                          : "Dr · Equity / Capital (3111)"}
                    </span>
                    <span className="font-bold text-primary">{fmtNum(autoCapital)}</span>
                  </div>
                )}
              </div>
              <div className="flex items-center gap-1.5 pt-1 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="size-3 shrink-0" />
                <span>
                  {isAr
                    ? "القيد متوازن تلقائياً بحساب رأس المال (حـ/ 3111)"
                    : "Auto-balanced via Capital account (3111)"}
                </span>
              </div>
            </div>
          )}

          {/* أزرار الحفظ والاعتماد */}
          <div className="space-y-2 pt-1">
            <Button
              type="button"
              onClick={handlePost}
              disabled={draft.length === 0 || save.isPending}
              className={cn(
                "h-12 w-full gap-2 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-600 text-sm font-bold text-white shadow-lg transition hover:from-emerald-700 hover:to-teal-700",
                draft.length > 0 && "active:scale-[0.99]",
              )}
            >
              {save.isPending ? (
                <span>{isAr ? "جارٍ الاعتماد والترحيل..." : "Posting..."}</span>
              ) : (
                <>
                  <CheckCircle2 className="size-4" />
                  {isAr
                    ? `اعتماد وترحيل القيد الافتتاحي (${draft.length})`
                    : `Post Opening Entry (${draft.length})`}
                </>
              )}
            </Button>

            <Button
              type="button"
              variant="outline"
              onClick={handleSaveDraft}
              disabled={draft.length === 0 || save.isPending}
              className="h-10 w-full gap-2 rounded-2xl border-border bg-card text-xs font-bold shadow-xs hover:bg-muted"
            >
              <FileText className="size-3.5" />
              {isAr ? "حفظ كمسودة (بدون ترحيل)" : "Save as Draft"}
            </Button>

            {draft.length === 0 && (
              <p className="text-center text-[10px] text-muted-foreground">
                {isAr
                  ? "أضف بنداً واحداً على الأقل لتفعيل الاعتماد والترحيل"
                  : "Add at least one line to enable posting"}
              </p>
            )}
          </div>
        </div>
      </div>

      <WarehouseFormDialog
        open={quickWarehouseOpen}
        onClose={() => setQuickWarehouseOpen(false)}
        onSaved={(wh) => {
          setSelectedWarehouseId(wh.id);
          void warehousesQuery.refetch();
        }}
      />
    </div>
  );
}
