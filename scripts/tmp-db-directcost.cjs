const { Client } = require("pg");
const fs = require("fs");
const url = /SUPABASE_DB_URL=(.+)/.exec(fs.readFileSync(".env", "utf8"))[1].trim();

(async () => {
  const c = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const cat = await c.query(
    `select c.id::text, coalesce(c.name_ar, c.name) as label, a.code
       from public.expense_categories c join public.accounts a on a.id = c.account_id
      where c.is_active and a.code in ('5251','5252','5253') limit 1`,
  );
  const wh = await c.query("select id::text from public.warehouses where is_active limit 1");
  const user = await c.query("select id::text from auth.users limit 1");
  if (!cat.rows[0] || !wh.rows[0] || !user.rows[0]) {
    console.log("missing prerequisites", cat.rows, wh.rows, user.rows);
    return c.end();
  }
  console.log("cat:", cat.rows[0], "wh:", wh.rows[0].id);

  await c.query("BEGIN");
  try {
    const n = await c.query("select public.next_expense_reference() as n");
    const ins = await c.query(
      `INSERT INTO public.expense_entries
         (reference, entry_type, status, source_kind, payee_type, expense_date, posting_date,
          cost_center_id, warehouse_id, description, note, total_amount, line_count, currency,
          created_by, posted_by, posted_at)
       VALUES ($1, 'DIRECT'::public.expense_entry_type, 'POSTED'::public.expense_status,
               'MANUAL'::public.expense_source_kind, 'NONE'::public.expense_payee_type, $2::date, $3::date,
               $4::uuid, $5::uuid, $6, $7, $8::numeric, 1, 'YER',
               $9::uuid, $9::uuid, now())
       RETURNING id::text AS id, status::text, paid_amount`,
      [n.rows[0].n, "2026-11-30", "2026-11-30", null, wh.rows[0].id, "probe", null, "100", user.rows[0].id],
    );
    console.log("ENTRY OK:", ins.rows[0]);
    const line = await c.query(
      `INSERT INTO public.expense_lines
         (entry_id, line_no, category_id, description, quantity, unit_price, tax_rate, tax_amount, net_amount, gross_amount, cost_center_id)
       VALUES ($1::uuid, 1, $2::uuid, $3, 1, $4::numeric, 0, 0, $4::numeric, $4::numeric, $5::uuid)
       RETURNING id::text`,
      [ins.rows[0].id, cat.rows[0].id, "probe", "100", null],
    );
    console.log("LINE OK:", line.rows[0].id);
    const upd = await c.query(
      "UPDATE public.expense_entries SET paid_amount = $2::numeric WHERE id = $1::uuid RETURNING status::text, paid_amount",
      [ins.rows[0].id, "100"],
    );
    console.log("PAID OK:", upd.rows[0]);
    // vessel account resolution for a cashbox-less cash payment
    const vessel = await c.query("select public.payment_method_ledger_account('cash') as code");
    console.log("VESSEL:", vessel.rows[0]);
    const acc = await c.query(
      "select code, is_active, is_postable, account_type::text from public.accounts where code in ('2221','1101')",
    );
    console.log("ACCOUNTS:", acc.rows);
  } catch (e) {
    console.log("PROBE_ERR:", e.message);
  } finally {
    await c.query("ROLLBACK");
  }
  await c.end();
})().catch((e) => console.error("ERR", e.message));
