const { Client } = require("pg");
const fs = require("fs");
const url = /SUPABASE_DB_URL=(.+)/.exec(fs.readFileSync(".env", "utf8"))[1].trim();
const src = fs.readFileSync(
  "backend/src/modules/production/infrastructure/production.repository.ts",
  "utf8",
);

function extract(name) {
  const i = src.indexOf(name);
  const start = src.indexOf("`SELECT", i);
  const end = src.indexOf("`", start + 1);
  return src.slice(start + 1, end);
}

(async () => {
  const c = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const line = await c.query("select id::text from public.expense_lines limit 1");
  const cases = [
    ["findExpenseLineForAllocation", extract("findExpenseLineForAllocation"), [line.rows[0]?.id ?? null]],
    ["getCostSources", extract("getCostSources"), []],
  ];
  for (const [label, sql, params] of cases) {
    try {
      const q = sql.replace(/\$(\d)/g, (m, n) => `$${n}`);
      const r = await c.query({ text: q.replace(/\$1::uuid/g, "$1::uuid"), values: params });
      console.log("OK:", label, "rows:", r.rows.length);
      if (r.rows[0]) console.log("   ", JSON.stringify(r.rows[0]).slice(0, 260));
    } catch (e) {
      console.log("FAIL:", label, "-", e.message);
    }
  }
  await c.end();
})().catch((e) => console.error("ERR", e.message));
