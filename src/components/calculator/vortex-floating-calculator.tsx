/**
 * VortexFloatingCalculator — آلة حاسبة مكتبية عائمة لكل شاشات النظام.
 *
 * مستوحاة من الآلات الحاسبة المدمجة في أنظمة ERP (شريط عمليات، ذاكرة،
 * نسب مئوية بأسلوب الآلات المكتبية، وإدراج الناتج في الحقل الحالي):
 *   • ثلاثة مقاسات: صغير (افتراضي) ← قياسي (ذاكرة وأقواس) ← موسّع (شريط العمليات).
 *   • على الشاشات الكبيرة: نافذة عائمة تُسحب من شريطها العلوي لأي مكان وتتذكر موضعها.
 *   • على الجوال: لوحة سفلية مثبتة بعرض الشاشة لا تحجب العمل.
 *   • تعمل فوق النوافذ المنبثقة (فاتورة، سند...) دون أن تغلقها.
 *   • لوحة المفاتيح: الأرقام، + - * / % ( ) Enter و= و Backspace و Delete و Esc.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Calculator as CalculatorIcon,
  Check,
  Copy,
  Delete,
  GripHorizontal,
  History,
  Maximize2,
  Minimize2,
  CornerDownLeft,
  Trash2,
  X,
} from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import {
  CalcError,
  evaluateExpression,
  formatExpression,
  formatResult,
  normalizeExpression,
  previewExpression,
  rawResult,
  Decimal,
} from "@/lib/calculator/engine";
import {
  CALCULATOR_TOGGLE_EVENT,
  calculatorActions,
  getRememberedField,
  insertIntoField,
  isInsertableField,
  rememberField,
  useCalculatorState,
  type CalculatorSize,
} from "@/lib/calculator/calculator-store";

const SIZE_WIDTH: Record<CalculatorSize, number> = {
  compact: 264,
  standard: 312,
  expanded: 560,
};

const EDGE = 12;
const HEADER_OFFSET = 72;
const OPERATORS = ["+", "-", "×", "÷"];

type KeyTone = "digit" | "op" | "fn" | "danger" | "equals" | "memory";

interface KeyDef {
  id: string;
  label: React.ReactNode;
  aria: string;
  tone: KeyTone;
  action: () => void;
  wide?: boolean;
}

function useIsDesktop() {
  const [desktop, setDesktop] = useState(() =>
    typeof window === "undefined" ? true : window.matchMedia("(min-width: 768px)").matches,
  );
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 768px)");
    const onChange = () => setDesktop(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return desktop;
}

/** يُبقي النافذة داخل حدود الشاشة. */
function clampPosition(x: number, y: number, w: number, h: number) {
  const maxX = Math.max(EDGE, window.innerWidth - w - EDGE);
  const maxY = Math.max(EDGE, window.innerHeight - h - EDGE);
  return {
    x: Math.min(Math.max(EDGE, x), maxX),
    y: Math.min(Math.max(EDGE, y), maxY),
  };
}

function lastNumberMatch(expr: string) {
  return /(\d+\.?\d*|\.\d+)%?$/.exec(expr);
}

export function VortexFloatingCalculator() {
  const { dir, lang } = useI18n();
  const isAr = lang === "ar";
  const { open, size, position, memory, tape } = useCalculatorState();
  const isDesktop = useIsDesktop();

  const [mounted, setMounted] = useState(false);
  const [expr, setExpr] = useState("");
  const [justEvaluated, setJustEvaluated] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [inserted, setInserted] = useState(false);
  const [hasField, setHasField] = useState(false);
  const [dragging, setDragging] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ dx: number; dy: number; pointerId: number } | null>(null);
  const livePos = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => setMounted(true), []);

  /* ---- فتح/إغلاق من أي مكان + اختصار Alt+C ---- */
  useEffect(() => {
    const onToggle = () => calculatorActions.toggle();
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === "KeyC") {
        e.preventDefault();
        calculatorActions.toggle();
      }
    };
    window.addEventListener(CALCULATOR_TOGGLE_EVENT, onToggle);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener(CALCULATOR_TOGGLE_EVENT, onToggle);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  /* ---- تذكّر آخر حقل ركّز عليه المستخدم خارج الآلة ---- */
  useEffect(() => {
    const onFocusIn = (e: FocusEvent) => {
      const target = e.target as Element | null;
      if (!target || rootRef.current?.contains(target)) return;
      if (isInsertableField(target)) {
        rememberField(target);
        setHasField(true);
      }
    };
    document.addEventListener("focusin", onFocusIn, true);
    return () => document.removeEventListener("focusin", onFocusIn, true);
  }, []);

  useEffect(() => {
    if (open) {
      setHasField(Boolean(getRememberedField()));
      requestAnimationFrame(() => rootRef.current?.focus({ preventScroll: true }));
    }
  }, [open]);

  /* ---- الموضع على الشاشات الكبيرة ---- */
  const width = SIZE_WIDTH[size];

  const resolvePosition = useCallback(() => {
    const el = rootRef.current;
    const h = el?.offsetHeight ?? 420;
    if (position) return clampPosition(position.x, position.y, width, h);
    // الافتراضي: تحت زر الآلة في الهيدر (يسار الشاشة في العربية، يمينها في الإنجليزية).
    const x = dir === "rtl" ? EDGE + 120 : window.innerWidth - width - EDGE - 120;
    return clampPosition(x, HEADER_OFFSET, width, h);
  }, [position, width, dir]);

  const applyPosition = useCallback((p: { x: number; y: number }) => {
    livePos.current = p;
    const el = rootRef.current;
    if (el) el.style.transform = `translate3d(${p.x}px, ${p.y}px, 0)`;
  }, []);

  useLayoutEffect(() => {
    if (!open || !isDesktop) return;
    applyPosition(resolvePosition());
  }, [mounted, open, isDesktop, size, tape.length, resolvePosition, applyPosition]);

  useEffect(() => {
    if (!open || !isDesktop) return;
    const onResize = () => applyPosition(resolvePosition());
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [open, isDesktop, resolvePosition, applyPosition]);

  const onDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDesktop || e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button")) return;
    const p = livePos.current ?? resolvePosition();
    dragRef.current = { dx: e.clientX - p.x, dy: e.clientY - p.y, pointerId: e.pointerId };
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
  };

  const onDragMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const h = rootRef.current?.offsetHeight ?? 420;
    applyPosition(clampPosition(e.clientX - d.dx, e.clientY - d.dy, width, h));
  };

  const onDragEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    dragRef.current = null;
    setDragging(false);
    if (livePos.current) calculatorActions.setPosition(livePos.current);
  };

  /* ---- منطق الإدخال ---- */
  const preview = useMemo(
    () => (expr && !justEvaluated ? previewExpression(expr) : null),
    [expr, justEvaluated],
  );

  const currentValue = useCallback((): Decimal | null => {
    if (!expr) return null;
    return previewExpression(expr);
  }, [expr]);

  const reset = () => {
    setExpr("");
    setJustEvaluated(false);
    setError(null);
  };

  const input = useCallback(
    (raw: string) => {
      const token = normalizeExpression(raw);
      if (!token) return;
      setError(null);
      setExpr((prev) => {
        const startFresh = justEvaluated && /^[\d.(]/.test(token);
        let base = startFresh ? "" : prev;
        const last = base.slice(-1);

        if (OPERATORS.includes(token)) {
          if (!base) return token === "-" ? "-" : "";
          if (OPERATORS.includes(last)) {
            // السماح بـ «×-» و«÷-» لكتابة سالب؛ غير ذلك استبدال العامل.
            if (token === "-" && (last === "×" || last === "÷")) return base + token;
            base = base.replace(/[+\-×÷]+$/, "");
            return base ? base + token : "";
          }
          if (last === "(") return token === "-" ? base + token : base;
          return base + token;
        }
        if (token === ".") {
          const m = lastNumberMatch(base);
          if (m && m[0].includes(".")) return base;
          if (!m || last === "%" || last === ")")
            return base + (last === ")" || last === "%" ? "×0." : "0.");
          return base + ".";
        }
        if (token === "%") {
          if (!base || !/[\d)]$/.test(base)) return base;
          return base + "%";
        }
        if (token === "(") return base + (/[\d)%]$/.test(base) ? "×(" : "(");
        if (token === ")") {
          const open = (base.match(/\(/g) ?? []).length;
          const close = (base.match(/\)/g) ?? []).length;
          if (open <= close || !/[\d)%]$/.test(base)) return base;
          return base + ")";
        }
        if (/^\d+$/.test(token)) {
          if (last === ")" || last === "%") return base + "×" + token;
          // منع الأصفار البادئة: 007 → 7
          const m = lastNumberMatch(base);
          if (m && m[0] === "0") return base.slice(0, -1) + token;
          return (base + token).slice(0, 120);
        }
        return base;
      });
      setJustEvaluated(false);
    },
    [justEvaluated],
  );

  const smartParen = () => {
    const open = (expr.match(/\(/g) ?? []).length;
    const close = (expr.match(/\)/g) ?? []).length;
    if (open > close && /[\d)%]$/.test(expr)) input(")");
    else input("(");
  };

  const backspace = () => {
    setError(null);
    if (justEvaluated) return reset();
    setExpr((p) => p.slice(0, -1));
  };

  const toggleSign = () => {
    setError(null);
    setJustEvaluated(false);
    setExpr((prev) => {
      const m = lastNumberMatch(prev);
      if (!m) return prev === "-" ? "" : prev ? prev : "-";
      const idx = m.index;
      const before = prev.slice(0, idx);
      const prevChar = before.slice(-1);
      const beforePrev = before.slice(-2, -1);
      if (
        prevChar === "-" &&
        (before.length === 1 || OPERATORS.includes(beforePrev) || beforePrev === "(")
      ) {
        return before.slice(0, -1) + m[0];
      }
      return before + "-" + m[0];
    });
  };

  const errorText = (err: unknown) => {
    if (err instanceof CalcError) {
      if (err.code === "divide_by_zero")
        return isAr ? "لا يمكن القسمة على صفر" : "Cannot divide by zero";
      if (err.code === "overflow") return isAr ? "الناتج أكبر من المسموح" : "Result too large";
    }
    return isAr ? "صيغة غير مكتملة" : "Incomplete expression";
  };

  const evaluate = () => {
    if (!expr || justEvaluated) return;
    try {
      const result = evaluateExpression(expr);
      const raw = rawResult(result);
      if (raw !== normalizeExpression(expr)) calculatorActions.pushTape(expr, raw);
      setExpr(raw);
      setJustEvaluated(true);
      setError(null);
    } catch (err) {
      setError(errorText(err));
    }
  };

  /* ---- الذاكرة ---- */
  const memoryAdd = (sign: 1 | -1) => {
    const v = currentValue();
    if (!v) return;
    const base = memory ? new Decimal(memory) : new Decimal(0);
    calculatorActions.setMemory(rawResult(sign === 1 ? base.plus(v) : base.minus(v)));
    setJustEvaluated(true);
  };

  const memoryRecall = () => {
    if (!memory) return;
    setError(null);
    setExpr((prev) => {
      if (justEvaluated || !prev) return memory;
      const last = prev.slice(-1);
      if (/[\d.%)]/.test(last)) return prev + "×" + memory;
      return prev + (memory.startsWith("-") && last === "-" ? `(${memory})` : memory);
    });
    setJustEvaluated(false);
  };

  /* ---- نسخ وإدراج ---- */
  const resultString = (): string | null => {
    const v = justEvaluated ? previewExpression(expr) : (preview ?? currentValue());
    return v ? rawResult(v) : null;
  };

  const copyResult = async () => {
    const value = resultString();
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      setError(isAr ? "تعذر النسخ إلى الحافظة" : "Copy failed");
    }
  };

  const insertResult = () => {
    const value = resultString();
    const field = getRememberedField();
    if (!value || !field) {
      setHasField(false);
      return;
    }
    insertIntoField(field, value);
    setInserted(true);
    setTimeout(() => setInserted(false), 1400);
  };

  /* ---- لوحة المفاتيح (مرحلة الالتقاط على window حتى لا تلتقطها النوافذ المنبثقة) ---- */
  const handlersRef = useRef({ input, evaluate, backspace, reset, smartParen });
  handlersRef.current = { input, evaluate, backspace, reset, smartParen };

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const root = rootRef.current;
      if (!root || !root.contains(e.target as Node)) return;
      if (e.altKey && e.code === "KeyC") return; // يتركه لمستمع التبديل
      if (e.ctrlKey || e.metaKey) {
        if (e.key.toLowerCase() === "c" && !window.getSelection()?.toString()) {
          e.preventDefault();
          e.stopImmediatePropagation();
          void copyResultRef.current();
        }
        return;
      }
      const h = handlersRef.current;
      const k = e.key;
      let handled = true;
      if (/^[0-9٠-٩]$/.test(k) || k === "." || k === "," || k === "٫") h.input(k === "," ? "." : k);
      else if (["+", "-", "*", "/", "x", "X", "%", "٪", "×", "÷"].includes(k)) h.input(k);
      else if (k === "(" || k === ")") h.input(k);
      else if (k === "Enter" || k === "=") h.evaluate();
      else if (k === "Backspace") h.backspace();
      else if (k === "Delete") h.reset();
      else if (k === "Escape") {
        if (exprRef.current) h.reset();
        else calculatorActions.close();
      } else if (k === "Tab") handled = false;
      else handled = false;
      if (handled) e.preventDefault();
      // نمنع وصول أي ضغطة من داخل الآلة إلى النوافذ أو اختصارات الصفحة.
      e.stopImmediatePropagation();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open]);

  const exprRef = useRef(expr);
  exprRef.current = expr;
  const copyResultRef = useRef(copyResult);
  copyResultRef.current = copyResult;

  if (!mounted || !open) return null;

  /* ---- تعريف الأزرار ---- */
  const k = (
    id: string,
    label: React.ReactNode,
    tone: KeyTone,
    action: () => void,
    aria?: string,
    wide?: boolean,
  ): KeyDef => ({
    id,
    label,
    tone,
    action,
    aria: aria ?? (typeof label === "string" ? label : id),
    wide,
  });

  const digit = (d: string) => k(d, d, "digit", () => input(d));

  const mainKeys: KeyDef[] = [
    k("ac", "AC", "danger", reset, isAr ? "مسح الكل" : "All clear"),
    k(
      "back",
      <Delete className="size-4 rtl:-scale-x-100" />,
      "fn",
      backspace,
      isAr ? "حذف آخر خانة" : "Backspace",
    ),
    k("pct", "%", "fn", () => input("%"), isAr ? "نسبة مئوية" : "Percent"),
    k("div", "÷", "op", () => input("÷"), isAr ? "قسمة" : "Divide"),
    digit("7"),
    digit("8"),
    digit("9"),
    k("mul", "×", "op", () => input("×"), isAr ? "ضرب" : "Multiply"),
    digit("4"),
    digit("5"),
    digit("6"),
    k("sub", "−", "op", () => input("-"), isAr ? "طرح" : "Subtract"),
    digit("1"),
    digit("2"),
    digit("3"),
    k("add", "+", "op", () => input("+"), isAr ? "جمع" : "Add"),
    k("sign", "±", "fn", toggleSign, isAr ? "تغيير الإشارة" : "Toggle sign"),
    digit("0"),
    k("dot", ".", "digit", () => input("."), isAr ? "فاصلة عشرية" : "Decimal point"),
    k("eq", "=", "equals", evaluate, isAr ? "يساوي" : "Equals"),
  ];

  const memoryKeys: KeyDef[] = [
    k(
      "mc",
      "MC",
      "memory",
      () => calculatorActions.setMemory(null),
      isAr ? "مسح الذاكرة" : "Memory clear",
    ),
    k("mr", "MR", "memory", memoryRecall, isAr ? "استدعاء الذاكرة" : "Memory recall"),
    k("mplus", "M+", "memory", () => memoryAdd(1), isAr ? "إضافة للذاكرة" : "Memory add"),
    k("mminus", "M−", "memory", () => memoryAdd(-1), isAr ? "طرح من الذاكرة" : "Memory subtract"),
    k("paren", "( )", "fn", smartParen, isAr ? "أقواس" : "Parentheses"),
  ];

  const showMemoryRow = size !== "compact";
  const showTape = size === "expanded";
  const keyHeight = !isDesktop ? "h-12" : size === "compact" ? "h-10" : "h-11";

  const toneClass: Record<KeyTone, string> = {
    digit: "bg-surface-2/80 text-foreground hover:bg-surface-3 border-border/50 font-semibold",
    fn: "bg-surface/80 text-muted-foreground hover:text-foreground hover:bg-surface-2 border-border/50 font-semibold",
    op: "bg-primary/12 text-primary hover:bg-primary/20 border-primary/25 font-bold text-lg",
    danger:
      "bg-rose-500/10 text-rose-500 hover:bg-rose-500/18 border-rose-500/25 font-bold dark:text-rose-400",
    equals:
      "bg-gradient-to-br from-primary to-chart-4/90 text-primary-foreground border-primary/40 font-black text-lg shadow-lg shadow-primary/25 hover:brightness-110",
    memory:
      "bg-transparent text-muted-foreground hover:text-primary hover:bg-primary/10 border-transparent text-[11px] font-bold tracking-wide",
  };

  const renderKey = (key: KeyDef) => (
    <button
      key={key.id}
      type="button"
      onClick={key.action}
      // لا تأخذ الأزرار التركيز بالفأرة: يبقى التركيز على الآلة فيعمل Enter كـ «=» دائمًا.
      onMouseDown={(e) => e.preventDefault()}
      aria-label={key.aria}
      className={cn(
        "grid select-none place-items-center rounded-2xl border tabular-nums transition-all duration-150 active:scale-[0.94]",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
        key.tone === "memory" || key.id === "paren" ? "h-8" : keyHeight,
        toneClass[key.tone],
        key.id === "mr" && memory && "text-primary",
      )}
    >
      {key.label}
    </button>
  );

  /* ---- العرض ---- */
  const displayExpr = expr ? formatExpression(expr) : "0";
  const mainValue = justEvaluated ? displayExpr : preview ? formatResult(preview) : null;
  const sizeLabel: Record<CalculatorSize, string> = isAr
    ? { compact: "صغير", standard: "قياسي", expanded: "موسّع" }
    : { compact: "Compact", standard: "Standard", expanded: "Expanded" };
  const nextSizeLabel =
    sizeLabel[size === "compact" ? "standard" : size === "standard" ? "expanded" : "compact"];

  const iconBtn =
    "grid size-8 place-items-center rounded-full text-muted-foreground transition-all hover:bg-surface-3/70 hover:text-foreground active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 disabled:opacity-40 disabled:pointer-events-none";

  const tapePanel = (
    <div className="flex min-h-0 flex-1 flex-col rounded-2xl border border-border/50 bg-surface/50">
      <div className="flex items-center justify-between gap-2 border-b border-border/40 px-3 py-2">
        <span className="flex items-center gap-1.5 text-[11px] font-bold text-muted-foreground">
          <History className="size-3.5" />
          {isAr ? "شريط العمليات" : "Tape"}
        </span>
        <button
          type="button"
          onClick={calculatorActions.clearTape}
          disabled={tape.length === 0}
          className={cn(iconBtn, "size-7")}
          aria-label={isAr ? "مسح الشريط" : "Clear tape"}
          title={isAr ? "مسح الشريط" : "Clear tape"}
        >
          <Trash2 className="size-3.5" />
        </button>
      </div>
      <div className="custom-scrollbar min-h-0 flex-1 overflow-y-auto p-1.5" dir="ltr">
        {tape.length === 0 ? (
          <div
            className="grid h-full min-h-32 place-items-center px-4 text-center text-[11px] leading-relaxed text-muted-foreground"
            dir={dir}
          >
            {isAr
              ? "ستظهر هنا العمليات التي تحسبها، واضغط أي سطر لإعادة استخدام ناتجه."
              : "Your calculations appear here. Tap a line to reuse its result."}
          </div>
        ) : (
          tape.map((entry) => (
            <button
              key={entry.id}
              type="button"
              onClick={() => {
                setExpr(entry.result);
                setJustEvaluated(true);
                setError(null);
              }}
              className="group flex w-full flex-col items-end gap-0.5 rounded-xl px-2.5 py-2 text-end transition-colors hover:bg-primary/8"
              title={isAr ? "استخدام هذا الناتج" : "Use this result"}
            >
              <span className="w-full truncate text-[11px] text-muted-foreground tabular-nums">
                {formatExpression(entry.expression)} =
              </span>
              <span className="w-full truncate text-sm font-bold text-foreground tabular-nums group-hover:text-primary">
                {formatResult(new Decimal(entry.result))}
              </span>
            </button>
          ))
        )}
      </div>
    </div>
  );

  const node = (
    <div
      ref={rootRef}
      data-vortex-calculator=""
      role="dialog"
      aria-modal="false"
      aria-label={isAr ? "الآلة الحاسبة" : "Calculator"}
      tabIndex={-1}
      dir={dir}
      // يمنع النقرات والتركيز داخل الآلة من إغلاق النوافذ المنبثقة المفتوحة خلفها.
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => {
        e.stopPropagation();
        rootRef.current?.focus({ preventScroll: true });
      }}
      onClick={(e) => e.stopPropagation()}
      onFocus={(e) => e.stopPropagation()}
      style={isDesktop ? { width, pointerEvents: "auto" } : { pointerEvents: "auto" }}
      className={cn(
        "fixed z-[80] flex flex-col overflow-hidden outline-none",
        "border border-border/70 bg-popover/95 text-popover-foreground backdrop-blur-xl",
        "shadow-[0_24px_70px_-20px_rgba(0,0,0,0.55)] ring-1 ring-primary/10",
        "animate-in fade-in-0 zoom-in-95 duration-200",
        isDesktop
          ? "left-0 top-0 rounded-[1.75rem] will-change-transform"
          : "inset-x-0 bottom-0 rounded-t-[1.75rem] pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] slide-in-from-bottom-8",
        dragging &&
          "cursor-grabbing select-none shadow-[0_32px_90px_-20px_rgba(0,0,0,0.65)] ring-primary/30",
      )}
    >
      {/* شريط العنوان — مقبض السحب */}
      <div
        onPointerDown={onDragStart}
        onPointerMove={onDragMove}
        onPointerUp={onDragEnd}
        onPointerCancel={onDragEnd}
        onDoubleClick={(e) => {
          if ((e.target as HTMLElement).closest("button")) return;
          calculatorActions.setPosition(null);
        }}
        className={cn(
          "flex items-center gap-2 px-3 pt-2.5 pb-1.5",
          isDesktop ? "cursor-grab touch-none" : "",
          dragging && "cursor-grabbing",
        )}
        title={
          isDesktop
            ? isAr
              ? "اسحب لتحريك الآلة • نقرتان للعودة للموضع الافتراضي"
              : "Drag to move • double-click to reset"
            : undefined
        }
      >
        {!isDesktop && (
          <span className="absolute inset-x-0 top-1.5 mx-auto h-1 w-10 rounded-full bg-border" />
        )}
        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-gradient-to-br from-primary/25 to-chart-4/20 text-primary ring-1 ring-primary/25">
          <CalculatorIcon className="size-3.5" />
        </span>
        <span className="min-w-0 flex-1 truncate text-xs font-bold">
          {isAr ? "الآلة الحاسبة" : "Calculator"}
        </span>
        {isDesktop && <GripHorizontal className="size-4 shrink-0 text-muted-foreground/50" />}
        <button
          type="button"
          onClick={calculatorActions.cycleSize}
          className={iconBtn}
          aria-label={`${isAr ? "تغيير المقاس إلى" : "Switch to"} ${nextSizeLabel}`}
          title={`${isAr ? "المقاس" : "Size"}: ${sizeLabel[size]} → ${nextSizeLabel}`}
        >
          {size === "expanded" ? (
            <Minimize2 className="size-3.5" />
          ) : (
            <Maximize2 className="size-3.5" />
          )}
        </button>
        <button
          type="button"
          onClick={calculatorActions.close}
          className={cn(iconBtn, "hover:bg-rose-500/12 hover:text-rose-500")}
          aria-label={isAr ? "إغلاق الآلة الحاسبة" : "Close calculator"}
          title={isAr ? "إغلاق (Alt+C)" : "Close (Alt+C)"}
        >
          <X className="size-4" />
        </button>
      </div>

      {/* مؤشر المقاسات */}
      <div className="flex items-center gap-1 px-3 pb-2">
        {(["compact", "standard", "expanded"] as CalculatorSize[])
          .filter((s) => isDesktop || s !== "expanded")
          .map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => calculatorActions.setSize(s)}
              className={cn(
                "rounded-full px-2.5 py-0.5 text-[10px] font-bold transition-all",
                size === s
                  ? "bg-primary/15 text-primary ring-1 ring-primary/30"
                  : "text-muted-foreground hover:bg-surface-2 hover:text-foreground",
              )}
              aria-pressed={size === s}
            >
              {sizeLabel[s]}
            </button>
          ))}
      </div>

      <div
        className={cn(
          "flex min-h-0 gap-3 px-3 pb-3",
          showTape && isDesktop ? "flex-row" : "flex-col",
        )}
      >
        <div
          className={cn(
            "flex min-w-0 flex-col gap-2.5",
            showTape && isDesktop ? "w-[296px] shrink-0" : "w-full",
          )}
        >
          {/* الشاشة */}
          <div
            className={cn(
              "relative overflow-hidden rounded-2xl border border-primary/15 px-3.5 pt-2.5 pb-3",
              "bg-gradient-to-br from-primary/12 via-surface/70 to-chart-4/10",
              error && "border-rose-500/40",
            )}
          >
            <div className="pointer-events-none absolute -top-10 -end-10 size-28 rounded-full bg-primary/15 blur-2xl" />
            <div className="relative flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                {memory && (
                  <span
                    className="rounded-full bg-primary/15 px-1.5 py-px text-[9px] font-black text-primary"
                    title={`${isAr ? "الذاكرة" : "Memory"}: ${formatResult(new Decimal(memory))}`}
                  >
                    M
                  </span>
                )}
                {error && (
                  <span className="text-[10.5px] font-semibold text-rose-500 dark:text-rose-400">
                    {error}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={copyResult}
                  disabled={!expr}
                  className={cn(iconBtn, "size-7")}
                  aria-label={isAr ? "نسخ الناتج" : "Copy result"}
                  title={isAr ? "نسخ الناتج (Ctrl+C)" : "Copy result (Ctrl+C)"}
                >
                  {copied ? (
                    <Check className="size-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="size-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={insertResult}
                  disabled={!expr || !hasField}
                  className={cn(iconBtn, "size-7")}
                  aria-label={isAr ? "إدراج الناتج في الحقل" : "Insert into field"}
                  title={
                    hasField
                      ? isAr
                        ? "إدراج الناتج في آخر حقل كنت تكتب فيه"
                        : "Insert into the last field you used"
                      : isAr
                        ? "ركّز على حقل في الشاشة أولًا لإدراج الناتج فيه"
                        : "Focus a field on the page first"
                  }
                >
                  {inserted ? (
                    <Check className="size-3.5 text-emerald-500" />
                  ) : (
                    <CornerDownLeft className="size-3.5 rtl:-scale-x-100" />
                  )}
                </button>
              </div>
            </div>
            <div dir="ltr" className="relative mt-1 flex flex-col items-end gap-0.5 text-end">
              <div
                className={cn(
                  "w-full truncate tabular-nums text-muted-foreground transition-all",
                  justEvaluated ? "text-xs" : size === "compact" ? "text-[13px]" : "text-sm",
                )}
              >
                {justEvaluated
                  ? tape[0]
                    ? `${formatExpression(tape[0].expression)} =`
                    : "\u00a0"
                  : displayExpr}
              </div>
              <div
                className={cn(
                  "w-full truncate font-black tabular-nums tracking-tight text-foreground",
                  size === "compact" ? "text-[1.7rem] leading-9" : "text-[2rem] leading-10",
                  !mainValue && "text-muted-foreground/40",
                )}
              >
                {mainValue ?? (expr ? displayExpr : "0")}
              </div>
            </div>
          </div>

          {showMemoryRow && (
            <div dir="ltr" className="grid grid-cols-5 gap-1">
              {memoryKeys.map(renderKey)}
            </div>
          )}

          {/* ترتيب لوحة الأرقام ثابت عالميًا (7 أعلى اليسار) في العربية والإنجليزية */}
          <div dir="ltr" className="grid grid-cols-4 gap-1.5">
            {mainKeys.map(renderKey)}
          </div>

          {!showTape && tape[0] && size === "standard" && (
            <button
              type="button"
              onClick={() => calculatorActions.setSize("expanded")}
              className="hidden items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-[11px] text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground md:flex"
            >
              <span className="flex items-center gap-1.5">
                <History className="size-3.5" />
                {isAr ? "آخر عملية" : "Last"}
              </span>
              <span dir="ltr" className="truncate font-semibold tabular-nums">
                {formatResult(new Decimal(tape[0].result))}
              </span>
            </button>
          )}
        </div>

        {showTape && isDesktop && (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">{tapePanel}</div>
        )}
      </div>
    </div>
  );

  return createPortal(node, document.body);
}
