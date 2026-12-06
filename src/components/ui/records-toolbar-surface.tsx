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
  return (
    <div
      ref={surfaceRef}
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
