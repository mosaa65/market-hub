const { Client } = require("pg");

(async () => {
  const c = new Client({
    connectionString:
      "postgresql://postgres.lnpyovtnedqrmxtrojjs:Py4ZiOafmQgG6ieO@aws-0-eu-central-1.pooler.supabase.com:5432/postgres",
    ssl: { rejectUnauthorized: false },
  });
  await c.connect();
  const r = await c.query(
    "select column_name from information_schema.columns where table_schema='public' and table_name='expense_entries' order by ordinal_position",
  );
  console.log("expense_entries:", r.rows.map((x) => x.column_name).join(","));
  const fns = await c.query(
    "select p.proname, pg_get_function_identity_arguments(p.oid) as args from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and (p.proname like 'production%' or p.proname like '%expense%') order by p.proname",
  );
  for (const row of fns.rows) console.log("fn:", row.proname, "(", row.args, ")");
  const ver = await c.query("select version, name from supabase_migrations.schema_migrations order by version desc limit 8");
  console.log(ver.rows);
  const chk = await c.query("select pg_get_functiondef(p.oid) as d from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='production_order_cost_detail' limit 1");
  console.log("HAS entry_number in cost_detail:", /entry_number/.test(chk.rows[0]?.d ?? ""));
  await c.end();
})().catch((e) => {
  console.error("ERR", e.message);
  process.exit(1);
});
