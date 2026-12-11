/**
 * GlobalTitleTooltips — يوحّد كل تلميحات `title` الخام في النظام.
 *
 * مئات الأزرار والحقول والحاويات تستخدم `title="..."`، والمتصفح يرسمها بخطه
 * ولونه الافتراضي وبعد تأخير قرابة ثانية، بينما بعض الأزرار تستخدم `Hint`
 * المصمم. هذا المكوّن يُركَّب مرة واحدة في الجذر ويلتقط أي عنصر يحمل `title`
 * عند المرور أو التركيز، فيخفي التلميح الأصلي مؤقتاً ويعرض بدلاً منه فقاعة
 * بنفس سطح `TooltipContent` (لون النظام وخطه وزواياه)، ثم يعيد السمة كما كانت.
 *
 * - لا يحتاج أي تعديل في المكوّنات القائمة، ويشمل ما يُضاف لاحقاً تلقائياً.
 * - يُستثنى أي عنصر (أو حاوية) تحمل `data-native-title`.
 * - اللمس لا يُظهر فقاعة (تجنباً لفقاعات عالقة على الجوال).
 * - إن لم يكن للعنصر اسم مقروء، يُنقل النص إلى `aria-label` أثناء العرض فلا
 *   تفقد قارئات الشاشة شيئاً.
 */
import * as React from "react";
import { createPortal } from "react-dom";

import { cn } from "@/lib/utils";
import { TOOLTIP_SURFACE_CLASS } from "@/components/ui/tooltip";

const SHOW_DELAY = 120;
const SKIP_DELAY_WINDOW = 400;
const GAP = 8;
const EDGE = 8;

interface ActiveTip {
  el: HTMLElement;
  text: string;
  addedAriaLabel: boolean;
}

interface Placement {
  top: number;
  left: number;
  side: "top" | "bottom";
}

function findTitled(node: EventTarget | null): HTMLElement | null {
  if (!(node instanceof Element)) return null;
  const el = node.closest<HTMLElement>("[title]");
  if (!el || !(el instanceof HTMLElement)) return null;
  if (el.closest("[data-native-title]")) return null;
  if (!el.getAttribute("title")?.trim()) return null;
  return el;
}

export function GlobalTitleTooltips() {
  const [tip, setTip] = React.useState<{ text: string; el: HTMLElement } | null>(null);
  const [placement, setPlacement] = React.useState<Placement | null>(null);
  const bubbleRef = React.useRef<HTMLDivElement>(null);
  const activeRef = React.useRef<ActiveTip | null>(null);
  const timerRef = React.useRef<number | null>(null);
  const lastHiddenAt = React.useRef(0);
  const observerRef = React.useRef<MutationObserver | null>(null);

  React.useEffect(() => {
    if (typeof document === "undefined") return;

    const clearTimer = () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };

    let watchdog: number | null = null;
    const stopWatchdog = () => {
      if (watchdog !== null) {
        window.clearInterval(watchdog);
        watchdog = null;
      }
    };
    const startWatchdog = () => {
      if (watchdog !== null) return;
      // عنصر أُزيل من الصفحة (تنقل، إغلاق نافذة) لا يجب أن يترك فقاعة عالقة.
      watchdog = window.setInterval(() => {
        const active = activeRef.current;
        if (!active || !active.el.isConnected) release();
      }, 400);
    };

    const release = () => {
      clearTimer();
      stopWatchdog();
      observerRef.current?.disconnect();
      observerRef.current = null;
      const active = activeRef.current;
      activeRef.current = null;
      if (active) {
        if (active.el.isConnected && !active.el.hasAttribute("title")) {
          active.el.setAttribute("title", active.text);
        }
        if (active.addedAriaLabel) active.el.removeAttribute("aria-label");
        lastHiddenAt.current = Date.now();
      }
      setTip(null);
      setPlacement(null);
    };

    const capture = (el: HTMLElement) => {
      if (activeRef.current?.el === el) return;
      release();
      const text = el.getAttribute("title")?.trim() ?? "";
      if (!text) return;

      // اخفاء التلميح الأصلي فوراً حتى لا يظهر فوق الفقاعة المصممة.
      el.removeAttribute("title");
      const needsName =
        !el.hasAttribute("aria-label") &&
        !el.hasAttribute("aria-labelledby") &&
        !(el.textContent ?? "").trim();
      if (needsName) el.setAttribute("aria-label", text);
      activeRef.current = { el, text, addedAriaLabel: needsName };
      startWatchdog();

      // إن أعاد React كتابة `title` أثناء العرض نحدّث النص ونخفيه مجدداً.
      const observer = new MutationObserver(() => {
        const active = activeRef.current;
        if (!active || active.el !== el) return;
        const next = el.getAttribute("title");
        if (next === null) return;
        el.removeAttribute("title");
        if (next.trim()) {
          active.text = next.trim();
          setTip((current) => (current ? { ...current, text: active.text } : current));
        }
      });
      observer.observe(el, { attributes: true, attributeFilter: ["title"] });
      observerRef.current = observer;

      const show = () => {
        timerRef.current = null;
        if (activeRef.current?.el !== el || !el.isConnected) return;
        setTip({ el, text: activeRef.current.text });
      };
      const quick = Date.now() - lastHiddenAt.current < SKIP_DELAY_WINDOW;
      if (quick) show();
      else timerRef.current = window.setTimeout(show, SHOW_DELAY);
    };

    const onPointerOver = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      const el = findTitled(e.target);
      if (el) capture(el);
    };

    const onPointerOut = (e: PointerEvent) => {
      const active = activeRef.current;
      if (!active) return;
      const to = e.relatedTarget;
      if (to instanceof Node && active.el.contains(to)) return;
      release();
    };

    const onFocusIn = (e: FocusEvent) => {
      const target = e.target;
      if (!(target instanceof HTMLElement) || !target.matches(":focus-visible")) return;
      const el = findTitled(target);
      if (el === target) capture(el);
    };

    const onFocusOut = (e: FocusEvent) => {
      if (activeRef.current?.el === e.target) release();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && activeRef.current) release();
    };

    const onDismiss = () => {
      if (activeRef.current) release();
    };

    document.addEventListener("pointerover", onPointerOver, true);
    document.addEventListener("pointerout", onPointerOut, true);
    document.addEventListener("focusin", onFocusIn, true);
    document.addEventListener("focusout", onFocusOut, true);
    document.addEventListener("pointerdown", onDismiss, true);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("scroll", onDismiss, true);
    window.addEventListener("resize", onDismiss);
    window.addEventListener("blur", onDismiss);

    return () => {
      release();
      stopWatchdog();
      document.removeEventListener("pointerover", onPointerOver, true);
      document.removeEventListener("pointerout", onPointerOut, true);
      document.removeEventListener("focusin", onFocusIn, true);
      document.removeEventListener("focusout", onFocusOut, true);
      document.removeEventListener("pointerdown", onDismiss, true);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("scroll", onDismiss, true);
      window.removeEventListener("resize", onDismiss);
      window.removeEventListener("blur", onDismiss);
    };
  }, []);

  React.useLayoutEffect(() => {
    if (!tip || !bubbleRef.current) return;
    const anchor = tip.el.getBoundingClientRect();
    const bubble = bubbleRef.current.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let side: Placement["side"] = "top";
    let top = anchor.top - bubble.height - GAP;
    if (top < EDGE) {
      side = "bottom";
      top = anchor.bottom + GAP;
      if (top + bubble.height > vh - EDGE) top = Math.max(EDGE, vh - bubble.height - EDGE);
    }
    let left = anchor.left + anchor.width / 2 - bubble.width / 2;
    left = Math.min(Math.max(EDGE, left), Math.max(EDGE, vw - bubble.width - EDGE));
    setPlacement({ top, left, side });
  }, [tip]);

  if (!tip || typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={bubbleRef}
      role="tooltip"
      dir={document.documentElement.dir || undefined}
      data-side={placement?.side}
      className={cn(
        TOOLTIP_SURFACE_CLASS,
        "pointer-events-none fixed transition-[opacity,transform] duration-150 ease-out",
        placement ? "opacity-100 scale-100" : "opacity-0 scale-95",
      )}
      style={{ top: placement?.top ?? -9999, left: placement?.left ?? -9999 }}
    >
      {tip.text}
    </div>,
    document.body,
  );
}
