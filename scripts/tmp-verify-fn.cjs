const { Client } = require("pg");
const fs = require("fs");
const url = /SUPABASE_DB_URL=(.+)/.exec(fs.readFileSync(".env", "utf8"))[1].trim();
const sql = fs.readFileSync(
  "supabase/migrations/20261130000001_production_read_functions.sql",
  "utf8",
);
const start = sql.indexOf("CREATE OR REPLACE FUNCTION");
const end = sql.indexOf("$function$;", start) + "$function$;".length;
const fn = sql.slice(start, end);

(async () => {
  const c = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await c.connect();
  // Ask Postgres to parse/validate without executing.
  await c.query("BEGIN");
  try {
    await c.query(fn);
    console.log("FUNCTION OK");
  } catch (e) {
    console.log("ERR:", e.message);
    // narrow: split the RETURN jsonb_build_object into a probe select
    const probe = fn
      .replace("CREATE OR REPLACE FUNCTION public.production_order_cost_detail(p_order_id uuid)\nRETURNS jsonb", "CREATE OR REPLACE FUNCTION public.tmp_probe_cost_detail(p_order_id uuid)\nRETURNS jsonb");
    try {
      await c.query(probe);
      console.log("PROBE FN OK -> error is outside the body?");
    } catch (e2) {
      console.log("PROBE ERR:", e2.message);
    }
  } finally {
    await c.query("ROLLBACK");
  }
  await c.end();
})().catch((e) => console.error("CONN", e.message));
