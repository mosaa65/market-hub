import * as React from "react";
import { moveFieldFocus } from "@/lib/keyboard/form-navigation";
import { ArrowDown, ArrowUp, CornerDownLeft, Search, SearchX, type LucideIcon } from "lucide-react";

import { cn } from "@/lib/utils";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { fuzzyMatch } from "@/lib/fuzzy-search";
import type { SellableProduct } from "@/lib/sales-invoice";
import { ItemRoleBadge } from "@/components/item-role-badge";
import { ItemRoleAvatar } from "@/components/products/item-role-avatar";
import { FinderLoadingRows } from "@/components/documents/finder-loading-rows";
import { hasTrackedStock } from "@/components/sales/invoice-pos-types";

/**
 * InvoiceProductFinder — إضافة بنود الفاتورة بالبحث، لا بشبكة منتجات.
 *
 * ════════════════════════════════════════════════════════════════════════════
 * لماذا ليس شبكة بطاقات (كما في نقطة البيع)
 * ════════════════════════════════════════════
 * شاشة إنشاء الفاتورة شاشة مستند رسمي: المستخدم يعرف الصنف الذي يريده (بالاسم أو
 * الكود/الباركود) ويثبّت العين على مستند قائم ينمو، لا على رفّ بضاعة يتصفّحه.
 * الشبكة تحتاج تحريكًا بالعين والفأرة بين عشرات البطاقات، وهذا بالضبط ما نريد
 * تجنّبه. هنا: حقل واحد دائم في المقدمة، وأسفله **أقرب خمس نتائج فقط**، تتحرك
 * بينها الأسهم ↑/↓ وتُضاف بـ Enter — بدون فأرة أبدًا.
 *
 * الطريقة من نمط الـ combobox في ARIA: للحقل قيمة (النص) وعنصر نشط منفصل
 * (`aria-activedescendant`)، فلا تفقد مؤشر النص حين تحرّك التحديد.
 *
 * الثقة والمحرر: `attachFormNavigation` في الشاشة يلتقط Enter والأسهم على
 * مستوى النطاق كله، فيجب أن يترك هذا المكوّن مفاتيحه لنفسه — ولذلك نوقف
 * التعامل العام عبر `data-form-nav-skip` في الطبقة الملتقطة.
 */

export interface InvoiceProductFinderProps {
  products: SellableProduct[];
  isRtl: boolean;
  allowNegativeSales?: boolean;
  disabled?: boolean;
  /** يُستدعى عند اختيار صنف (Enter أو نقرة) */
  onPick: (product: SellableProduct, uomId?: string) => void;
  /** Tab من البحث: ينتقل إلى أول بند في المستند بدل الخروج من الشاشة. */
  onTabForward?: () => void;
  /** Enter في بحث فارغ ينقل التركيز للحقل التالي (للأقسام الاختيارية كمواد التعبئة). */
  advanceOnEmptyEnter?: boolean;
  /** الحد الأقصى لعدد النتائج المعروضة */
  limit?: number;
  className?: string;
  /**
   * اختيارية لإعادة استخدام المكوّن نفسه في شاشات مستندات أخرى (الإنتاج مثلاً)
   * دون تغيير سلوكه في الفاتورة: مرجع حقل البحث، ومعرّف قائمة فريد عند وجود
   * أكثر من باحث في الشاشة، ونص الحقل، والسعر المعروض لكل صنف.
   */
  inputRef?: React.Ref<HTMLInputElement>;
  listId?: string;
  placeholder?: string;
  ariaLabel?: string;
  priceOf?: (product: SellableProduct) => number | null;
  /** نص صغير يُعرض بجانب السعر (مثلاً: «تكلفة»). */
  priceHint?: string;
  emptyTitle?: string;
  /** أول تحميل للكتالوج: تظهر صفوف هيكلية بدل «لا يوجد صنف». */
  loading?: boolean;
  /**
   * إظهار «المتوفر» بجوار الصنف (افتراضياً نعم). الأرصدة الافتتاحية تخفيه لأن
   * الكمية هناك رصيد بداية يُدخله المستخدم لا رصيد حالي.
   */
  showStock?: boolean;
  /** نص «المتوفر» البديل (مثلاً «رصيد النظام» في التسوية الجردية). */
  stockLabel?: string;
  /**
   * تخصيص اختياري لعرض الصف دون تغيير المحرك (البحث، الأسهم، Enter، التحميل
   * التدريجي). تستعمله شاشات الأمانات في المطحنة لتعرض أيقونة السنبلة ورصيد
   * العميل وسعة العبوة بدل السعر والمخزون. بدونها يبقى العرض كما في الفاتورة.
   */
  renderLeading?: (product: SellableProduct, active: boolean) => React.ReactNode;
  renderMeta?: (product: SellableProduct, active: boolean) => React.ReactNode;
  renderTrailing?: (product: SellableProduct, active: boolean) => React.ReactNode;
  /** إخفاء شارة دور الصنف بجانب الاسم (عند وجود شارة مخصّصة في renderMeta). */
  hideRoleBadge?: boolean;
  /** لون الهوية: «custody» ذهبي السنابل لأمانات العملاء، والافتراضي لون النظام. */
  tone?: "default" | "custody" | "delivery" | "packaging" | "cost" | "loss";
  /** أيقونة حقل البحث (افتراضياً العدسة). */
  searchIcon?: LucideIcon;
  /** تلميح الحالة الفارغة وزر إجراء اختياري (مثلاً: إضافة صنف جديد). */
  emptyHint?: string;
  emptyAction?: React.ReactNode;
}

const FINDER_TONES = {
  default: {
    open: "border-primary/60 ring-4 ring-primary/10",
    icon: "text-muted-foreground",
    active: "bg-primary/10",
    enter: "text-primary",
  },
  custody: {
    open: "border-amber-500/60 ring-4 ring-amber-500/12",
    icon: "text-amber-600 dark:text-amber-400",
    active: "bg-amber-500/[0.11] ring-1 ring-inset ring-amber-500/20",
    enter: "text-amber-600 dark:text-amber-400",
  },
  /** تسليم الأمانات: أخضر «خروج إلى العميل» مع بقاء هوية الحبوب في الصفوف. */
  delivery: {
    open: "border-emerald-500/60 ring-4 ring-emerald-500/12",
    icon: "text-emerald-600 dark:text-emerald-400",
    active: "bg-emerald-500/[0.1] ring-1 ring-inset ring-emerald-500/20",
    enter: "text-emerald-600 dark:text-emerald-400",
  },
  /** مواد التعبئة (أكياس/شوالات/خيوط) من مخزون المنشأة: بنفسجي. */
  packaging: {
    open: "border-violet-500/60 ring-4 ring-violet-500/12",
    icon: "text-violet-600 dark:text-violet-400",
    active: "bg-violet-500/[0.1] ring-1 ring-inset ring-violet-500/20",
    enter: "text-violet-600 dark:text-violet-400",
  },
  /** التكاليف المباشرة لتشغيلة الإنتاج (أجور، وقود مقاس، تعبئة غير مخزنية): أزرق سماوي. */
  cost: {
    open: "border-sky-500/60 ring-4 ring-sky-500/12",
    icon: "text-sky-600 dark:text-sky-400",
    active: "bg-sky-500/[0.1] ring-1 ring-inset ring-sky-500/20",
    enter: "text-sky-600 dark:text-sky-400",
  },
  /** الفاقد الإنتاجي: وردي تحذيري خفيف. */
  loss: {
    open: "border-rose-500/60 ring-4 ring-rose-500/12",
    icon: "text-rose-600 dark:text-rose-400",
    active: "bg-rose-500/[0.09] ring-1 ring-inset ring-rose-500/20",
    enter: "text-rose-600 dark:text-rose-400",
  },
} as const;

/** بحث بسيط في الاسم والكود والباركود — الأسرع للأرقام الكبيرة. */
function filterProducts(products: SellableProduct[], query: string, limit: number) {
  const q = query.trim().toLowerCase();
  if (!q) return products.slice(0, limit);
  return products
    .filter(
      (product) =>
        fuzzyMatch(
          [product.name, product.sku, ...(product.sale_uoms ?? []).map((uom) => uom.label)]
            .filter(Boolean)
            .join(" "),
          q,
        ) ||
        (product.barcode ?? "").toLowerCase().includes(q) ||
        (product.sale_uoms ?? []).some((uom) =>
          uom.barcodes.some((code) => code.toLowerCase().includes(q)),
        ),
    )
    .slice(0, limit);
}

export function InvoiceProductFinder({
  products,
  isRtl,
  allowNegativeSales = false,
  disabled,
  onPick,
  onTabForward,
  advanceOnEmptyEnter = false,
  limit = 50,
  className,
  inputRef: externalInputRef,
  listId = "invoice-product-results",
  placeholder,
  ariaLabel,
  priceOf,
  priceHint,
  emptyTitle,
  loading = false,
  showStock = true,
  stockLabel,
  renderLeading,
  renderMeta,
  renderTrailing,
  hideRoleBadge = false,
  tone = "default",
  searchIcon: SearchIcon = Search,
  emptyHint,
  emptyAction,
}: InvoiceProductFinderProps) {
  const toneClasses = FINDER_TONES[tone];
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const setInputRef = React.useCallback(
    (el: HTMLInputElement | null) => {
      inputRef.current = el;
      if (typeof externalInputRef === "function") externalInputRef(el);
      else if (externalInputRef)
        (externalInputRef as React.MutableRefObject<HTMLInputElement | null>).current = el;
    },
    [externalInputRef],
  );
  const listRef = React.useRef<HTMLUListElement | null>(null);
  const [query, setQuery] = React.useState("");
  const [activeIndex, setActiveIndex] = React.useState(0);
  /** هل تنقّل المستخدم بالأسهم في النتائج؟ عندها Enter يختار ولا يتخطى. */
  const arrowedRef = React.useRef(false);
  /** تُفتح النتائج عند الكتابة أو التركيز لتسهيل البحث والاختيار السريع. */
  const [open, setOpen] = React.useState(false);
  const [visibleLimit, setVisibleLimit] = React.useState(limit);
  const allMatches = React.useMemo(
    () => filterProducts(products, query, products.length || limit),
    [products, query, limit],
  );

  React.useEffect(() => {
    setVisibleLimit(limit);
  }, [query, limit, open]);

  const results = React.useMemo(
    () => allMatches.slice(0, visibleLimit),
    [allMatches, visibleLimit],
  );

  // إبقاء التحديد داخل النطاق بعد كل تغيير في النتائج
  React.useEffect(() => {
    setActiveIndex((current) =>
      current >= results.length ? Math.max(0, results.length - 1) : current,
    );
  }, [results.length]);

  // إبقاء العنصر المحدد ظاهرًا داخل القائمة عند التنقل بالأسهم
  React.useEffect(() => {
    if (!open) return;
    const node = listRef.current?.querySelector<HTMLElement>(
      `[data-option-index="${activeIndex}"]`,
    );
    node?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, open, results.length]);

  const optionId = (index: number) => `${listId}-option-${index}`;

  function pick(product: SellableProduct) {
    const exactCode = query.trim().toLowerCase();
    const scannedUom = product.sale_uoms?.find((uom) =>
      uom.barcodes.some((code) => code.toLowerCase() === exactCode),
    );
    onPick(product, scannedUom?.unit_id);
    setQuery("");
    setOpen(false);
    setActiveIndex(0);
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    // المفاتيح التي يملكها هذا المكوّن وحده. يُوقفها عن طبقة التنقل العامة.
    if (["Enter", "ArrowDown", "ArrowUp", "Escape"].includes(event.key)) {
      event.stopPropagation();
    }

    if (event.key === "ArrowDown" || event.key === "ArrowUp") arrowedRef.current = true;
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
      if (advanceOnEmptyEnter && query.trim() === "" && !arrowedRef.current) {
        setOpen(false);
        if (inputRef.current)
          moveFieldFocus(inputRef.current, event.shiftKey ? "previous" : "next");
        return;
      }
      const target = results[activeIndex] ?? results[0];
      if (target) pick(target);
      return;
    }

    // Tab: لا يخرج من النموذج — يكمل إلى البنود ثم إلى عمود القرار.
    if (event.key === "Tab" && !event.shiftKey) {
      event.preventDefault();
      setOpen(false);
      if (onTabForward) onTabForward();
      else inputRef.current?.blur();
    }
  }

  return (
    <div className={cn("relative", className)}>
      <div
        className={cn(
          "flex h-11 items-center gap-2.5 rounded-xl border bg-surface px-3.5 transition",
          open ? toneClasses.open : "border-border/80 hover:border-border",
        )}
      >
        <SearchIcon className={cn("size-4 shrink-0", toneClasses.icon)} />
        <input
          data-document-finder=""
          ref={setInputRef}
          value={query}
          disabled={disabled}
          dir={isRtl ? "rtl" : "ltr"}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            setActiveIndex(0);
          }}
          onFocus={() => {
            arrowedRef.current = false;
            setOpen(true);
          }}
          onBlur={() => {
            // تأخير بسيط حتى يصل حدث نقرة العنصر قبل إغلاق القائمة
            window.setTimeout(() => setOpen(false), 120);
          }}
          onKeyDown={onKeyDown}
          data-form-nav-skip
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && results[activeIndex] ? optionId(activeIndex) : undefined}
          aria-label={ariaLabel ?? (isRtl ? "ابحث عن صنف لإضافته" : "Search for an item to add")}
          placeholder={
            placeholder ??
            (isRtl ? "ابحث باسم الصنف أو الباركود… ( / )" : "Search item or barcode… ( / )")
          }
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
          className="absolute inset-x-0 top-[calc(100%+6px)] z-30 origin-top overflow-hidden rounded-xl border border-border/80 bg-popover/98 shadow-2xl backdrop-blur-xl animate-in fade-in-0 zoom-in-[0.98] slide-in-from-top-1 duration-150"
        >
          {loading && products.length === 0 ? (
            <FinderLoadingRows isRtl={isRtl} />
          ) : results.length === 0 ? (
            <div className="flex flex-col items-center gap-1.5 px-4 py-6 text-center animate-in fade-in-0 zoom-in-95 duration-200">
              <span className="grid size-10 place-items-center rounded-full bg-muted/70 text-muted-foreground ring-1 ring-border/60">
                <SearchX className="size-4.5" />
              </span>
              <p className="text-xs font-semibold text-foreground">
                {emptyTitle ?? (isRtl ? "لا يوجد صنف مطابق" : "No matching item")}
              </p>
              <p className="text-[11px] text-muted-foreground">
                {emptyHint ??
                  (isRtl ? "جرّب اسمًا آخر أو كود الصنف." : "Try another name or the item code.")}
              </p>
              {emptyAction}
            </div>
          ) : (
            <ul
              ref={listRef}
              id={listId}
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
              {results.map((product, index) => {
                const active = index === activeIndex;
                const tracksStock = showStock && hasTrackedStock(product);
                const outOfStock = tracksStock && product.on_hand <= 0 && !allowNegativeSales;
                return (
                  <li
                    key={product.id}
                    id={optionId(index)}
                    data-option-index={index}
                    role="option"
                    aria-selected={active}
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        e.stopPropagation();
                        pick(product);
                      }
                    }}
                    onMouseEnter={() => setActiveIndex(index)}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => pick(product)}
                    style={index < 8 ? { animationDelay: `${index * 18}ms` } : undefined}
                    className={cn(
                      "flex cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2 transition-colors animate-in fade-in-0 slide-in-from-top-1 fill-mode-both duration-200",
                      active ? toneClasses.active : "hover:bg-surface-2/70",
                    )}
                  >
                    {renderLeading ? (
                      renderLeading(product, active)
                    ) : (
                      <ItemRoleAvatar
                        itemClass={product.item_class}
                        itemNature={product.item_nature}
                        inventoryPolicy={product.inventory_policy}
                        active={active}
                        isRtl={isRtl}
                      />
                    )}

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-semibold text-foreground">
                          {product.name}
                        </span>
                        {product.sku && (
                          <span className="shrink-0 rounded border border-border/60 bg-surface-2/80 px-1 font-mono text-[10px] text-muted-foreground">
                            {product.sku}
                          </span>
                        )}
                        {!hideRoleBadge && (
                          <ItemRoleBadge
                            itemClass={product.item_class}
                            itemNature={product.item_nature}
                            inventoryPolicy={product.inventory_policy}
                            isRtl={isRtl}
                          />
                        )}
                      </div>
                      {renderMeta ? (
                        renderMeta(product, active)
                      ) : (
                        <div className="mt-0.5 flex items-center gap-3 text-[11px] text-muted-foreground">
                          <span>
                            {isRtl ? "الوحدة:" : "Unit:"}{" "}
                            <strong className="font-medium text-foreground/80">
                              {product.default_unit_label || product.base_unit_label || "—"}
                            </strong>
                          </span>
                          {tracksStock && (
                            <span>
                              {stockLabel ?? (isRtl ? "المتوفر:" : "Stock:")}{" "}
                              <span
                                className={cn(
                                  "font-mono font-medium",
                                  outOfStock ? "text-rose-500" : "text-foreground/80",
                                )}
                              >
                                {toSystemDigits(
                                  String(
                                    Math.round(
                                      (product.on_hand /
                                        Math.max(product.default_sales_factor || 1, 0.000000001)) *
                                        100,
                                    ) / 100,
                                  ),
                                )}
                              </span>
                            </span>
                          )}
                          {tracksStock && product.on_hand <= 0 && allowNegativeSales && (
                            <span className="rounded bg-amber-500/10 px-1.5 py-0.5 text-[9px] font-semibold text-amber-700 dark:text-amber-300">
                              {isRtl ? "السالب مسموح" : "Negative stock allowed"}
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    {renderTrailing ? (
                      renderTrailing(product, active)
                    ) : (
                      <div className="shrink-0 text-end">
                        <div className="font-mono text-xs font-bold text-foreground">
                          {toSystemDigits(
                            money(priceOf ? (priceOf(product) ?? 0) : product.sale_price),
                          )}
                        </div>
                        {priceHint && (
                          <div className="text-[9px] text-muted-foreground">{priceHint}</div>
                        )}
                      </div>
                    )}

                    {active && (
                      <CornerDownLeft
                        className={cn("size-3.5 shrink-0", toneClasses.enter)}
                        aria-hidden
                      />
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
  );
}
