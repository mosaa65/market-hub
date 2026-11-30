const { Client } = require("pg");

const URL =
  "postgresql://postgres.lnpyovtnedqrmxtrojjs:Py4ZiOafmQgG6ieO@aws-0-eu-central-1.pooler.supabase.com:5432/postgres";

(async () => {
  const c = new Client({ connectionString: URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const q = async (label, sql, params) => {
    try {
      const r = await c.query(sql, params);
      console.log(label, JSON.stringify(r.rows));
    } catch (e) {
      console.log(label, "ERR:", e.message);
    }
  };
  await q(
    "accounts 13xx/52xx:",
    `select code, name_ar, account_type::text, is_active, is_postable, costing_scope
       from public.accounts where code in ('1311','1312','1313','1314','1315','5251','5252','5253','5411','5911','5921') order by code`,
  );
  await q("orders:", `select order_number, status, material_cost, conversion_cost, total_cost, output_cost, abnormal_loss_cost, production_date, completed_at from public.production_orders order by created_at desc`);
  await q("materials:", `select production_order_id, count(*), sum(total_cost) from public.production_order_materials group by 1`);
  await q("outputs:", `select production_order_id, count(*), sum(allocated_cost) from public.production_order_outputs group by 1`);
  await q("allocations:", `select production_order_id, count(*), sum(amount), sum(case when journal_entry_id is null then 1 else 0 end) as no_je from public.production_order_cost_allocations group by 1`);
  await q(
    "production journals:",
    `select entry_number, entry_date, source_type, total_debit, total_credit, status, reverses_id is not null as is_rev from public.journal_entries where source_type like 'production%' order by created_at desc limit 30`,
  );
  await q(
    "WIP balance:",
    `select a.code, sum(l.debit) as debit, sum(l.credit) as credit, sum(l.debit-l.credit) as bal
       from public.journal_lines l join public.accounts a on a.id=l.account_id
      group by a.code order by a.code`,
  );
  await q(
    "journal balance check:",
    `select je.entry_number, je.source_type, sum(jl.debit) d, sum(jl.credit) c from public.journal_entries je join public.journal_lines jl on jl.entry_id=je.id group by 1,2 having round(sum(jl.debit),2) <> round(sum(jl.credit),2)`,
  );
  await q("expenses recent:", `select reference, status, total_amount, paid_amount, expense_date, posting_date, description from public.expense_entries order by created_at desc limit 12`);
  await q("expense lines recent:", `select e.reference, l.category_id, l.net_amount, l.gross_amount from public.expense_lines l join public.expense_entries e on e.id=l.entry_id order by l.created_at desc limit 10`);
  await q("stock movements production:", `select source_type, count(*), sum(total_cost) from public.stock_movements where source_type like 'production%' group by 1`);
  await c.end();
})().catch((e) => {
  console.error("ERR", e.message);
  process.exit(1);
});
