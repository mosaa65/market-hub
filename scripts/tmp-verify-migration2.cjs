const { Client } = require("pg");
const fs = require("fs");
const url = /SUPABASE_DB_URL=(.+)/.exec(fs.readFileSync(".env", "utf8"))[1].trim();
const file = process.argv[2] || "supabase/migrations/20261130000001_production_read_functions_v2.sql";
const sql = fs.readFileSync(file, "utf8");
const body = sql
  .replace(/^\s*BEGIN;\s*/m, "")
  .replace(/\s*COMMIT;\s*/m, "")
  .replace(/NOTIFY pgrst.*$/m, "");

(async () => {
  const c = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await c.connect();
  await c.query("BEGIN");
  try {
    await c.query(body);
    console.log("MIGRATION OK (rolled back)");
    const orders = await c.query(
      "select id::text, order_number from public.production_orders order by created_at desc limit 3",
    );
    console.log("orders:", orders.rows.length);
    for (const o of orders.rows) {
      const d = await c.query("select public.production_order_cost_detail($1::uuid) as d", [o.id]);
      const x = d.rows[0].d;
      console.log(
        o.order_number,
        "| materials:", (x.materials || []).length,
        "| outputs:", (x.outputs || []).length,
        "| cost_sources:", (x.cost_sources || []).length,
        "| journals:", (x.journals || []).length,
        "| wip:", x.summary && x.summary.wip_total_from_parts,
      );
      if ((x.materials || []).length) console.log("  M:", JSON.stringify(x.materials[0]).slice(0, 200));
      if ((x.outputs || []).length) console.log("  O:", JSON.stringify(x.outputs[0]).slice(0, 200));
    }
    const h = await c.query("select * from public.production_order_history(5)");
    console.log("history:", h.rows.length, JSON.stringify(h.rows[0] || {}).slice(0, 240));
  } catch (e) {
    console.log("MIGRATION_ERR:", e.message);
  } finally {
    await c.query("ROLLBACK");
  }
  await c.end();
})().catch((e) => console.error("CONN", e.message));
