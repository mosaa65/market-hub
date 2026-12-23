/**
 * حارس انحدار: PostgreSQL يرفض FOR UPDATE/SHARE في استعلام فيه GROUP BY أو تجميع
 * (الخطأ 0A000)، وكان ذلك يُسقط تعديل فاتورة المشتريات بـ«خطأ غير متوقع في الخادم».
 * نفحص كل نصوص SQL في مستودعات وخدمات الخادم.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith(".ts") && !p.endsWith(".test.ts") && !p.endsWith(".spec.ts")) out.push(p);
  }
  return out;
}

test("no SQL statement combines FOR UPDATE/SHARE with GROUP BY", () => {
  const offenders: string[] = [];
  for (const file of walk(join(__dirname, "..", ".."))) {
    const src = readFileSync(file, "utf8");
    for (const m of src.matchAll(/`([^`]*)`/g)) {
      const sql = m[1];
      if (/\bGROUP\s+BY\b/i.test(sql) && /\bFOR\s+(NO\s+KEY\s+)?(UPDATE|SHARE)\b/i.test(sql)) {
        offenders.push(`${file}: ${sql.trim().slice(0, 80)}`);
      }
    }
  }
  assert.deepEqual(offenders, []);
});
