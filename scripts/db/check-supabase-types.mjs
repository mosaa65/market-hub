// M9 — تحقق أن src/integrations/supabase/types.ts محدَّث من القاعدة الحية.
// الاستخدام: node scripts/db/check-supabase-types.mjs
// يُشغَّل في CI بعد الاتصال بقاعدة المرجع: يولّد الكتلة في ذاكرة مؤقتة ويقارنها
// بالملف المودّع. أي اختلاف ⇒ فشل يذكّر بتشغيل `npm run db:types` ودمج الناتج.
import { readFileSync } from "node:fs";
import { connect } from "./db-run.mjs";

const TYPES = "src/integrations/supabase/types.ts";

// نفس مولّد update-supabase-types.mjs — مستخرج هنا لمقارنة الناتج دون كتابة الملف.
// يبقى تكراراً مقصوداً صغيراً حتى لا يُحوَّل السكربت الأصلي إلى وحدة مشتركة تخالف
// ملكية عماد لملف types.ts.
const ts = (t) => {
  const x = (t || "").trim();
  if (x.endsWith("[]")) return `${ts(x.slice(0, -2))}[]`;
  if (/^uuid/.test(x)) return "string";
  if (/^(numeric|integer|bigint|smallint|real|double precision)/.test(x)) return "number";
  if (/^boolean/.test(x)) return "boolean";
  if (/^json/.test(x)) return "Json";
  return "string";
};

const client = await connect();
await client.connect();
const { rows } = await client.query(`
  select p.proname,
         p.proargnames as names,
         pg_get_function_result(p.oid) as result,
         pg_get_function_arguments(p.oid) as args
  from pg_proc p
  where p.pronamespace = 'public'::regnamespace
    and p.prokind = 'f'
    and has_function_privilege('authenticated', p.oid, 'EXECUTE')
  order by p.proname
`);
await client.end();

const byName = new Map();
for (const r of rows) {
  if (byName.has(r.proname)) continue;
  const names = r.names || [];
  const parts = r.args
    .split(/,(?![^(]*\))/)
    .map((s) => s.trim())
    .filter(Boolean);
  const isSetof = /^TABLE|^SETOF/i.test(r.result);
  const ret = isSetof ? "Json[]" : ts(r.result);
  const argLines = parts.map((p, i) => {
    const name = names[i] || `arg${i + 1}`;
    const base = p.replace(/\s+DEFAULT\s+.*$/i, "").trim();
    const t = base.replace(/^\w+\s+/, "");
    const optional = /DEFAULT/i.test(p);
    return `          ${name}${optional ? "?" : ""}: ${ts(t)};`;
  });
  byName.set(
    r.proname,
    `      ${r.proname}: {\n        Args: {\n${argLines.join("\n")}\n        };\n        Returns: ${ret};\n      };`,
  );
}

const src = readFileSync(TYPES, "utf8");
const startMarker = "    Functions: {\r\n";
const start = src.indexOf(startMarker);
if (start < 0) throw new Error("Functions block not found in committed types.ts");
const end = src.indexOf("\r\n    };", start + startMarker.length);
if (end < 0) throw new Error("Functions block end not found in committed types.ts");

const body = [...byName.entries()]
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([, v]) => v.replace(/\n/g, "\r\n"))
  .join("\r\n");
const expected = `${src.slice(0, start)}${startMarker}${body}\r\n${src.slice(end + 2)}`;

if (expected !== src) {
  console.error(
    "types.ts غير محدَّث من القاعدة الحية — شغّل `npm run db:types` وادمج الناتج في PR الخاص بالـ migrations.",
  );
  process.exit(1);
}
console.log(`types.ts محدَّث (${byName.size} دالة) — سليم.`);
