import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { phoneInline } from "@/lib/phone-utils";
import {
  ArrowDown,
  ArrowUp,
  CornerDownLeft,
  Landmark,
  Package,
  Search,
  Truck,
  Users,
  Wallet,
} from "lucide-react";

import { cn } from "@/lib/utils";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { fuzzyMatch } from "@/lib/fuzzy-search";
import { formatUnitLabel } from "@/lib/unit-label";
import { ItemRoleBadge } from "@/components/item-role-badge";
import type {
  BankAccountItem,
  CashboxItem,
  CustomerParty,
  OpeningSection,
  StockableItem,
  SupplierParty,
} from "@/lib/opening-balances";

export type OpeningFinderCategory = "STOCK" | "RECEIVABLE" | "PAYABLE" | "TREASURY";

export interface OpeningAccountOption {
  id: string;
  code: string;
  name_ar: string;
  account_type: string;
}

export type OpeningFinderSelection =
  | {
      category: "STOCK";
      product: StockableItem;
    }
  | {
      category: "RECEIVABLE";
      customer: CustomerParty;
    }
  | {
      category: "PAYABLE";
      supplier: SupplierParty;
    }
  | {
      category: "TREASURY";
      treasuryKind: "CASHBOX" | "BANK" | "WALLET" | "GL";
      section: Extract<OpeningSection, "CASH" | "BANK">;
      id: string | null;
      title: string;
      subtitle: string;
      accountCode: string;
      cashboxId?: string | null;
      bankAccountId?: string | null;
    };

export interface OpeningItemFinderProps {
  category: OpeningFinderCategory;
  onCategoryChange: (next: OpeningFinderCategory) => void;
  stockItems: StockableItem[];
  customers: CustomerParty[];
  suppliers: SupplierParty[];
  cashboxes: CashboxItem[];
  bankAccounts: BankAccountItem[];
  accounts: OpeningAccountOption[];
  isRtl: boolean;
  disabled?: boolean;
  onPick: (selection: OpeningFinderSelection) => void;
  onTabForward?: () => void;
  limit?: number;
  className?: string;
  /** حصر التبويبات المتاحة (مثلاً المخزون فقط في التسوية الجردية). تبويب واحد يخفي شريط التبويبات. */
  categories?: OpeningFinderCategory[];
  /** تكلفة مخصّصة لعرضها بجوار الصنف (مثل المتوسط المرجح في المستودع). */
  stockCostOf?: (product: StockableItem) => number;
  /** وسم التكلفة المعروضة بجوار الصنف. */
  stockCostLabel?: string;
}

interface TreasuryEntry {
  key: string;
  treasuryKind: "CASHBOX" | "BANK" | "WALLET" | "GL";
  section: "CASH" | "BANK";
  id: string | null;
  title: string;
  subtitle: string;
  accountCode: string;
  cashboxId?: string | null;
  bankAccountId?: string | null;
  searchBlob: string;
}

const CATEGORY_TABS: Array<{
  id: OpeningFinderCategory;
  labelAr: string;
  labelEn: string;
  shortcut: string;
  icon: typeof Package;
}> = [
  { id: "STOCK", labelAr: "المخزون", labelEn: "Stock", shortcut: "Alt+1", icon: Package },
  { id: "RECEIVABLE", labelAr: "العملاء", labelEn: "Customers", shortcut: "Alt+2", icon: Users },
  { id: "PAYABLE", labelAr: "الموردين", labelEn: "Suppliers", shortcut: "Alt+3", icon: Truck },
  {
    id: "TREASURY",
    labelAr: "الصناديق والبنوك",
    labelEn: "Cash & Banks",
    shortcut: "Alt+4",
    icon: Landmark,
  },
];

function isTreasuryChartAccount(acc: OpeningAccountOption): boolean {
  const code = (acc.code || "").trim();
  // حسابات النقدية والبنوك وما في حكمها في الدليل الحسابي مباشرة دون إدخالها في الأصول المتداولة الأخرى
  return (
    code.startsWith("110") ||
    code.startsWith("111") ||
    code.startsWith("112") ||
    code.startsWith("113")
  );
}

export function OpeningItemFinder({
  category,
  onCategoryChange,
  stockItems,
  customers,
  suppliers,
  cashboxes,
  bankAccounts,
  accounts,
  isRtl,
  disabled,
  onPick,
  onTabForward,
  limit = 50,
  className,
  categories,
  stockCostOf,
  stockCostLabel,
}: OpeningItemFinderProps) {
  const visibleTabs = categories
    ? CATEGORY_TABS.filter((tab) => categories.includes(tab.id))
    : CATEGORY_TABS;
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [open, setOpen] = useState(false);
  const [visibleLimit, setVisibleLimit] = useState(limit);

  const accountById = useMemo(() => new Map(accounts.map((acc) => [acc.id, acc])), [accounts]);

  const regularCustomers = useMemo(() => customers.filter((c) => !c.is_system), [customers]);

  const regularSuppliers = useMemo(() => suppliers.filter((s) => !s.is_system), [suppliers]);

  const treasuryEntries = useMemo<TreasuryEntry[]>(() => {
    const linkedAccountIds = new Set<string>();
    const entries: TreasuryEntry[] = [];

    for (const box of cashboxes) {
      if (box.account_id) linkedAccountIds.add(box.account_id);
      const linkedCode = (box.account_id && accountById.get(box.account_id)?.code) || "1101";
      entries.push({
        key: `cashbox:${box.id}`,
        treasuryKind: "CASHBOX",
        section: "CASH",
        id: box.id,
        title: box.name_ar,
        subtitle: isRtl ? `صندوق نقدي · كود ${box.code}` : `Cashbox · ${box.code}`,
        accountCode: linkedCode,
        cashboxId: box.id,
        searchBlob: [box.name_ar, box.name_en, box.code, linkedCode, "صندوق نقدية"]
          .filter(Boolean)
          .join(" "),
      });
    }

    for (const bank of bankAccounts) {
      if (bank.account_id) linkedAccountIds.add(bank.account_id);
      const isWallet = bank.kind === "WALLET";
      const linkedCode =
        (bank.account_id && accountById.get(bank.account_id)?.code) || (isWallet ? "1131" : "1111");
      entries.push({
        key: `bank:${bank.id}`,
        treasuryKind: isWallet ? "WALLET" : "BANK",
        section: "BANK",
        id: bank.id,
        title: `${bank.bank_name} — ${bank.name_ar}`,
        subtitle: isWallet
          ? isRtl
            ? `محفظة إلكترونية${bank.account_number ? ` · ${bank.account_number}` : ""}`
            : `Wallet${bank.account_number ? ` · ${bank.account_number}` : ""}`
          : isRtl
            ? `حساب بنكي${bank.account_number ? ` · ${bank.account_number}` : ""}`
            : `Bank account${bank.account_number ? ` · ${bank.account_number}` : ""}`,
        accountCode: linkedCode,
        bankAccountId: bank.id,
        searchBlob: [
          bank.bank_name,
          bank.name_ar,
          bank.account_number,
          linkedCode,
          isWallet ? "محفظة إلكترونية" : "بنك مصرف",
        ]
          .filter(Boolean)
          .join(" "),
      });
    }

    for (const acc of accounts) {
      if (!isTreasuryChartAccount(acc) || linkedAccountIds.has(acc.id)) continue;
      const isCashCode = acc.code.startsWith("110");
      entries.push({
        key: `gl:${acc.id}`,
        treasuryKind: "GL",
        section: isCashCode ? "CASH" : "BANK",
        id: acc.id,
        title: acc.name_ar,
        subtitle: isRtl
          ? `حساب دليل الصناديق والبنوك · حـ/ ${acc.code}`
          : `Treasury GL account · ${acc.code}`,
        accountCode: acc.code,
        searchBlob: `${acc.code} ${acc.name_ar} دليل نقدية بنك`,
      });
    }

    return entries;
  }, [cashboxes, bankAccounts, accounts, accountById, isRtl]);

  const allMatches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (category === "STOCK") {
      const list = !q
        ? stockItems
        : stockItems.filter((item) => {
            const label = formatUnitLabel(
              isRtl ? item.unit?.name_ar || item.unit?.name : item.unit?.name,
              item.unit?.short_name,
            );
            return (
              fuzzyMatch([item.name_ar, item.name, item.sku, label].filter(Boolean).join(" "), q) ||
              (item.barcode ?? "").toLowerCase().includes(q)
            );
          });
      return list.map((product) => ({
        key: `stock:${product.id}`,
        selection: { category: "STOCK" as const, product },
      }));
    }

    if (category === "RECEIVABLE") {
      const list = !q
        ? regularCustomers
        : regularCustomers.filter((customer) =>
            fuzzyMatch([customer.name, customer.phone].filter(Boolean).join(" "), q),
          );
      return list.map((customer) => ({
        key: `customer:${customer.id}`,
        selection: { category: "RECEIVABLE" as const, customer },
      }));
    }

    if (category === "PAYABLE") {
      const list = !q
        ? regularSuppliers
        : regularSuppliers.filter((supplier) =>
            fuzzyMatch([supplier.name, supplier.phone].filter(Boolean).join(" "), q),
          );
      return list.map((supplier) => ({
        key: `supplier:${supplier.id}`,
        selection: { category: "PAYABLE" as const, supplier },
      }));
    }

    const list = !q
      ? treasuryEntries
      : treasuryEntries.filter((entry) => fuzzyMatch(entry.searchBlob, q));
    return list.map((entry) => ({
      key: entry.key,
      selection: {
        category: "TREASURY" as const,
        treasuryKind: entry.treasuryKind,
        section: entry.section,
        id: entry.id,
        title: entry.title,
        subtitle: entry.subtitle,
        accountCode: entry.accountCode,
        cashboxId: entry.cashboxId,
        bankAccountId: entry.bankAccountId,
      },
    }));
  }, [category, query, stockItems, regularCustomers, regularSuppliers, treasuryEntries, isRtl]);

  useEffect(() => {
    setVisibleLimit(limit);
  }, [query, category, limit, open]);

  const results = useMemo(() => allMatches.slice(0, visibleLimit), [allMatches, visibleLimit]);

  useEffect(() => {
    setActiveIndex((current) =>
      current >= results.length ? Math.max(0, results.length - 1) : current,
    );
  }, [results.length]);

  useEffect(() => {
    if (!open) return;
    const node = listRef.current?.querySelector<HTMLElement>(
      `[data-option-index="${activeIndex}"]`,
    );
    node?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, open, results.length]);

  const optionId = (index: number) => `opening-finder-option-${index}`;

  const pick = useCallback(
    (selection: OpeningFinderSelection) => {
      onPick(selection);
      setQuery("");
      setOpen(false);
      setActiveIndex(0);
    },
    [onPick],
  );

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (["Enter", "ArrowDown", "ArrowUp", "Escape"].includes(event.key)) {
      event.stopPropagation();
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) setOpen(true);
      setActiveIndex((i) => {
        const next = Math.min(i + 1, Math.max(0, allMatches.length - 1));
        if (next >= visibleLimit - 4 && visibleLimit < allMatches.length) {
          setVisibleLimit((v) => Math.min(allMatches.length, v + limit));
        }
        return Math.min(next, Math.max(0, allMatches.length - 1));
      });
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((i) => Math.max(0, i - 1));
      return;
    }

    if (event.key === "Escape") {
      if (open) {
        event.preventDefault();
        setOpen(false);
      } else {
        setQuery("");
      }
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      const target = results[activeIndex] ?? results[0];
      if (target) pick(target.selection);
      return;
    }

    if (event.key === "Tab" && !event.shiftKey) {
      event.preventDefault();
      setOpen(false);
      if (onTabForward) onTabForward();
      else inputRef.current?.blur();
    }
  }

  const placeholder = useMemo(() => {
    if (!isRtl) {
      switch (category) {
        case "STOCK":
          return "Search stock item, SKU or barcode… ( / )";
        case "RECEIVABLE":
          return "Search customer name or phone… ( / )";
        case "PAYABLE":
          return "Search supplier name or phone… ( / )";
        case "TREASURY":
          return "Search cashbox, bank, wallet or GL code… ( / )";
      }
    }
    switch (category) {
      case "STOCK":
        return "ابحث باسم الصنف أو الكود أو الباركود… ( / )";
      case "RECEIVABLE":
        return "ابحث باسم العميل أو رقم الهاتف… ( / )";
      case "PAYABLE":
        return "ابحث باسم المورد أو رقم الهاتف… ( / )";
      case "TREASURY":
        return "ابحث باسم الصندوق أو البنك أو المحفظة أو الحساب… ( / )";
    }
  }, [category, isRtl]);

  const counts = {
    STOCK: stockItems.length,
    RECEIVABLE: regularCustomers.length,
    PAYABLE: regularSuppliers.length,
    TREASURY: treasuryEntries.length,
  };

  return (
    <div className={cn("space-y-2", className)}>
      {/* شريط الترحيلات الأربعة الأساسية داخل محرك البحث الموحد */}
      {visibleTabs.length > 1 && (
        <div
          role="tablist"
          aria-label={isRtl ? "نطاق البحث والإضافة" : "Search scope"}
          className="flex flex-wrap items-center gap-1 rounded-xl border border-border/75 bg-surface-2/60 p-1"
        >
          {visibleTabs.map((tab) => {
            const Icon = tab.icon;
            const active = category === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  onCategoryChange(tab.id);
                  setQuery("");
                  setActiveIndex(0);
                  requestAnimationFrame(() => inputRef.current?.focus());
                }}
                className={cn(
                  "flex min-w-[6.5rem] flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-bold transition",
                  active
                    ? "border border-border/70 bg-card text-primary shadow-xs"
                    : "text-muted-foreground hover:bg-surface/60 hover:text-foreground",
                )}
                title={tab.shortcut}
              >
                <Icon className="size-3.5 shrink-0" />
                <span className="truncate">{isRtl ? tab.labelAr : tab.labelEn}</span>
                <span
                  className={cn(
                    "font-mono text-[10px] tabular-nums",
                    active ? "text-primary/80" : "text-muted-foreground/70",
                  )}
                >
                  {toSystemDigits(counts[tab.id])}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* حقل البحث الموحد المطابق لحقل البحث في إنشاء فاتورة المبيعات */}
      <div className="relative">
        <div
          className={cn(
            "flex h-11 items-center gap-2.5 rounded-xl border bg-surface px-3.5 transition",
            open
              ? "border-primary/60 ring-4 ring-primary/10"
              : "border-border/80 hover:border-border",
          )}
        >
          <Search className="size-4 shrink-0 text-muted-foreground" />
          <input
            data-document-finder=""
            ref={inputRef}
            data-opening-finder
            data-form-nav-skip
            value={query}
            disabled={disabled}
            dir={isRtl ? "rtl" : "ltr"}
            onChange={(e) => {
              setQuery(e.target.value);
              setOpen(true);
              setActiveIndex(0);
            }}
            onFocus={() => setOpen(true)}
            onBlur={() => {
              window.setTimeout(() => setOpen(false), 120);
            }}
            onKeyDown={handleKeyDown}
            role="combobox"
            aria-expanded={open}
            aria-controls="opening-finder-results"
            aria-autocomplete="list"
            aria-activedescendant={open && results[activeIndex] ? optionId(activeIndex) : undefined}
            aria-label={placeholder}
            placeholder={placeholder}
            className="h-full flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground/70"
          />
          {query && (
            <span className="hidden shrink-0 rounded-md border border-border/60 bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground sm:inline">
              {toSystemDigits(results.length)} / {toSystemDigits(allMatches.length)}
            </span>
          )}
          <kbd className="hidden shrink-0 items-center gap-0.5 rounded-md border border-border/70 bg-surface-2 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground sm:inline-flex">
            <CornerDownLeft className="size-2.5" />
            {isRtl ? "إضافة" : "add"}
          </kbd>
        </div>

        {open && (
          <div
            onMouseDown={(e) => e.preventDefault()}
            className="absolute inset-x-0 top-[calc(100%+6px)] z-30 overflow-hidden rounded-xl border border-border/80 bg-popover/98 shadow-2xl backdrop-blur-xl"
          >
            {results.length === 0 ? (
              <div className="flex flex-col items-center gap-1 px-4 py-6 text-center">
                <Package className="size-5 text-muted-foreground/50" />
                <p className="text-xs font-semibold text-foreground">
                  {isRtl ? "لا توجد نتائج مطابقة" : "No matching results"}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {isRtl
                    ? "جرّب كلمة بحث أخرى أو اختر تبويباً آخر من الأعلى."
                    : "Try another keyword or switch category above."}
                </p>
              </div>
            ) : (
              <ul
                ref={listRef}
                id="opening-finder-results"
                role="listbox"
                aria-label={isRtl ? "نتائج البحث" : "Search results"}
                onWheel={(e) => e.stopPropagation()}
                onScroll={(e) => {
                  const el = e.currentTarget;
                  if (
                    visibleLimit < allMatches.length &&
                    el.scrollTop + el.clientHeight >= el.scrollHeight - 48
                  ) {
                    setVisibleLimit((v) => Math.min(allMatches.length, v + limit));
                  }
                }}
                className="max-h-[min(22rem,50dvh)] overflow-y-auto overscroll-contain p-1.5 custom-scrollbar"
              >
                {results.map((entry, index) => {
                  const active = index === activeIndex;
                  const sel = entry.selection;

                  if (sel.category === "STOCK") {
                    const p = sel.product;
                    const displayName = (isRtl ? p.name_ar || p.name : p.name) || p.name;
                    const unitLabel = formatUnitLabel(
                      isRtl ? p.unit?.name_ar || p.unit?.name : p.unit?.name,
                      p.unit?.short_name,
                    );
                    return (
                      <li
                        key={entry.key}
                        id={optionId(index)}
                        data-option-index={index}
                        role="option"
                        aria-selected={active}
                        onMouseEnter={() => setActiveIndex(index)}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => pick(sel)}
                        className={cn(
                          "flex cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 transition-colors",
                          active ? "bg-primary/10" : "hover:bg-surface-2/70",
                        )}
                      >
                        <span
                          className={cn(
                            "grid size-8 shrink-0 place-items-center rounded-lg border",
                            active
                              ? "border-primary/40 bg-primary/20 text-primary"
                              : "border-border/60 bg-surface-2 text-muted-foreground",
                          )}
                        >
                          <Package className="size-4" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-sm font-semibold text-foreground">
                              {displayName}
                            </span>
                            {p.sku && (
                              <span className="shrink-0 rounded border border-border/60 bg-surface-2/80 px-1 font-mono text-[10px] text-muted-foreground">
                                {p.sku}
                              </span>
                            )}
                            <ItemRoleBadge
                              itemClass={p.item_class}
                              itemNature={p.item_nature}
                              inventoryPolicy={p.inventory_policy}
                              isRtl={isRtl}
                            />
                          </div>
                          <div className="mt-0.5 flex items-center gap-3 text-[11px] text-muted-foreground">
                            <span>
                              {isRtl ? "الوحدة:" : "Unit:"}{" "}
                              <strong className="font-medium text-foreground/80">
                                {unitLabel || "—"}
                              </strong>
                            </span>
                            <span>
                              {isRtl ? "الترحيل:" : "Ledger:"}{" "}
                              <span className="font-medium text-foreground/80">
                                {isRtl ? "حساب الصنف التلقائي" : "Item ledger account"}
                              </span>
                            </span>
                          </div>
                        </div>
                        <div className="shrink-0 text-end">
                          <div className="font-mono text-xs font-bold tabular-nums text-foreground">
                            {toSystemDigits(
                              money(stockCostOf ? stockCostOf(p) : Number(p.cost_price ?? 0)),
                            )}
                          </div>
                          <span className="text-[10px] text-muted-foreground">
                            {stockCostLabel ?? (isRtl ? "سعر التكلفة" : "Cost")}
                          </span>
                        </div>
                        {active && (
                          <CornerDownLeft className="size-3.5 shrink-0 text-primary" aria-hidden />
                        )}
                      </li>
                    );
                  }

                  if (sel.category === "RECEIVABLE") {
                    const c = sel.customer;
                    const bal = Number(c.balance ?? 0);
                    return (
                      <li
                        key={entry.key}
                        id={optionId(index)}
                        data-option-index={index}
                        role="option"
                        aria-selected={active}
                        onMouseEnter={() => setActiveIndex(index)}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => pick(sel)}
                        className={cn(
                          "flex cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 transition-colors",
                          active ? "bg-primary/10" : "hover:bg-surface-2/70",
                        )}
                      >
                        <span
                          className={cn(
                            "grid size-8 shrink-0 place-items-center rounded-lg border",
                            active
                              ? "border-primary/40 bg-primary/20 text-primary"
                              : "border-border/60 bg-surface-2 text-muted-foreground",
                          )}
                        >
                          <Users className="size-4" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-sm font-semibold text-foreground">
                              {c.name}
                            </span>
                            <span className="shrink-0 rounded border border-emerald-500/25 bg-emerald-500/10 px-1 font-mono text-[10px] text-emerald-700 dark:text-emerald-300">
                              حـ/ 1211
                            </span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-muted-foreground">
                            {c.phone
                              ? `${isRtl ? "الهاتف:" : "Phone:"} ${phoneInline(c.phone)}`
                              : isRtl
                                ? "ذمم عملاء — مدين افتراضياً"
                                : "Customer receivable"}
                          </div>
                        </div>
                        <div className="shrink-0 text-end">
                          <div className="font-mono text-xs font-bold tabular-nums text-foreground">
                            {toSystemDigits(money(bal))}
                          </div>
                          <span className="text-[10px] text-muted-foreground">
                            {isRtl ? "الرصيد الحالي" : "Current bal."}
                          </span>
                        </div>
                        {active && (
                          <CornerDownLeft className="size-3.5 shrink-0 text-primary" aria-hidden />
                        )}
                      </li>
                    );
                  }

                  if (sel.category === "PAYABLE") {
                    const s = sel.supplier;
                    const bal = Number(s.balance ?? 0);
                    return (
                      <li
                        key={entry.key}
                        id={optionId(index)}
                        data-option-index={index}
                        role="option"
                        aria-selected={active}
                        onMouseEnter={() => setActiveIndex(index)}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => pick(sel)}
                        className={cn(
                          "flex cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 transition-colors",
                          active ? "bg-primary/10" : "hover:bg-surface-2/70",
                        )}
                      >
                        <span
                          className={cn(
                            "grid size-8 shrink-0 place-items-center rounded-lg border",
                            active
                              ? "border-primary/40 bg-primary/20 text-primary"
                              : "border-border/60 bg-surface-2 text-muted-foreground",
                          )}
                        >
                          <Truck className="size-4" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-sm font-semibold text-foreground">
                              {s.name}
                            </span>
                            <span className="shrink-0 rounded border border-sky-500/25 bg-sky-500/10 px-1 font-mono text-[10px] text-sky-700 dark:text-sky-300">
                              حـ/ 2111
                            </span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-muted-foreground">
                            {s.phone
                              ? `${isRtl ? "الهاتف:" : "Phone:"} ${phoneInline(s.phone)}`
                              : isRtl
                                ? "ذمم موردين — دائن افتراضياً"
                                : "Supplier payable"}
                          </div>
                        </div>
                        <div className="shrink-0 text-end">
                          <div className="font-mono text-xs font-bold tabular-nums text-foreground">
                            {toSystemDigits(money(bal))}
                          </div>
                          <span className="text-[10px] text-muted-foreground">
                            {isRtl ? "الرصيد الحالي" : "Current bal."}
                          </span>
                        </div>
                        {active && (
                          <CornerDownLeft className="size-3.5 shrink-0 text-primary" aria-hidden />
                        )}
                      </li>
                    );
                  }

                  const Icon = sel.treasuryKind === "CASHBOX" ? Wallet : Landmark;
                  return (
                    <li
                      key={entry.key}
                      id={optionId(index)}
                      data-option-index={index}
                      role="option"
                      aria-selected={active}
                      onMouseEnter={() => setActiveIndex(index)}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => pick(sel)}
                      className={cn(
                        "flex cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 transition-colors",
                        active ? "bg-primary/10" : "hover:bg-surface-2/70",
                      )}
                    >
                      <span
                        className={cn(
                          "grid size-8 shrink-0 place-items-center rounded-lg border",
                          active
                            ? "border-primary/40 bg-primary/20 text-primary"
                            : "border-border/60 bg-surface-2 text-muted-foreground",
                        )}
                      >
                        <Icon className="size-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-sm font-semibold text-foreground">
                            {sel.title}
                          </span>
                          <span className="shrink-0 rounded border border-border/60 bg-surface-2 px-1 font-mono text-[10px] text-muted-foreground">
                            حـ/ {sel.accountCode}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-muted-foreground">
                          {sel.subtitle}
                        </div>
                      </div>
                      <span className="shrink-0 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                        {isRtl ? "مدين" : "Debit"}
                      </span>
                      {active && (
                        <CornerDownLeft className="size-3.5 shrink-0 text-primary" aria-hidden />
                      )}
                    </li>
                  );
                })}
              </ul>
            )}

            <div className="flex items-center justify-between gap-2 border-t border-border/60 bg-muted/30 px-3 py-1.5 text-[10px] text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <ArrowUp className="size-2.5" />
                <ArrowDown className="size-2.5" />
                {isRtl ? "تنقّل" : "move"}
              </span>
              <span className="inline-flex items-center gap-1">
                <CornerDownLeft className="size-2.5" />
                {isRtl ? "إضافة البند" : "add line"}
              </span>
              <span className="inline-flex items-center gap-1">
                <kbd className="rounded border border-border/70 bg-surface px-1">Esc</kbd>
                {isRtl ? "إغلاق" : "close"}
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
