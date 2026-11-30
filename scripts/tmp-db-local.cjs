const { Client } = require("pg");

const LOCAL =
  "postgresql://postgres:bbb1750d085fc3323699002b7a61d4a3@127.0.0.1:5433/postgres";

(async () => {
  const c = new Client({ connectionString: LOCAL });
  try {
    await c.connect();
  } catch (e) {
    console.log("LOCAL_CONNECT_ERR:", e.message);
    return;
  }
  const r = await c.query(
    "select column_name from information_schema.columns where table_schema='public' and table_name='expense_entries' order by ordinal_position",
  );
  console.log("LOCAL expense_entries:", r.rows.map((x) => x.column_name).join(","));
  const ver = await c.query("select version, name from supabase_migrations.schema_migrations order by version desc limit 5");
  console.log(ver.rows);
  await c.end();
})().catch((e) => {
  console.error("ERR", e.message);
  process.exit(1);
});
