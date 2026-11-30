const { Client } = require("pg");
const fs = require("fs");
const url = /SUPABASE_DB_URL=(.+)/.exec(fs.readFileSync(".env", "utf8"))[1].trim();

(async () => {
  const c = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const t = await c.query(
    `select t.typname, string_agg(e.enumlabel, ',' order by e.enumsortorder) as labels
       from pg_type t join pg_enum e on e.enumtypid = t.oid
      where t.typname in ('expense_entry_type','expense_status','expense_source_kind','payee_type','costing_scope')
      group by t.typname`,
  );
  for (const r of t.rows) console.log(r.typname, "=>", r.labels);
  const cols = await c.query(
    `select column_name, udt_name, is_nullable from information_schema.columns
      where table_schema='public' and table_name='accounts' and column_name in ('costing_scope','is_active','is_postable')`,
  );
  console.log(cols.rows);
  await c.end();
})().catch((e) => console.error("ERR", e.message));
