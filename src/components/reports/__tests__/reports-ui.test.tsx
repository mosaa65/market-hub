/**
 * E12 — اختبارات واجهة التقارير: الحالات الفارغة والخطأ، ثبات رأس الجدول والشريط،
 * الحفظ والاستعادة عبر الرابط، ووجهة النقر على الصف.
 * تشغيل: npx tsx src/components/reports/__tests__/reports-ui.test.tsx
 */
import React from "react";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { ReportEmptyState, ReportErrorState } from "../shared/report-states";
import { LATIN_TEXT_RE } from "@/lib/reports/labels-ar";
import { resolveRowLink } from "@/lib/reports/row-link";

const ROOT = join(process.cwd(), "src/components/reports");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

// ── الحالة الفارغة ────────────────────────────────────────────────
{
  const noData = text(
    renderToStaticMarkup(<ReportEmptyState context={{ hasAnyFilters: false }} />),
  );
  assert.match(noData, /لا توجد سجلات مسجلة بعد/);

  const filtered = renderToStaticMarkup(
    <ReportEmptyState context={{ hasAnyFilters: true }} onResetFilters={() => {}} />,
  );
  assert.match(text(filtered), /لا توجد بيانات تطابق الفلاتر/);
  assert.match(text(filtered), /مسح الفلاتر/, "زر مسح الفلاتر يظهر عند وجود فلاتر");

  const required = text(
    renderToStaticMarkup(
      <ReportEmptyState context={{ hasRequiredFilter: false, requiredFilterLabel: "الصنف" }} />,
    ),
  );
  assert.match(required, /يجب تحديد الصنف أولاً/);

  for (const html of [noData, text(filtered), required]) {
    assert.equal(LATIN_TEXT_RE.test(html), false, `نص لاتيني في الحالة الفارغة: ${html}`);
  }
}

// ── حالة الخطأ ────────────────────────────────────────────────────
{
  const arabic = text(
    renderToStaticMarkup(<ReportErrorState error="انتهت مهلة الاتصال" onRetry={() => {}} />),
  );
  assert.match(arabic, /تعذر تحميل بيانات التقرير/);
  assert.match(arabic, /انتهت مهلة الاتصال/);
  assert.match(arabic, /إعادة المحاولة/);

  // رسالة الخادم الإنجليزية لا تظهر نصًا أساسيًا؛ تُطوى في «التفاصيل التقنية».
  const html = renderToStaticMarkup(<ReportErrorState error="permission denied for table sales" />);
  const visible = text(html.replace(/<details[\s\S]*<\/details>/, ""));
  assert.equal(LATIN_TEXT_RE.test(visible), false, `خطأ لاتيني ظاهر: ${visible}`);
  assert.match(html, /<details/);
  assert.doesNotMatch(html, /إعادة المحاولة/, "لا زر إعادة بلا onRetry");
}

// ── ثبات الشريط ورأس الجدول وتذييله ──────────────────────────────
{
  const toolbar = read("shared/report-toolbar.tsx");
  assert.match(toolbar, /sticky top-0/, "شريط الأدوات ثابت أعلى الصفحة");
  assert.match(toolbar, /md:hidden/, "قائمة مختصرة للشاشات الصغيرة");

  const table = read("shared/report-data-table.tsx");
  assert.match(table, /overflow-auto/, "الجدول يمرر داخل حاويته");
  assert.match(table, /<tr className="sticky top-0[^"]*"/, "رأس الجدول ثابت");
  assert.match(table, /<tr className="sticky bottom-0[^"]*"/, "صف الإجمالي ثابت أسفل الجدول");
  assert.match(table, /--report-toolbar-h/, "ارتفاع الجدول يراعي الشريط الثابت");
}

// ── كل العوارض تقرأ عبر React Query وتعرض حالتي الفراغ والخطأ ─────
{
  const templates = [
    "detailed-table-template.tsx",
    "grouped-ranking-template.tsx",
    "chart-report-template.tsx",
    "exceptions-template.tsx",
    "daily-summary-template.tsx",
    "period-comparison-template.tsx",
    "movement-statement-template.tsx",
  ];
  for (const file of templates) {
    const src = read(`templates/${file}`);
    assert.match(src, /useReportQuery/, `${file}: يستخدم useReportQuery`);
    assert.match(src, /ReportErrorState/, `${file}: يعرض حالة الخطأ`);
    assert.match(src, /ReportEmptyState/, `${file}: يعرض الحالة الفارغة`);
  }
  for (const file of [
    "detailed-table-template.tsx",
    "grouped-ranking-template.tsx",
    "exceptions-template.tsx",
  ]) {
    assert.match(read(`templates/${file}`), /drillFrom=\{definition\}/, `${file}: الصف قابل للنقر`);
  }
}

// ── الحفظ والاستعادة مرتبطان برأس التقرير ─────────────────────────
{
  const layout = read("shared/report-layout.tsx");
  assert.match(layout, /SavedReportControls/, "عناصر الحفظ في رأس كل تقرير");
  assert.match(layout, /ReportPrintDialog/, "حوار الطباعة الموحّد مرتبط بكل تقرير");
  assert.doesNotMatch(read("shared/report-toolbar.tsx"), /onExport/, "لا زر تصدير في شريط أدوات التقارير");
  assert.doesNotMatch(read("templates/stock-reconciliation-template.tsx"), /type="date"/, "لا حقول تاريخ أصلية في تقرير الجرد");
}

// ── وجهة النقر ────────────────────────────────────────────────────
{
  const id = "33333333-3333-4333-8333-333333333333";
  const link = resolveRowLink(
    { id: "rep-sales-register", domain: "sales", dataSourceName: "sales_register" },
    { invoice_id: id },
  );
  assert.equal(link?.to, "/sales");
  assert.equal(LATIN_TEXT_RE.test(link?.label ?? ""), false);
}

console.log("reports-ui: all checks passed");
