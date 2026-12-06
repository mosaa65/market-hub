import * as React from "react";

import { cn } from "@/lib/utils";

interface RecordsToolbarSurfaceProps {
  children: React.ReactNode;
  top?: string;
  className?: string;
  contentClassName?: string;
  surfaceRef?: React.Ref<HTMLDivElement>;
}

export function RecordsToolbarSurface({
  children,
  top = "0px",
  className,
  contentClassName,
  surfaceRef,
}: RecordsToolbarSurfaceProps) {
  const internalRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    const surface = internalRef.current;
    const host = surface?.parentElement;
    if (!surface || !host) return;

    const syncHeight = () =>
      host.style.setProperty("--records-toolbar-height", `${surface.offsetHeight}px`);

    syncHeight();
    const observer = new ResizeObserver(syncHeight);
    observer.observe(surface);
    return () => {
      observer.disconnect();
      host.style.removeProperty("--records-toolbar-height");
    };
  }, []);

  const setRefs = (element: HTMLDivElement | null) => {
    internalRef.current = element;
    if (typeof surfaceRef === "function") surfaceRef(element);
    else if (surfaceRef) surfaceRef.current = element;
  };

  return (
    <div
      ref={setRefs}
      className={cn(
        "sticky z-30 rounded-t-[var(--radius-panel)] rounded-b-none border-b border-border/60 bg-surface/90 backdrop-blur-xl",
        className,
      )}
      style={{ top }}
    >
      <div className={cn("px-3 py-2.5 sm:px-3.5", contentClassName)}>{children}</div>
    </div>
  );
}
