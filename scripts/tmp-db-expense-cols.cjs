const { Client } = require("pg");
const fs = require("fs");
const url = /SUPABASE_DB_URL=(.+)/.exec(fs.readFileSync(".env", "utf8"))[1].trim();

(async () => {
  const c = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const r = await c.query(
    `select column_name, udt_name, data_type, is_nullable, column_default
       from information_schema.columns
      where table_schema='public' and table_name='expense_entries'
      order by ordinal_position`,
  );
  for (const x of r.rows)
    console.log(x.column_name, "|", x.udt_name, "|", x.data_type, "|", x.is_nullable, "|", x.column_default);
  const chk = await c.query(
    `select conname, pg_get_constraintdef(oid) as d from pg_constraint
      where conrelid='public.expense_entries'::regclass and contype in ('c','f')`,
  );
  for (const x of chk.rows) console.log("CON", x.conname, x.d);
  const trg = await c.query(
    `select tgname from pg_trigger where tgrelid='public.expense_entries'::regclass and not tgisinternal`,
  );
  console.log("TRIGGERS:", trg.rows.map((x) => x.tgname).join(","));
  await c.end();
})().catch((e) => console.error("ERR", e.message));
