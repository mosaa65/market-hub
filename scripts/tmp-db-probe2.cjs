const { Client } = require("pg");

const URL =
  "postgresql://postgres.lnpyovtnedqrmxtrojjs:Py4ZiOafmQgG6ieO@aws-0-eu-central-1.pooler.supabase.com:5432/postgres";

(async () => {
  const c = new Client({ connectionString: URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const all = await c.query(
    `select p.proname, pg_get_functiondef(p.oid) as d from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'`,
  );
  const hits = all.rows.filter((r) => /expense_entries/.test(r.d) && /entry_number/.test(r.d));
  console.log(
    "FUNCS with expense_entries+entry_number:",
    hits.map((h) => h.proname).join(",") || "(none)",
  );
  // views
  const views = await c.query(
    `select table_name, view_definition from information_schema.views where table_schema='public'`,
  );
  const vhits = views.rows.filter(
    (r) => /expense_entries/.test(r.view_definition || "") && /entry_number/.test(r.view_definition || ""),
  );
  console.log("VIEWS:", vhits.map((v) => v.table_name).join(",") || "(none)");
  // triggers
  const trg = await c.query(
    `select tgname, pg_get_triggerdef(t.oid) as d from pg_trigger t where not tgisinternal`,
  );
  console.log("TRIGGERS:", trg.rows.map((t) => t.tgname).join(","));
  await c.end();
})().catch((e) => {
  console.error("ERR", e.message);
  process.exit(1);
});
