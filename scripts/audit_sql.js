/* تدقيق شامل: يستخرج كل INSERT/UPDATE ... INTO/FROM public.<table> من كود الباكند
   ويقارن أعمدته المذكورة بأعمدة الجدول الحقيقية في قاعدة البيانات. */
const fs = require("fs");
const path = require("path");
const { Client } = require("pg");

const ROOT = process.env.AUDIT_SRC || path.join("/", "app", "src");

function walk(dir, out = []) {
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (p.endsWith(".ts")) out.push(p);
  }
  return out;
}

// استخراج نصوص template literals التي تحوي SQL
function extractSql(source) {
  const results = [];
  const re = /`([^`]*)`/g;
  let m;
  while ((m = re.exec(source))) {
    const raw = m[1];
    if (/INSERT\s+INTO|UPDATE\s+public\.|FROM\s+public\./i.test(raw)) results.push(raw);
  }
  return results;
}

// حلّ ${...} في القوالب إلى placeholder مع تتبع عدد الباراميترات
function normalizeSql(raw) {
  let params = 0;
  const normalized = raw.replace(/\$\{([^}]+)\}/g, () => `$P${++params}`);
  return { normalized, params };
}

function columnsOfStatement(sql, kind) {
  if (kind === "insert") {
    const m = sql.match(/INSERT\s+INTO\s+public\.(\w+)\s*\(([^)]*)\)/i);
    if (!m) return null;
    const table = m[1];
    const cols = m[2].split(",").map((c) => c.trim().replace(/\s+as\s+.*/i, "").trim()).filter(Boolean);
    return { table, cols };
  }
  if (kind === "update") {
    const m = sql.match(/UPDATE\s+public\.(\w+)\s+SET\s+([\s\S]*?)(?:WHERE|RETURNING|$)/i);
    if (!m) return null;
    const table = m[1];
    const sets = m[2]
      .split(",")
      .map((s) => {
        const c = s.match(/^\s*(\w+)\s*=/);
        return c ? c[1] : null;
      })
      .filter(Boolean);
    return { table, cols: sets };
  }
  return null;
}

async function main() {
  const url = process.env.SERVER_DATABASE_URL || "postgresql://postgres:bbb1750d085fc3323699002b7a61d4a3@supabase-db:5432/postgres";
  const client = new Client({ connectionString: url });
  await client.connect();

  const { rows: colRows } = await client.query(
    `SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema='public' ORDER BY table_name, ordinal_position`,
  );
  const schema = {};
  for (const r of colRows) (schema[r.table_name] ||= []).push(r.column_name);

  const { rows: fnRows } = await client.query(
    `SELECT proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public'`,
  );
  const fns = new Set(fnRows.map((r) => r.proname));
  const { rows: seqRows } = await client.query(
    `SELECT sequencename FROM pg_sequences WHERE schemaname='public'`,
  );
  const seqs = new Set(seqRows.map((r) => r.sequencename));

  const issues = [];
  const files = walk(ROOT);
  for (const file of files) {
    const src = fs.readFileSync(file, "utf8");
    for (const raw of extractSql(src)) {
      const { normalized, params } = normalizeSql(raw);
      // 1) باراميترات $n في SQL مقابل عدد placeholders من interpolation
      const used = new Set((normalized.match(/\$\d+/g) || []).map(Number));
      const maxUsed = used.size ? Math.max(...used) : 0;
      const gaps = [];
      for (let i = 1; i <= maxUsed; i++) if (!used.has(i)) gaps.push(i);
      if (gaps.length || params + maxUsed !== [...used].length + params) {
        // gaps تقريبية فقط مع interpolation — نحسب العدد المتوقع
      }
      const total = [...used].length + params;
      const expected = Math.max(maxUsed, params ? params + maxUsed : 0);
      if (params > 0 && used.size && maxUsed !== used.size) {
        issues.push({ file, kind: "PARAM-GAP", detail: `SQL has $${maxUsed} params but only ${used.size} distinct (placeholders=${params})`, sql: normalized.slice(0, 160) });
      }
      if (params > 0 && maxUsed === 0) {
        issues.push({ file, kind: "NO-REF", detail: `${params} interpolated values never referenced as $n`, sql: normalized.slice(0, 160) });
      }
      if (params === 0 && used.size) {
        // fine
      }

      // 2) أعمدة الجداول
      const kind = /INSERT\s+INTO/i.test(raw) ? "insert" : /UPDATE\s+public\./i.test(raw) ? "update" : null;
      if (!kind) continue;
      const info = columnsOfStatement(normalized, kind);
      if (!info) continue;
      const real = schema[info.table];
      if (!real) {
        issues.push({ file, kind: "MISSING-TABLE", detail: `public.${info.table} not found`, sql: normalized.slice(0, 160) });
        continue;
      }
      for (const col of info.cols) {
        const base = col.replace(/::.*$/, "").trim();
        if (!real.includes(base)) {
          issues.push({ file, kind: "MISSING-COLUMN", detail: `public.${info.table}.${base} not found`, sql: normalized.slice(0, 160) });
        }
      }
      // 3) عدد الأعمدة في INSERT مقابل عدد القيم $n المتوقعة (تقريبي: عدد $ في VALUES)
      if (kind === "insert") {
        const vm = normalized.match(/VALUES\s*([\s\S]*?)\s*(ON CONFLICT|RETURNING|\$)/i);
        if (vm) {
          const valParams = (vm[1].match(/\$(?:\d+|P\d+)/g) || []).length;
          const literals = (vm[1].match(/(?<!\$\d\S*)(?<=\)|,)\s*'(?:[^']|'')*'\s*(?=,|\))|(?<=\(|,)\s*\d+(?:\.\d+)?\s*(?=,|\))/g) || []).length;
          if (valParams + literals !== info.cols.length) {
            issues.push({ file, kind: "COL-VAL-MISMATCH", detail: `${info.cols.length} columns but ${valParams} value placeholders + ${literals} literals`, sql: normalized.slice(0, 160) });
          }
        }
      }
      // 4) دوال و Sequences (استثنِ استدعاءات يتبعها SELECT/INSERT INTO tables — أي ليست fn)
      for (const m of normalized.matchAll(/public\.(\w+)\s*\(/g)) {
        const name = m[1];
        if (schema[name]) continue; // جدول لا دالة
        if (!fns.has(name)) issues.push({ file, kind: "MISSING-FN", detail: `public.${name}() not found`, sql: normalized.slice(0, 160) });
      }
      for (const m of normalized.matchAll(/public\.(\w+_seq)/g)) {
        if (!seqs.has(m[1])) issues.push({ file, kind: "MISSING-SEQ", detail: `public.${m[1]} not found`, sql: normalized.slice(0, 160) });
      }
    }
  }

  // 5) جداول تقرأها الباكند FROM public.x — تحقق من الوجود فقط
  await client.end();

  const counts = {};
  for (const i of issues) counts[i.kind] = (counts[i.kind] || 0) + 1;
  console.log(JSON.stringify({ counts, issues }, null, 2));
}

main().catch((e) => {
  console.error("AUDIT-ERROR", e.message);
  process.exit(1);
});
