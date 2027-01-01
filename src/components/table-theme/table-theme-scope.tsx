import * as React from "react";
import { cn } from "@/lib/utils";
import { tableThemeAttributes, type TableThemeOptions } from "@/lib/table-theme";

/**
 * يطبّق مظهر جداول محدداً على ما بداخله فقط (معاينات، بطاقات الأنماط).
 * الجداول خارج النطاق تبقى على مظهر المستخدم في `<html>`.
 */
export function TableThemeScope({
  options,
  className,
  children,
  ...rest
}: { options: TableThemeOptions } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div {...tableThemeAttributes(options)} className={cn("min-w-0", className)} {...rest}>
      {children}
    </div>
  );
}

/**
 * جدول مصغّر لبطاقات الأنماط: يقرأ نفس المتغيرات التي يقرؤها الجدول الحقيقي،
 * فلا يمكن أن تختلف المعاينة عن النتيجة.
 */
export function TableThemeMiniature({
  options,
  className,
}: {
  options: TableThemeOptions;
  className?: string;
}) {
  const rows = [0, 1, 2, 3];
  return (
    <TableThemeScope
      options={options}
      aria-hidden
      className={cn(
        "relative overflow-hidden rounded-xl border border-border/70 bg-[var(--surface-elevated,var(--surface))]",
        className,
      )}
    >
      <div
        className="flex items-center gap-2 px-2.5"
        style={{
          height: 22,
          background: "var(--tbl-head-bg)",
          borderBottom: "var(--tbl-head-border-w) solid var(--tbl-head-border)",
        }}
      >
        {[34, 22, 16].map((w, i) => (
          <span
            key={i}
            className="h-[5px] rounded-full"
            style={{
              width: `${w}%`,
              background: "var(--tbl-head-fg)",
              opacity:
                options.headerWeight === "regular"
                  ? 0.55
                  : options.headerWeight === "bold"
                    ? 0.8
                    : 1,
            }}
          />
        ))}
      </div>
      {options.lines === "grid"
        ? [42, 70].map((pos) => (
            <span
              key={pos}
              className="pointer-events-none absolute inset-y-0 w-px"
              style={{ insetInlineStart: `${pos}%`, background: "var(--tbl-col-line)" }}
            />
          ))
        : null}
      {rows.map((i) => {
        const hovered = i === 2;
        const layer = hovered
          ? "var(--tbl-hover)"
          : i % 2 === 1
            ? "var(--tbl-stripe)"
            : "transparent";
        const py = options.density === "compact" ? 5 : options.density === "spacious" ? 9 : 7;
        return (
          <div
            key={i}
            className="relative flex items-center gap-2 px-2.5"
            style={{
              paddingBlock: py,
              background: layer,
              borderBottom: i < rows.length - 1 ? "1px solid var(--tbl-row-line)" : undefined,
            }}
          >
            {hovered ? (
              <span
                className="absolute inset-y-1 start-0 w-[3px] rounded-e-full"
                style={{ background: "var(--tbl-bar)" }}
              />
            ) : null}
            <span className="h-[5px] w-[34%] rounded-full bg-foreground/25" />
            <span className="h-[5px] w-[22%] rounded-full bg-foreground/15" />
            <span className="ms-auto h-[5px] w-[16%] rounded-full bg-foreground/30" />
          </div>
        );
      })}
    </TableThemeScope>
  );
}
