const { Client } = require("pg");

const URL =
  "postgresql://postgres.lnpyovtnedqrmxtrojjs:Py4ZiOafmQgG6ieO@aws-0-eu-central-1.pooler.supabase.com:5432/postgres";

(async () => {
  const c = new Client({ connectionString: URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  // find an eligible MANUFACTURING category + account code
  const cat = await c.query(
    `select c.id::text, coalesce(c.name_ar, c.name) as label, a.code, a.costing_scope
       from public.expense_categories c join public.accounts a on a.id = c.account_id
      where c.is_active and a.code in ('5251','5252','5253') limit 5`,
  );
  console.log("CATS:", cat.rows);
  const wh = await c.query("select id::text, name from public.warehouses where is_active limit 2");
  console.log("WH:", wh.rows);
  if (!cat.rows[0] || !wh.rows[0]) return c.end();

  await c.query("BEGIN");
  try {
    const n = await c.query("select public.next_expense_reference() as n");
    console.log("NEXT:", n.rows[0].n);
    const ins = await c.query(
      `INSERT INTO public.expense_entries
         (reference, entry_type, status, source_kind, expense_date, posting_date, cost_center_id, warehouse_id, description, note, total_amount, line_count, currency, created_by)
       VALUES ($1, 'DIRECT', 'POSTED', 'MANUAL', $2::date, $3::date, $4::uuid, $5::uuid, $6, $7, $8::numeric, 1, 'YER', $9::uuid)
       RETURNING id::text AS id`,
      [n.rows[0].n, "2026-11-30", "2026-11-30", null, wh.rows[0].id, "probe", null, "100", null],
    );
    console.log("ENTRY OK:", ins.rows[0].id);
    const line = await c.query(
      `INSERT INTO public.expense_lines
         (entry_id, line_no, category_id, description, quantity, unit_price, tax_rate, tax_amount, net_amount, gross_amount, cost_center_id)
       VALUES ($1::uuid, 1, $2::uuid, $3, 1, $4::numeric, 0, 0, $4::numeric, $4::numeric, $5::uuid)
       RETURNING id::text AS id`,
      [ins.rows[0].id, cat.rows[0].id, "probe", "100", null],
    );
    console.log("LINE OK:", line.rows[0].id);
  } catch (e) {
    console.log("PROBE_ERR:", e.message);
  } finally {
    await c.query("ROLLBACK");
  }
  await c.end();
})().catch((e) => {
  console.error("ERR", e.message);
  process.exit(1);
});
