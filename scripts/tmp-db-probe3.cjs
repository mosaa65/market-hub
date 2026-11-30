const { Client } = require("pg");

const URL =
  "postgresql://postgres.lnpyovtnedqrmxtrojjs:Py4ZiOafmQgG6ieO@aws-0-eu-central-1.pooler.supabase.com:5432/postgres";

(async () => {
  const c = new Client({ connectionString: URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const q = async (label, sql) => {
    try {
      const r = await c.query(sql);
      console.log(label, JSON.stringify(r.rows));
    } catch (e) {
      console.log(label, "ERR:", e.message);
    }
  };
  await q("rpc roles:", "select proname, proacl::text as acl from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and proname in ('production_cost_sources','next_expense_reference','expense_detail','list_expenses','expense_lookups')");
  await q("anon exec:", "select has_function_privilege('anon','public.production_cost_sources()','EXECUTE') as a");
  await q("is_staff:", "select proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and proname in ('is_staff','has_role')");
  await q(
    "cost_sources body:",
    "select pg_get_functiondef(p.oid) as d from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and proname='production_cost_sources'",
  ).then(() => { });
  const body = await c.query(
    "select pg_get_functiondef(p.oid) as d from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and proname='production_cost_sources'",
  );
  console.log("BODY:\n", body.rows[0]?.d);
  await c.end();
})().catch((e) => {
  console.error("ERR", e.message);
  process.exit(1);
});
