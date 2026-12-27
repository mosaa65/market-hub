import {
  buildLabelsHtml,
  DEFAULT_LABEL_DESIGN,
  expandQueue,
  getLayout,
  pageCount,
  resolveLabelFormat,
} from "../labels";

let passed = 0;
function check(name: string, condition: boolean) {
  if (!condition) {
    console.error(`✗ ${name}`);
    process.exit(1);
  }
  passed += 1;
}

const a4 = getLayout("a4-4x10");
check("A4 4x10 holds 40", a4.cols * a4.rows === 40);
check("41 labels → 2 pages", pageCount(41, a4) === 2);
check("skip positions count on sheets", pageCount(38, a4, 3) === 2);
check("roll → one page per label", pageCount(5, getLayout("roll-50x30")) === 5);

const expanded = expandQueue(
  [
    { id: "a", copies: 2 },
    { id: "b", copies: 1 },
  ],
  1,
);
check("expand keeps skips as null", expanded[0] === null && expanded.length === 4);

check("auto picks EAN13", resolveLabelFormat("4006381333931", "AUTO") === "EAN13");
check("invalid EAN falls back", resolveLabelFormat("ABC", "EAN13") === "CODE128");

const html = buildLabelsHtml({
  items: [{ id: "1", name: "<Tea>", code: "4006381333931", priceText: "100 ر.ي" }, null],
  design: { ...DEFAULT_LABEL_DESIGN, showCompany: true },
  companyName: "Shop",
  rtl: true,
  renderSvg: (code, fmt) => `<svg data-code="${code}" data-fmt="${fmt}"></svg>`,
});
check("html escapes names", html.includes("&lt;Tea&gt;"));
check("html renders svg with format", html.includes('data-fmt="EAN13"'));
check("html includes company", html.includes(">Shop<"));
check("html sets A4 page", html.includes("@page { size: A4"));
check("html rtl", html.includes('dir="rtl"'));

const rollHtml = buildLabelsHtml({
  items: [{ id: "1", name: "x", code: "123" }],
  design: { ...DEFAULT_LABEL_DESIGN, layout: "roll-50x30" },
  rtl: false,
  renderSvg: () => "<svg></svg>",
});
check("roll page size", rollHtml.includes("size: 50mm 30mm"));

console.log(`Barcode label tests passed: ${passed}`);
