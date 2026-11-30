const { Client } = require("pg");
const fs = require("fs");
const url = /SUPABASE_DB_URL=(.+)/.exec(fs.readFileSync(".env", "utf8"))[1].trim();

(async () => {
  const c = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const r = await c.query(
    `select tg.tgname, tg.tgrelid::regclass::text as tbl, pg_get_functiondef(p.oid) as d
       from pg_trigger tg join pg_proc p on p.oid = tg.tgfoid
      where tg.tgname in ('tg_expense_lines_sync_total','tg_expense_entries_guard','expense_entries_guard_draft_post_reason','expense_entries_capture_approval_rank')`,
  );
  for (const x of r.rows) {
    console.log("=== ", x.tbl, x.tgname);
    console.log(x.d);
  }
  await c.end();
})().catch((e) => console.error(e.message));
