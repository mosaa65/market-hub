const { Client } = require("pg");
const fs = require("fs");
const url = /SUPABASE_DB_URL=(.+)/.exec(fs.readFileSync(".env", "utf8"))[1].trim();

(async () => {
  const c = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const q = async (label, sql) => {
    const r = await c.query(sql);
    console.log("==", label);
    for (const x of r.rows) console.log("   ", JSON.stringify(x));
  };
  await q(
    "expense_categories cols",
    "select column_name from information_schema.columns where table_schema='public' and table_name='expense_categories' order by ordinal_position",
  );
  await q(
    "accounts cols",
    "select column_name from information_schema.columns where table_schema='public' and table_name='accounts' order by ordinal_position",
  );
  await q(
    "expense_cost_centers cols",
    "select column_name from information_schema.columns where table_schema='public' and table_name='expense_cost_centers' order by ordinal_position",
  );
  await q(
    "production_order_materials cols",
    "select column_name from information_schema.columns where table_schema='public' and table_name='production_order_materials' order by ordinal_position",
  );
  await q(
    "production_order_outputs cols",
    "select column_name from information_schema.columns where table_schema='public' and table_name='production_order_outputs' order by ordinal_position",
  );
  await q(
    "production_order_losses cols",
    "select column_name from information_schema.columns where table_schema='public' and table_name='production_order_losses' order by ordinal_position",
  );
  await q(
    "production_order_cost_allocations cols",
    "select column_name from information_schema.columns where table_schema='public' and table_name='production_order_cost_allocations' order by ordinal_position",
  );
  await c.end();
})().catch((e) => console.error("ERR", e.message));
