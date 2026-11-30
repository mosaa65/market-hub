const { Client } = require("pg");

const URL =
  "postgresql://postgres.lnpyovtnedqrmxtrojjs:Py4ZiOafmQgG6ieO@aws-0-eu-central-1.pooler.supabase.com:5432/postgres";

(async () => {
  const c = new Client({ connectionString: URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const p = await c.query(
    "select query from pg_stat_statements where query ilike '%entry_number%' order by calls desc limit 20",
  );
  console.log(p.rows.map((r) => r.query.slice(0, 300)).join("\n---\n"));
  await c.end();
})().catch((e) => {
  console.error("ERR", e.message);
  process.exit(1);
});
