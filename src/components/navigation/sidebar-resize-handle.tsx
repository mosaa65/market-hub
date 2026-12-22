/**
 * Drag handle on the inner edge of the desktop sidebar.
 *
 *  - Drag to make the sidebar wider or narrower (224–400px). Width follows the
 *    pointer directly on the DOM (no React render per frame) and is saved once
 *    on release.
 *  - Drag past the minimum towards the edge to fold into the icon rail; drag the
 *    rail outward to open it again.
 *  - Double-click restores the default width.
 *  - Keyboard: focus the handle, ←/→ resize, Home/End min/max, Enter folds.
 *
 * Direction-aware: in RTL the sidebar sits on the right, so dragging left widens.
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import { cn } from "@/lib/utils";
import { SIDEBAR_WIDTH, clampSidebarWidth } from "@/lib/navigation";

/** Below this the sidebar folds into the icon rail on release. */
const FOLD_AT = SIDEBAR_WIDTH.min - 64;
const KEY_STEP = 16;

interface SidebarResizeHandleProps {
  targetRef: RefObject<HTMLElement | null>;
  width: number;
  collapsed: boolean;
  rtl: boolean;
  isAr: boolean;
  onWidthChange: (width: number) => void;
  onCollapsedChange: (collapsed: boolean) => void;
}

export function SidebarResizeHandle({
  targetRef,
  width,
  collapsed,
  rtl,
  isAr,
  onWidthChange,
  onCollapsedChange,
}: SidebarResizeHandleProps) {
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{
    startX: number;
    startWidth: number;
    raw: number;
    folded: boolean;
    frame: number;
    moved: boolean;
  } | null>(null);

  const apply = useCallback(
    (px: number) => {
      const el = targetRef.current;
      if (el) el.style.width = `${px}px`;
    },
    [targetRef],
  );

  const finish = useCallback(() => {
    const state = drag.current;
    drag.current = null;
    setDragging(false);
    document.documentElement.classList.remove("vx-sidebar-resizing");
    if (!state) return;
    cancelAnimationFrame(state.frame);
    if (!state.moved) return;
    if (state.raw < FOLD_AT) {
      apply(SIDEBAR_WIDTH.rail);
      onCollapsedChange(true);
    } else {
      const next = clampSidebarWidth(state.raw);
      apply(next);
      onWidthChange(next);
      if (collapsed) onCollapsedChange(false);
    }
  }, [apply, collapsed, onCollapsedChange, onWidthChange]);

  useEffect(() => () => document.documentElement.classList.remove("vx-sidebar-resizing"), []);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const startWidth = collapsed ? SIDEBAR_WIDTH.rail : width;
    drag.current = {
      startX: event.clientX,
      startWidth,
      raw: startWidth,
      folded: collapsed,
      frame: 0,
      moved: false,
    };
    setDragging(true);
    document.documentElement.classList.add("vx-sidebar-resizing");
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    if (!state) return;
    const delta = (event.clientX - state.startX) * (rtl ? -1 : 1);
    if (!state.moved && Math.abs(delta) < 3) return;
    state.moved = true;
    state.raw = state.startWidth + delta;
    cancelAnimationFrame(state.frame);
    state.frame = requestAnimationFrame(() => {
      const fold = state.raw < FOLD_AT;
      // Switch content between rail and full list only when crossing the line.
      if (fold !== state.folded) {
        state.folded = fold;
        onCollapsedChange(fold);
      }
      apply(fold ? SIDEBAR_WIDTH.rail : clampSidebarWidth(state.raw));
    });
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const grow = rtl ? "ArrowLeft" : "ArrowRight";
    const shrink = rtl ? "ArrowRight" : "ArrowLeft";
    let next: number | null = null;
    if (event.key === grow) next = (collapsed ? SIDEBAR_WIDTH.min - KEY_STEP : width) + KEY_STEP;
    else if (event.key === shrink) {
      if (collapsed) return;
      if (width <= SIDEBAR_WIDTH.min) {
        event.preventDefault();
        onCollapsedChange(true);
        return;
      }
      next = width - KEY_STEP;
    } else if (event.key === "Home") next = SIDEBAR_WIDTH.min;
    else if (event.key === "End") next = SIDEBAR_WIDTH.max;
    else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onCollapsedChange(!collapsed);
      return;
    }
    if (next === null) return;
    event.preventDefault();
    onWidthChange(clampSidebarWidth(next));
    if (collapsed) onCollapsedChange(false);
  };

  const label = isAr
    ? "اسحب لتغيير عرض القائمة · نقرتان للعرض الافتراضي"
    : "Drag to resize the sidebar · double-click to reset";

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={isAr ? "تغيير عرض القائمة الجانبية" : "Resize sidebar"}
      aria-valuemin={SIDEBAR_WIDTH.min}
      aria-valuemax={SIDEBAR_WIDTH.max}
      aria-valuenow={collapsed ? SIDEBAR_WIDTH.rail : width}
      title={dragging ? undefined : label}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={finish}
      onPointerCancel={finish}
      onLostPointerCapture={finish}
      onDoubleClick={() => {
        onWidthChange(SIDEBAR_WIDTH.default);
        if (collapsed) onCollapsedChange(false);
      }}
      onKeyDown={onKeyDown}
      data-dragging={dragging || undefined}
      className={cn(
        "group/resize relative z-40 -mx-1 hidden w-2 shrink-0 cursor-col-resize touch-none select-none outline-none md:block",
      )}
    >
      {/* hairline that lights up on hover / drag / focus */}
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute inset-y-0 left-1/2 w-[2px] -translate-x-1/2 rounded-full bg-primary/0 transition-colors duration-200",
          "group-hover/resize:bg-primary/45 group-focus-visible/resize:bg-primary/60",
          dragging && "bg-primary/70",
        )}
      />
      {/* grip pill */}
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute top-1/2 left-1/2 flex h-9 w-3 -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center gap-[3px] rounded-full border border-border/70 bg-background shadow-sm transition-all duration-200",
          "opacity-0 scale-75 group-hover/resize:opacity-100 group-hover/resize:scale-100 group-focus-visible/resize:opacity-100 group-focus-visible/resize:scale-100",
          dragging && "opacity-100 scale-100 border-primary/50",
        )}
      >
        <span className="size-[3px] rounded-full bg-muted-foreground/60" />
        <span className="size-[3px] rounded-full bg-muted-foreground/60" />
        <span className="size-[3px] rounded-full bg-muted-foreground/60" />
      </span>
      {dragging && (
        <span
          aria-hidden
          className="pointer-events-none absolute top-1/2 start-full ms-2 -translate-y-1/2 whitespace-nowrap rounded-md bg-foreground px-1.5 py-0.5 text-[10.5px] font-semibold tabular-nums text-background shadow"
        >
          <WidthReadout targetRef={targetRef} isAr={isAr} />
        </span>
      )}
    </div>
  );
}

/** Live px readout while dragging; reads the DOM each frame to avoid renders upstream. */
function WidthReadout({
  targetRef,
  isAr,
}: {
  targetRef: RefObject<HTMLElement | null>;
  isAr: boolean;
}) {
  const ref = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    let frame = 0;
    const tick = () => {
      const el = targetRef.current;
      if (el && ref.current) {
        const w = Math.round(el.getBoundingClientRect().width);
        ref.current.textContent =
          w <= SIDEBAR_WIDTH.rail + 4 ? (isAr ? "أيقونات فقط" : "Icons only") : `${w}px`;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [targetRef, isAr]);
  return <span ref={ref} />;
}
