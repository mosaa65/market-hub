const { Client } = require("pg");
const fs = require("fs");
const url = /SUPABASE_DB_URL=(.+)/.exec(fs.readFileSync(".env", "utf8"))[1].trim();
const sql = fs.readFileSync(
  "supabase/migrations/20261130000001_production_read_functions.sql",
  "utf8",
);

(async () => {
  const c = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const body = sql.replace(/^\s*BEGIN;\s*/m, "").replace(/\s*COMMIT;\s*/m, "").replace(/NOTIFY pgrst.*$/m, "");
  await c.query("BEGIN");
  try {
    await c.query(body);
    console.log("MIGRATION APPLIED (in-tx) OK");
    const orders = await c.query("select id::text, order_number from public.production_orders order by created_at desc limit 2");
    console.log("orders:", orders.rows);
    for (const o of orders.rows) {
      const d = await c.query("select public.production_order_cost_detail($1::uuid) as d", [o.id]);
      const x = d.rows[0].d;
      console.log(
        o.order_number,
        "| materials:", (x.materials || []).length,
        "| outputs:", (x.outputs || []).length,
        "| cost_sources:", (x.cost_sources || []).length,
        "| journals:", (x.journals || []).length,
        "| summary:", JSON.stringify(x.summary),
      );
      if ((x.materials || []).length) console.log("  sample material:", JSON.stringify(x.materials[0]).slice(0, 260));
      if ((x.outputs || []).length) console.log("  sample output:", JSON.stringify(x.outputs[0]).slice(0, 260));
    }
    const h = await c.query("select * from public.production_order_history(5)");
    console.log("history rows:", h.rows.length, "| first:", JSON.stringify(h.rows[0] ?? {}).slice(0, 300));
  } catch (e) {
    console.log("MIGRATION_ERR:", e.message);
  } finally {
    await c.query("ROLLBACK");
  }
  await c.end();
})().catch((e) => console.error("ERR", e.message));
