const { Client } = require("pg");

const URL =
  "postgresql://postgres.lnpyovtnedqrmxtrojjs:Py4ZiOafmQgG6ieO@aws-0-eu-central-1.pooler.supabase.com:5432/postgres";

(async () => {
  const c = new Client({ connectionString: URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const r = await c.query(
    "select column_name from information_schema.columns where table_schema='public' and table_name='expense_entries' order by ordinal_position",
  );
  console.log("COLS:", r.rows.map((x) => x.column_name).join(","));
  const f = await c.query(
    "select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'",
  );
  console.log("FNS:", f.rows.map((x) => x.proname).sort().join(","));
  const d = await c.query(
    `select p.proname, p.prosecdef, p.proacl::text as acl, pg_get_function_identity_arguments(p.oid) as args
       from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and p.proname in ('is_staff','current_actor_id','next_expense_reference','fn_next_document_number')`,
  );
  console.log("META:", d.rows);
  await c.end();
})().catch((e) => {
  console.error("ERR", e.message);
  process.exit(1);
});
