import { withCurrencySymbol } from "@/lib/format";
import { memo, useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  handleLineCellNavigation,
  lineCellProps,
  LINE_GRID_ATTRIBUTE,
} from "@/lib/keyboard/line-grid-navigation";
import {
  ArrowLeftRight,
  GripVertical,
  Landmark,
  Plus,
  Package,
  Scale,
  Trash2,
  Truck,
  Users,
  Wallet,
} from "lucide-react";

import { cn } from "@/lib/utils";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { formatUnitLabel } from "@/lib/unit-label";
import { QuantityInput } from "@/components/ui/quantity-input";
import { AmountInput } from "@/components/ui/amount-input";
import { ItemRoleBadge } from "@/components/item-role-badge";
import { ItemRoleAvatar } from "@/components/products/item-role-avatar";
import { PartyAvatar } from "@/components/commerce/party-picker";
import { SettlementKindAvatar } from "@/components/documents/settlement-kind-avatar";
import { DocumentLinesEmptyState } from "@/components/documents/document-lines-empty-state";
import type {
  BankAccountItem,
  CashboxItem,
  CustomerParty,
  OpeningSection,
  StockWarehouseOption,
  StockableItem,
  SupplierParty,
} from "@/lib/opening-balances";
import type { OpeningGridDraftLine } from "./use-opening-entry";
import { CurrencySelect } from "@/components/currency/currency-select";
import {
  isTreasuryVesselLine,
  treasuryOriginalAmount,
} from "@/lib/opening-balances/treasury-lines";
import { normalizeCurrencyCode, vesselCurrencyOf } from "@/lib/payments/vessel-currency";

export interface OpeningLinesGridProps {
  lines: OpeningGridDraftLine[];
  focusLineKey?: string | null;
  focusLineRequest?: number;
  isRtl: boolean;
  stockItems: StockableItem[];
  warehouses: StockWarehouseOption[];
  customers: CustomerParty[];
  suppliers: SupplierParty[];
  cashboxes: CashboxItem[];
  bankAccounts: BankAccountItem[];
  onUpdate: (index: number, patch: Partial<OpeningGridDraftLine>) => void;
  onRemove: (index: number) => void;
  onMove: (index: number, direction: -1 | 1) => void;
  onRequestAdd?: () => void;
  onExitForward?: () => void;
  /** E7: العملة الأساسية — سطور الصندوق/البنك تُدخل بعملتها وتُعرض بمعادلها. */
  baseCurrency?: string | null;
  /** آخر سعر صرف معروف لعملة (مقترح عند تغيير عملة السطر). */
  rateFor?: (currencyCode: string) => number | null;
  /** إضافة رصيد بعملة أخرى للصندوق نفسه. */
  onAddCurrency?: (index: number) => void;
}

type CellField = "qty" | "amount";

interface CellHandle {
  row: number;
  field: CellField;
  el: HTMLInputElement | null;
}

const SECTION_META: Record<
  OpeningSection,
  { ar: string; en: string; badgeClass: string; icon: typeof Package }
> = {
  STOCK: {
    ar: "مخزون",
    en: "Stock",
    badgeClass: "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300",
    icon: Package,
  },
  RECEIVABLE: {
    ar: "عميل",
    en: "Customer",
    badgeClass: "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
    icon: Users,
  },
  PAYABLE: {
    ar: "مورد",
    en: "Supplier",
    badgeClass: "border-sky-500/25 bg-sky-500/10 text-sky-700 dark:text-sky-300",
    icon: Truck,
  },
  CASH: {
    ar: "صندوق",
    en: "Cashbox",
    badgeClass: "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
    icon: Wallet,
  },
  BANK: {
    ar: "بنك / محفظة",
    en: "Bank / Wallet",
    badgeClass: "border-primary/25 bg-primary/10 text-primary",
    icon: Landmark,
  },
  CURRENT_ASSET: {
    ar: "نقدية وما في حكمها",
    en: "Cash & Bank",
    badgeClass: "border-primary/25 bg-primary/10 text-primary",
    icon: Landmark,
  },
  ASSET: {
    ar: "أصل",
    en: "Asset",
    badgeClass: "border-border bg-surface-2 text-muted-foreground",
    icon: Scale,
  },
  LIABILITY: {
    ar: "التزام",
    en: "Liability",
    badgeClass: "border-border bg-surface-2 text-muted-foreground",
    icon: Scale,
  },
  CAPITAL: {
    ar: "رأس مال",
    en: "Capital",
    badgeClass: "border-border bg-surface-2 text-muted-foreground",
    icon: Scale,
  },
};

function resolvedAccountHint(line: OpeningGridDraftLine): string | null {
  if (line.ledger_account_code) return line.ledger_account_code;
  switch (line.section) {
    case "RECEIVABLE":
      return line.side === "CREDIT" ? "2121" : "1211";
    case "PAYABLE":
      return line.side === "DEBIT" ? "1132" : "2111";
    case "CASH":
      return "1101";
    case "BANK":
      return "1111";
    case "ASSET":
      return "1411";
    case "LIABILITY":
      return "2111";
    case "CAPITAL":
      return "3111";
    default:
      return null;
  }
}

/**
 * طبيعة رصيد الجهة بحسب الطرف — نفس منطق الترحيل في الخادم دون أي تغيير:
 *   عميل مدين  ← مستحق على العميل (1211)      عميل دائن ← دفعة مقدمة من العميل (2121)
 *   مورد دائن  ← مستحق للمورد (2111)          مورد مدين ← سلفة/دفعة مقدمة للمورد (1132)
 * الدفعات المقدمة لها لون بنفسجي مستقل حتى لا تُقرأ كذمة عادية.
 */
function openingBalanceNature(
  section: OpeningSection,
  side: "DEBIT" | "CREDIT" | null | undefined,
): { advance: boolean; ar: string; en: string } | null {
  const isDebit = side !== "CREDIT";
  if (section === "RECEIVABLE") {
    return isDebit
      ? { advance: false, ar: "مستحق على العميل", en: "Owed by customer" }
      : { advance: true, ar: "دفعة مقدمة من العميل", en: "Customer advance" };
  }
  if (section === "PAYABLE") {
    return isDebit
      ? { advance: true, ar: "سلفة مقدمة للمورد", en: "Supplier advance" }
      : { advance: false, ar: "مستحق للمورد", en: "Owed to supplier" };
  }
  return null;
}

const ADVANCE_TONE = {
  badge: "border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300",
  button:
    "border-violet-500/30 bg-violet-500/10 text-violet-700 hover:bg-violet-500/15 dark:text-violet-300",
  amount: "text-violet-700 dark:text-violet-300",
};

interface RowProps {
  line: OpeningGridDraftLine;
  index: number;
  active: boolean;
  isRtl: boolean;
  product?: StockableItem;
  entityTitle: string;
  warehouses: StockWarehouseOption[];
  registerCell: (row: number, field: CellField, el: HTMLInputElement | null) => void;
  onFocusRow: (index: number) => void;
  onUpdate: (index: number, patch: Partial<OpeningGridDraftLine>) => void;
  onRemove: (index: number) => void;
  onCellKeyDown: (event: KeyboardEvent<HTMLInputElement>, row: number, field: CellField) => void;
  baseCurrency?: string | null;
  /** عملة البنك/المحفظة الثابتة للسطر — تقفل اختيار العملة. */
  fixedCurrency?: string | null;
  rateFor?: (currencyCode: string) => number | null;
  onAddCurrency?: (index: number) => void;
}

const OpeningLineRow = memo(function OpeningLineRow({
  line,
  index,
  active,
  isRtl,
  product,
  entityTitle,
  warehouses,
  registerCell,
  onFocusRow,
  onUpdate,
  onRemove,
  onCellKeyDown,
  baseCurrency,
  fixedCurrency,
  rateFor,
  onAddCurrency,
}: RowProps) {
  const isStock = line.section === "STOCK";
  const isTreasury = isTreasuryVesselLine(line);
  const lineCurrency = normalizeCurrencyCode(line.currency_code);
  const base = normalizeCurrencyCode(baseCurrency);
  const isForeign = Boolean(isTreasury && lineCurrency && base && lineCurrency !== base);
  const originalAmount = isTreasury ? treasuryOriginalAmount(line) : 0;
  const isDebit = line.side !== "CREDIT";
  const meta = SECTION_META[line.section] ?? SECTION_META.ASSET;
  const SectionIcon = meta.icon;
  const glCode = resolvedAccountHint(line);
  const nature = openingBalanceNature(line.section, line.side);
  const isAdvance = Boolean(nature?.advance);
  const unitLabel = product
    ? formatUnitLabel(
        isRtl ? product.unit?.name_ar || product.unit?.name : product.unit?.name,
        product.unit?.short_name,
      )
    : "";

  const qtyRef = useCallback(
    (el: HTMLInputElement | null) => registerCell(index, "qty", el),
    [registerCell, index],
  );
  const amountRef = useCallback(
    (el: HTMLInputElement | null) => registerCell(index, "amount", el),
    [registerCell, index],
  );

  function toggleSide() {
    const nextSide = isDebit ? "CREDIT" : "DEBIT";
    let nextCode = line.ledger_account_code;
    if (line.section === "RECEIVABLE") {
      nextCode = nextSide === "DEBIT" ? "1211" : "2121";
    } else if (line.section === "PAYABLE") {
      nextCode = nextSide === "CREDIT" ? "2111" : "1132";
    }
    onUpdate(index, { side: nextSide, ledger_account_code: nextCode });
  }

  return (
    <tr
      onFocusCapture={() => onFocusRow(index)}
      className={cn("group transition-colors", active ? "bg-primary/5" : "hover:bg-muted/30")}
    >
      <td className="px-2 py-2 text-center align-middle font-mono text-[11px] text-muted-foreground">
        <div className="flex items-center justify-center gap-1">
          <span className="opacity-0 transition group-hover:opacity-100">
            <GripVertical className="size-3 cursor-grab text-muted-foreground/60" />
          </span>
          <span>{toSystemDigits(index + 1)}</span>
        </div>
      </td>

      {/* البند والحساب / الجهة */}
      <td className="px-3 py-2 align-middle">
        <div className="flex items-center gap-2.5">
          {isStock ? (
            <ItemRoleAvatar
              size="xs"
              isRtl={isRtl}
              active={active}
              itemClass={product?.item_class}
              itemNature={product?.item_nature}
              inventoryPolicy={product?.inventory_policy}
            />
          ) : line.section === "RECEIVABLE" || line.section === "PAYABLE" ? (
            <PartyAvatar name={entityTitle} className="size-7 text-[10px]" />
          ) : (
            <SettlementKindAvatar
              size="xs"
              isRtl={isRtl}
              active={active}
              kind={
                line.section === "CASH" ? "cashbox" : line.section === "BANK" ? "bank" : "ledger"
              }
            />
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="max-w-[30ch] truncate text-[13px] font-semibold text-foreground">
                {entityTitle}
              </span>
              <span
                className={cn(
                  "inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 text-[9px] font-bold",
                  meta.badgeClass,
                )}
              >
                <SectionIcon className="size-2.5" />
                {isRtl ? meta.ar : meta.en}
              </span>
            </div>

            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
              {isStock && product && (
                <>
                  <ItemRoleBadge
                    itemClass={product.item_class}
                    itemNature={product.item_nature}
                    inventoryPolicy={product.inventory_policy}
                    isRtl={isRtl}
                  />
                  {product.sku && <span className="font-mono">{product.sku}</span>}
                  {unitLabel && (
                    <span className="rounded border border-border/60 bg-surface-2 px-1 text-[9px] font-semibold text-foreground/80">
                      {unitLabel}
                    </span>
                  )}
                </>
              )}
              {nature && (
                <span
                  className={cn(
                    "rounded-full border px-1.5 py-px text-[9px] font-bold",
                    isAdvance
                      ? ADVANCE_TONE.badge
                      : "border-border/60 bg-surface-2 text-muted-foreground",
                  )}
                >
                  {isRtl ? nature.ar : nature.en}
                </span>
              )}
              {!isStock && glCode && (
                <span className="font-mono text-[10px] text-muted-foreground">حـ/ {glCode}</span>
              )}
              {isStock && !glCode && (
                <span className="text-[10px] text-muted-foreground">
                  {isRtl ? "حساب الصنف التلقائي" : "Item ledger"}
                </span>
              )}
            </div>
          </div>
        </div>
      </td>

      {/* المستودع للمخزون أو طبيعة الاتجاه (مدين / دائن) للحسابات والجهات */}
      <td className="px-2 py-2 align-middle text-center">
        {isStock ? (
          <select
            value={line.warehouse_id ?? warehouses[0]?.id ?? ""}
            onChange={(e) => onUpdate(index, { warehouse_id: e.target.value })}
            data-form-nav
            aria-label={isRtl ? `مستودع البند ${index + 1}` : `Warehouse of line ${index + 1}`}
            className="h-8 w-full min-w-28 rounded-lg border border-border/70 bg-surface px-1.5 text-center text-[11px] font-semibold text-foreground outline-none transition focus:border-primary/60 focus:ring-2 focus:ring-primary/15"
          >
            {warehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {isRtl ? w.name_ar || w.name : w.name}
              </option>
            ))}
          </select>
        ) : (
          <button
            type="button"
            tabIndex={-1}
            onClick={toggleSide}
            title={isRtl ? "تبديل الطرف (مدين / دائن)" : "Toggle Debit / Credit"}
            className={cn(
              "inline-flex h-8 min-w-24 cursor-pointer items-center justify-center gap-1 rounded-lg border px-2 text-[11px] font-bold transition active:scale-[0.98]",
              isAdvance
                ? ADVANCE_TONE.button
                : isDebit
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/15 dark:text-emerald-300"
                  : "border-sky-500/30 bg-sky-500/10 text-sky-700 hover:bg-sky-500/15 dark:text-sky-300",
            )}
          >
            <ArrowLeftRight className="size-3" />
            <span>{isDebit ? (isRtl ? "مدين" : "Debit") : isRtl ? "دائن" : "Credit"}</span>
          </button>
        )}
      </td>

      {/* الكمية (للمخزون فقط) */}
      <td className="px-2 py-2 align-middle text-center">
        {isStock ? (
          <div className="min-w-24">
            <QuantityInput
              ref={qtyRef}
              decimals={3}
              min={0}
              value={line.quantity == null ? null : Number(line.quantity)}
              onValueChange={(v) => onUpdate(index, { quantity: v == null ? 0 : v })}
              onFocus={(e) => {
                onFocusRow(index);
                e.currentTarget.select();
              }}
              onKeyDown={(e) => onCellKeyDown(e, index, "qty")}
              {...lineCellProps(index, "qty")}
              className="h-8 rounded-lg border-border/70 bg-surface px-2 text-center [text-align:center] [direction:ltr]"
              containerClassName="[&_input]:h-8 [&_input]:text-center"
              aria-label={isRtl ? `كمية البند ${index + 1}` : `Quantity of line ${index + 1}`}
            />
          </div>
        ) : isTreasury ? (
          <div className="flex min-w-32 flex-col items-stretch gap-1">
            <div className="flex items-center gap-1">
              <div className="min-w-0 flex-1">
                <CurrencySelect
                  value={lineCurrency}
                  baseCurrency={base ?? undefined}
                  disabled={Boolean(fixedCurrency)}
                  onChange={(code) =>
                    onUpdate(index, {
                      currency_code: code,
                      exchange_rate: rateFor?.(code) ?? null,
                    })
                  }
                  variant="compact"
                  size="sm"
                  triggerClassName="h-8 rounded-lg"
                  aria-label={
                    isRtl ? `عملة رصيد البند ${index + 1}` : `Currency of line ${index + 1}`
                  }
                />
              </div>
              {onAddCurrency && line.cashbox_id && (
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={() => onAddCurrency(index)}
                  title={
                    isRtl
                      ? "إضافة رصيد بعملة أخرى لهذا الصندوق"
                      : "Add another currency to this cashbox"
                  }
                  aria-label={isRtl ? "إضافة عملة أخرى" : "Add another currency"}
                  className="grid size-8 shrink-0 place-items-center rounded-lg border border-dashed border-border/80 text-muted-foreground transition hover:border-primary/50 hover:text-primary"
                >
                  <Plus className="size-3.5" />
                </button>
              )}
            </div>
            {isForeign && (
              <label className="flex items-center gap-1 text-[10px] text-muted-foreground">
                <span className="shrink-0">{isRtl ? "السعر" : "Rate"}</span>
                <AmountInput
                  min={0}
                  hideClear
                  showInWords={false}
                  value={
                    line.exchange_rate != null && line.exchange_rate > 0
                      ? Number(line.exchange_rate)
                      : null
                  }
                  onValueChange={(v) => onUpdate(index, { exchange_rate: v && v > 0 ? v : null })}
                  placeholder={isRtl ? "أدخل السعر" : "Rate"}
                  className="h-7 rounded-md border-border/70 bg-surface text-center text-[11px] [text-align:center]"
                  containerClassName="flex-1 [&_input]:h-7 [&_input]:text-center"
                  aria-label={
                    isRtl
                      ? `سعر صرف ${lineCurrency} للبند ${index + 1}`
                      : `${lineCurrency} rate for line ${index + 1}`
                  }
                />
              </label>
            )}
          </div>
        ) : (
          <span className="text-xs text-muted-foreground/60">—</span>
        )}
      </td>

      {/* سعر التكلفة (للمخزون) أو المبلغ الافتتاحي (للجهات والصناديق والبنوك) */}
      <td className="px-2 py-2 align-middle">
        <div className="min-w-28">
          <AmountInput
            ref={amountRef}
            min={0}
            hideClear
            showInWords={false}
            value={
              isStock
                ? line.unit_cost != null && line.unit_cost > 0
                  ? Number(line.unit_cost)
                  : null
                : isTreasury
                  ? originalAmount > 0
                    ? originalAmount
                    : null
                  : line.amount > 0
                    ? Number(line.amount)
                    : null
            }
            onValueChange={(v) => {
              const num = v ?? 0;
              if (isStock) onUpdate(index, { unit_cost: num });
              else onUpdate(index, { amount: num });
            }}
            onFocus={(e) => {
              onFocusRow(index);
              e.currentTarget.select();
            }}
            onKeyDown={(e) => onCellKeyDown(e, index, "amount")}
            {...lineCellProps(index, "amount")}
            placeholder="0"
            className="h-8 rounded-lg border-border/70 bg-surface text-center [text-align:center]"
            containerClassName="[&_input]:h-8 [&_input]:text-center"
            aria-label={
              isStock
                ? isRtl
                  ? `سعر تكلفة البند ${index + 1}`
                  : `Unit cost of line ${index + 1}`
                : isRtl
                  ? `مبلغ البند ${index + 1}`
                  : `Amount of line ${index + 1}`
            }
          />
        </div>
      </td>

      {/* الإجمالي */}
      <td className="px-3 py-2 align-middle text-end">
        <span
          className={cn(
            "block font-mono text-[13px] font-bold tabular-nums",
            isAdvance
              ? ADVANCE_TONE.amount
              : isDebit
                ? "text-emerald-700 dark:text-emerald-400"
                : "text-sky-700 dark:text-sky-400",
          )}
        >
          {toSystemDigits(money(Number(line.amount) || 0))}
        </span>
        <span className="block text-[9px] text-muted-foreground">
          {isDebit ? (isRtl ? "مدين" : "Dr") : isRtl ? "دائن" : "Cr"}
          {isForeign && (
            <span className="ms-1 font-mono [direction:ltr]">
              {withCurrencySymbol(toSystemDigits(money(originalAmount)), lineCurrency)}
              {!(Number(line.exchange_rate) > 0) && (
                <span className="ms-1 font-sans font-semibold text-amber-600 dark:text-amber-400">
                  {isRtl ? "بلا سعر" : "no rate"}
                </span>
              )}
            </span>
          )}
        </span>
      </td>

      {/* حذف */}
      <td className="px-2 py-2 text-center align-middle">
        <button
          type="button"
          tabIndex={-1}
          onClick={() => onRemove(index)}
          title={isRtl ? "حذف البند (Alt+Delete)" : "Remove line (Alt+Delete)"}
          aria-label={isRtl ? `حذف البند ${index + 1}` : `Remove line ${index + 1}`}
          className="grid size-7 place-items-center rounded-lg text-muted-foreground/70 transition hover:bg-rose-500/10 hover:text-rose-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/40"
        >
          <Trash2 className="size-3.5" />
        </button>
      </td>
    </tr>
  );
});

export function OpeningLinesGrid({
  lines,
  focusLineKey,
  focusLineRequest = 0,
  isRtl,
  stockItems,
  warehouses,
  customers,
  suppliers,
  cashboxes,
  bankAccounts,
  onUpdate,
  onRemove,
  onMove,
  onRequestAdd,
  onExitForward,
  baseCurrency,
  rateFor,
  onAddCurrency,
}: OpeningLinesGridProps) {
  const cellRefs = useRef<Map<string, CellHandle>>(new Map());
  const handledFocusRequestRef = useRef(0);
  const [activeRow, setActiveRow] = useState<number | null>(null);
  const linesRef = useRef(lines);
  linesRef.current = lines;
  const callbacksRef = useRef({ onMove, onRemove, onRequestAdd, onExitForward });
  callbacksRef.current = { onMove, onRemove, onRequestAdd, onExitForward };

  const productById = useRef<Map<string, StockableItem>>(new Map());
  productById.current = new Map(stockItems.map((p) => [p.id, p]));
  const customerById = new Map(customers.map((c) => [c.id, c]));
  const supplierById = new Map(suppliers.map((s) => [s.id, s]));
  const cashboxById = new Map(cashboxes.map((c) => [c.id, c]));
  const bankById = new Map(bankAccounts.map((b) => [b.id, b]));

  const registerCell = useCallback((row: number, field: CellField, el: HTMLInputElement | null) => {
    const key = `${row}:${field}`;
    if (el) cellRefs.current.set(key, { row, field, el });
    else cellRefs.current.delete(key);
  }, []);

  const focusCell = useCallback((row: number, field: CellField) => {
    const fallbackField = field === "qty" && !cellRefs.current.has(`${row}:qty`) ? "amount" : field;
    const handle = cellRefs.current.get(`${row}:${fallbackField}`);
    if (!handle?.el) return;
    handle.el.focus();
    try {
      handle.el.select();
    } catch {
      /* ignore */
    }
    setActiveRow(row);
  }, []);

  useEffect(() => {
    if (!focusLineKey || focusLineRequest <= handledFocusRequestRef.current) return;
    handledFocusRequestRef.current = focusLineRequest;
    const row = lines.findIndex((line) => line.lineKey === focusLineKey);
    if (row < 0) return;
    const targetField: CellField = lines[row]?.section === "STOCK" ? "qty" : "amount";
    requestAnimationFrame(() => focusCell(row, targetField));
  }, [focusLineKey, focusLineRequest, lines, focusCell]);

  const handleCellKeyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>, row: number, field: CellField) => {
      const len = linesRef.current.length;
      const isStockRow = linesRef.current[row]?.section === "STOCK";

      // الكمية ← التكلفة/المبلغ، ورجوعًا بـ Shift+Enter أو الأسهم الأفقية.
      if (handleLineCellNavigation(event)) {
        setActiveRow(row);
        return;
      }

      if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
        event.preventDefault();
        const dir = event.key === "ArrowUp" ? -1 : 1;
        const target = row + dir;
        if (target >= 0 && target < len) {
          callbacksRef.current.onMove(row, dir);
          window.setTimeout(() => focusCell(target, field), 40);
        }
        return;
      }

      if (event.key === "ArrowDown") {
        event.preventDefault();
        if (row < len - 1) focusCell(row + 1, field);
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        if (row > 0) focusCell(row - 1, field);
        return;
      }

      if (event.key === "Enter") {
        event.preventDefault();
        event.stopPropagation();
        if (!event.shiftKey) {
          if (field === "qty" && isStockRow) {
            focusCell(row, "amount");
            return;
          }
          if (row < len - 1) {
            focusCell(row + 1, "qty");
          } else {
            callbacksRef.current.onExitForward?.();
          }
        } else {
          if (field === "amount" && isStockRow) {
            focusCell(row, "qty");
            return;
          }
          if (row > 0) {
            const prevIsStock = linesRef.current[row - 1]?.section === "STOCK";
            focusCell(row - 1, prevIsStock ? "amount" : "amount");
          }
        }
        return;
      }

      if (event.altKey && event.key === "Delete") {
        event.preventDefault();
        callbacksRef.current.onRemove(row);
        const next = Math.min(row, len - 2);
        if (next >= 0) window.setTimeout(() => focusCell(next, "qty"), 40);
        else callbacksRef.current.onRequestAdd?.();
      }
    },
    [focusCell],
  );

  if (lines.length === 0) {
    return (
      <DocumentLinesEmptyState
        isRtl={isRtl}
        onRequestAdd={onRequestAdd}
        title={isRtl ? "أضف أول بند افتتاحي" : "Add the first opening line"}
        hint={
          isRtl
            ? "صنف مخزون، عميل، مورد، صندوق أو بنك"
            : "A stock item, customer, supplier, cashbox or bank"
        }
        actionLabel={isRtl ? "أضف بنداً" : "Add line"}
      />
    );
  }

  let debitTotal = 0;
  let creditTotal = 0;
  let totalStockQty = 0;
  let hasStock = false;
  for (const l of lines) {
    const amt = Number(l.amount) || 0;
    if (l.side === "CREDIT") creditTotal += amt;
    else debitTotal += amt;
    if (l.section === "STOCK") {
      hasStock = true;
      totalStockQty += Number(l.quantity) || 0;
    }
  }

  return (
    <div
      data-form-nav-skip
      {...{ [LINE_GRID_ATTRIBUTE]: "" }}
      className="relative overflow-hidden rounded-2xl border border-border/80 bg-surface shadow-xs"
    >
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] border-collapse text-right text-xs">
          <thead className="sticky top-0 z-10 bg-muted">
            <tr className="border-b border-border/70 text-[11px] font-semibold text-muted-foreground">
              <th className="w-10 px-2 py-2.5 text-center">م</th>
              <th className="px-3 py-2.5">
                {isRtl ? "البند والحساب / الجهة" : "Item / Account / Party"}
              </th>
              <th className="w-32 px-2 py-2.5 text-center">
                {isRtl ? "المستودع / الطرف" : "Warehouse / Side"}
              </th>
              <th className="w-36 px-2 py-2.5 text-center">
                {isRtl ? "الكمية / العملة" : "Qty / Currency"}
              </th>
              <th className="w-32 px-2 py-2.5 text-center">
                {isRtl ? "التكلفة / المبلغ بعملته" : "Cost / Amount"}
              </th>
              <th className="w-32 px-3 py-2.5 text-end">{isRtl ? "الإجمالي" : "Total"}</th>
              <th className="w-10 px-2 py-2.5 text-center" aria-label="Actions" />
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {lines.map((line, index) => {
              const product = line.product_id
                ? productById.current.get(line.product_id)
                : undefined;
              const customer = line.customer_id ? customerById.get(line.customer_id) : undefined;
              const supplier = line.supplier_id ? supplierById.get(line.supplier_id) : undefined;
              const cashbox = line.cashbox_id ? cashboxById.get(line.cashbox_id) : undefined;
              const bank = line.bank_account_id ? bankById.get(line.bank_account_id) : undefined;

              const entityTitle = product
                ? (isRtl ? product.name_ar || product.name : product.name) || line.description
                : customer
                  ? customer.name
                  : supplier
                    ? supplier.name
                    : cashbox
                      ? cashbox.name_ar
                      : bank
                        ? `${bank.bank_name} — ${bank.name_ar}`
                        : line.description;

              return (
                <OpeningLineRow
                  key={line.lineKey}
                  line={line}
                  index={index}
                  active={activeRow === index}
                  isRtl={isRtl}
                  product={product}
                  entityTitle={entityTitle}
                  warehouses={warehouses}
                  registerCell={registerCell}
                  onFocusRow={setActiveRow}
                  onUpdate={onUpdate}
                  onRemove={onRemove}
                  onCellKeyDown={handleCellKeyDown}
                  baseCurrency={baseCurrency}
                  fixedCurrency={null}
                  rateFor={rateFor}
                  onAddCurrency={onAddCurrency}
                />
              );
            })}
          </tbody>
          <tfoot className="sticky bottom-0 z-10 bg-muted">
            <tr className="border-t border-border/70 text-xs">
              <td />
              <td className="px-3 py-2 font-semibold text-muted-foreground">
                {isRtl
                  ? `إجمالي ${toSystemDigits(lines.length)} بند`
                  : `${toSystemDigits(lines.length)} line(s)`}
              </td>
              <td />
              <td className="px-2 py-2 text-center font-mono font-bold text-foreground">
                {hasStock ? toSystemDigits(String(Math.round(totalStockQty * 1000) / 1000)) : "—"}
              </td>
              <td className="px-2 py-2 text-center font-mono text-[11px] font-bold text-sky-700 dark:text-sky-400">
                {creditTotal > 0
                  ? `${isRtl ? "دائن:" : "Cr:"} ${toSystemDigits(money(creditTotal))}`
                  : ""}
              </td>
              <td className="px-3 py-2 text-end font-mono font-bold text-emerald-700 dark:text-emerald-400">
                {debitTotal > 0
                  ? `${isRtl ? "مدين:" : "Dr:"} ${toSystemDigits(money(debitTotal))}`
                  : toSystemDigits(money(creditTotal))}
              </td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
