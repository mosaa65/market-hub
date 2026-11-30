const { Client } = require("pg");
const fs = require("fs");

const env = fs.readFileSync(".env", "utf8");
const url = /SUPABASE_DB_URL=(.+)/.exec(env)[1].trim();

(async () => {
  const c = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const r = await c.query(
    `select calls, query from pg_stat_statements
      where (query ilike '%expense_entries%' and query ilike '%insert%')
         or query ilike '%entry_number%'
      order by calls desc limit 40`,
  );
  for (const row of r.rows) {
    if (/journal_entries|purchase_ledger|invoice_ledger|pg_stat/.test(row.query) && !/expense_entries/.test(row.query)) continue;
    console.log(row.calls, "|", row.query.replace(/\s+/g, " ").slice(0, 500));
  }
  await c.end();
})().catch((e) => {
  console.error("ERR", e.message);
  process.exit(1);
});
