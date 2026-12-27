import { memo, useEffect, useRef, useState } from "react";
import type { LabelFormat } from "@/lib/barcode/symbology";

type JsBarcodeFn = (el: SVGSVGElement, value: string, opts: Record<string, unknown>) => void;
let jsBarcodePromise: Promise<JsBarcodeFn> | null = null;

/** Loads JsBarcode once for the whole page. */
export function loadJsBarcode(): Promise<JsBarcodeFn> {
  jsBarcodePromise ??= import("jsbarcode").then(
    (m) => ((m as unknown as { default?: JsBarcodeFn }).default ?? m) as unknown as JsBarcodeFn,
  );
  return jsBarcodePromise;
}

export function barcodeOptions(
  format: Exclude<LabelFormat, "AUTO">,
  height: number,
  showDigits: boolean,
) {
  return {
    format,
    height,
    width: format === "CODE39" ? 1.2 : 1.6,
    margin: 0,
    displayValue: showDigits,
    fontSize: 12,
    textMargin: 1,
    font: "ui-monospace, monospace",
    background: "transparent",
    lineColor: "#000",
    flat: true,
  };
}

/** Renders a barcode to an SVG string (used for printing many labels). */
export async function renderBarcodeSvgString(
  code: string,
  format: Exclude<LabelFormat, "AUTO">,
  height: number,
  showDigits: boolean,
): Promise<string> {
  const JsBarcode = await loadJsBarcode();
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  try {
    JsBarcode(svg, code, barcodeOptions(format, height, showDigits));
  } catch {
    JsBarcode(svg, code, barcodeOptions("CODE128", height, showDigits));
  }
  return svg.outerHTML;
}

export interface BarcodeSvgProps {
  value: string;
  format: Exclude<LabelFormat, "AUTO">;
  height?: number;
  showDigits?: boolean;
  className?: string;
}

export const BarcodeSvg = memo(function BarcodeSvg({
  value,
  format,
  height = 48,
  showDigits = true,
  className,
}: BarcodeSvgProps) {
  const ref = useRef<SVGSVGElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    void loadJsBarcode().then((JsBarcode) => {
      if (!alive || !ref.current) return;
      try {
        JsBarcode(ref.current, value, barcodeOptions(format, height, showDigits));
        setFailed(false);
      } catch {
        try {
          JsBarcode(ref.current, value, barcodeOptions("CODE128", height, showDigits));
          setFailed(false);
        } catch {
          setFailed(true);
        }
      }
    });
    return () => {
      alive = false;
    };
  }, [value, format, height, showDigits]);

  if (failed) {
    return <span className="font-mono text-[10px] text-destructive">{value}</span>;
  }
  return <svg ref={ref} className={className} role="img" aria-label={value} />;
});
