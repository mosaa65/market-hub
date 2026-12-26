/**
 * يمنع ظهور نص لاتيني في واجهة التقارير (E3).
 * تشغيل: npx tsx src/lib/reports/__tests__/arabic-only-text.test.ts
 *
 * يفحص: عناوين التقارير وأوصافها وعناوين الأعمدة، وأعمدة الأبعاد، وترجمات
 * القيم الخام، والنصوص الثابتة داخل مكونات `src/components/reports`.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { ReportRegistry } from "../registry";
import { getDomainDimensions } from "../registry/groupby-registry";
import { LATIN_TEXT_RE, REPORT_VALUE_LABELS_BY_KEY, reportValueLabel } from "../labels-ar";

const problems: string[] = [];
const check = (where: string, text: string | undefined) => {
  if (text && LATIN_TEXT_RE.test(text)) problems.push(`${where}: «${text}»`);
};

// 1) السجل: العنوان والوصف وعناوين الأعمدة العربية.
for (const report of ReportRegistry.getAll()) {
  check(`${report.id}.titleAr`, report.titleAr);
  check(`${report.id}.descriptionAr`, report.descriptionAr);
  for (const column of report.columns) {
    check(`${report.id}.${column.key}.labelAr`, column.labelAr);
    for (const [raw, label] of Object.entries(column.valueMap ?? {}))
      check(`${report.id}.${column.key}.valueMap[${raw}]`, label);
  }
}

// 2) أعمدة أبعاد التجميع.
for (const domain of ["sales", "purchases", "inventory", "customers", "suppliers"] as const) {
  for (const dimension of getDomainDimensions(domain)) {
    check(`dimension.${domain}.${dimension.key}.labelAr`, dimension.labelAr);
    for (const column of dimension.columns)
      check(`dimension.${domain}.${column.key}.labelAr`, column.labelAr);
  }
}

// 3) القاموس: كل ترجمة عربية خالصة، والقيم المعروفة تُترجم.
for (const [key, map] of Object.entries(REPORT_VALUE_LABELS_BY_KEY))
  for (const [raw, label] of Object.entries(map)) check(`labels.${key}[${raw}]`, label);
assert.equal(reportValueLabel("status", "cancelled"), "ملغاة");
assert.equal(reportValueLabel("movement_type", "transfer_in"), "تحويل وارد");
assert.equal(reportValueLabel("item_class", "RAW_MATERIAL"), "مادة خام");
assert.equal(reportValueLabel("status", "x", { x: "مخصص" }), "مخصص");

// 4) النصوص الثابتة في مكونات التقارير: نص JSX بين الوسوم وخصائص النص الظاهر.
const UI_DIR = join(process.cwd(), "src/components/reports");
const walk = (dir: string, out: string[] = []) => {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (entry.endsWith(".tsx")) out.push(full);
  }
  return out;
};
const JSX_TEXT = />\s*([^<>{}]*[A-Za-z][^<>{}]*?)\s*</g;
const ATTR_TEXT = /\b(?:title|placeholder|aria-label|label)="([^"]*[A-Za-z][^"]*)"/g;
for (const file of walk(UI_DIR)) {
  const source = readFileSync(file, "utf8")
    // التعليقات وأسماء الأنواع ليست نصًا ظاهرًا.
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1")
    .replace(/<[A-Za-z][\w.]*(?:\s*,\s*[A-Za-z][\w.]*)*>/g, "");
  const rel = file.slice(process.cwd().length + 1);
  for (const match of source.matchAll(JSX_TEXT)) {
    const text = match[1].trim();
    // تعبيرات TypeScript الملتقطة خطأً (a < b && c > d، أو `=> Promise<...>`،
    // أو مفاتيح كائن بعد `<Icon />,`) ليست نصًا ظاهرًا.
    const before = source[(match.index ?? 0) - 1];
    if (!text || before === "=" || /[=;()&|?,]/.test(text) || /:$/.test(text)) continue;
    check(rel, text);
  }
  for (const match of source.matchAll(ATTR_TEXT)) check(rel, match[1]);
}

assert.deepEqual(problems, [], `نصوص لاتينية ظاهرة في التقارير:\n${problems.join("\n")}`);
console.log("arabic-only-text: all checks passed");
