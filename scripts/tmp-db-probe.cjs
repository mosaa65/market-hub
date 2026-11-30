const { Client } = require("pg");

const URL =
  "postgresql://postgres.lnpyovtnedqrmxtrojjs:Py4ZiOafmQgG6ieO@aws-0-eu-central-1.pooler.supabase.com:5432/postgres";
const NNP = "postgres.lnpyovtnedqrmxtrojjs";
const HEAP = "root.c925aa3f-a8f5-4f3c";

(async () => {
  const c = new Client({ connectionString: URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  // 1) source of error: find functions referencing expense_entries...entry_number
  const src = await c.query(
    `select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and pg_get_functiondef(p.oid) ilike '%expense_entries%entry_number%'`,
  );
  console.log("FN_SRC:", src.rows.map((r) => r.proname).join(","));

  const domains = await c.query(
    "select domain_name from information_schema.domains where domain_schema='auth' limit 3",
  );
  console.log("DOMAINS:", domains.rows);

  // 2) create a temp public function that mimics production_order_cost_detail body pieces
  try {
    await c.query(`CREATE OR REPLACE FUNCTION public.tmp_probe_prod(p_oid uuid) RETURNS jsonb
      LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
      DECLARE v_order public.production_orders%ROWTYPE; v_uid uuid := current_setting('request.jwt.claim.sub', true)::uuid;
      BEGIN
        SELECT * INTO v_order FROM public.production_orders WHERE id = p_oid;
        RETURN jsonb_build_object('id', v_order.id, 'n', v_order.order_number);
      END $fn$;`);
    const left = await c.query(
      "select id::text from public.production_orders --10",
    );
    console.log("ORDERS:", left.rows);
    const r = await c.query(`select public.tmp_probe_prod($1::uuid) as x`, [left.rows[0]?.id ?? null]);
    console.log("PROBE:", r.rows[0].x);
    // detail
    const d = await c.query(`select public.production_order_cost_detail($1::uuid) as x`, [left.rows[0]?.id ?? null]);
    const x = d.rows[0].x;
    console.log("DETAIL KEYS:", Object.keys(x || {}));
    console.log("materials:", (x?.materials || []).length, "cost_sources:", (x?.cost_sources || []).length, "outputs:", (x?.outputs || []).length, "journals:", (x?.journals || []).length);
    console.log("summary:", x?.summary);
  } catch (e) {
    console.log("PROBE_ERR:", e.message);
  } finally {
    await c.query("DROP FUNCTION IF EXISTS public.tmp_probe_prod(uuid)").catch(() => { });
  }
  await c.end();
})().catch((e) => {
  console.error("ERR", e.message);
  process.exit(1);
});
