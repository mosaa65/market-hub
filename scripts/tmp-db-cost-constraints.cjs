const { Client } = require("pg");
const fs = require("fs");
const url = /SUPABASE_DB_URL=(.+)/.exec(fs.readFileSync(".env", "utf8"))[1].trim();

(async () => {
  const c = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const cols = await c.query(
    `select table_name, column_name, data_type, udt_name, is_nullable, column_default
       from information_schema.columns
      where table_schema='public'
        and ((table_name='expense_entries') or (table_name='expense_lines') or (table_name='journal_entries'))
      order by table_name, ordinal_position`,
  );
  for (const r of cols.rows)
    console.log(r.table_name, "|", r.column_name, "|", r.udt_name, r.is_nullable, r.column_default ?? "");
  const chk = await c.query(
    `select conrelid::regclass::text as t, proname as conname, pg_get_functiondef(p.oid) as d from pg_trigger tg join pg_proc p on p.oid=tg.tgfoid where tg.tgname = 'x'
       from pg_constraint where conrelid in ('public.expense_entries'::regclass,'public.expense_lines'::regclass) and contype='c'`,
  );
  for (const r of chk.rows) console.log("CHECK", r.t, r.conname, r.d);
  const trg = await c.query(
    `select event_object_table as t, trigger_name from information_schema.triggers where event_object_table in ('expense_entries','expense_lines','journal_entries')`,
  );
  for (const r of trg.rows) console.log("TRG", r.t, r.trigger_name);
  await c.end();
})().catch((e) => {
  console.error("ERR", e.message);
  process.exit(1);
});

