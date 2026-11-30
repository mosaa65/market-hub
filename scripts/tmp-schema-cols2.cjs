const { Client } = require("pg");
const fs = require("fs");
const url = /SUPABASE_DB_URL=(.+)/.exec(fs.readFileSync(".env", "utf8"))[1].trim();

(async () => {
  const c = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const r = await c.query(
    `select table_name, column_name from information_schema.columns
      where table_schema='public'
        and table_name in ('expense_categories','warehouses','products','units','journal_entries','journal_lines')
      order by table_name, ordinal_position`,
  );
  let cur = "";
  for (const x of r.rows) {
    if (x.table_name !== cur) {
      cur = x.table_name;
      process.stdout.write("\n" + cur + ": ");
    }
    process.stdout.write(x.column_name + " ");
  }
  console.log();
  await c.end();
})().catch((e) => console.error("ERR", e.message));
