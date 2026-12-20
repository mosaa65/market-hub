import pkg from "pg";
const { Client } = pkg;
const c = new Client({ connectionString: process.env.TEST_DB_URL });
await c.connect();
try {
  await c.query("BEGIN");
  const m = await c.query("select pg_has_role(current_user,'supabase_admin','MEMBER') as is_member");
  console.log("is member of supabase_admin:", m.rows[0].is_member);
  await c.query("SET LOCAL ROLE supabase_admin");
  const who = await c.query("select current_user as u");
  console.log("after SET ROLE:", who.rows[0].u);
} catch (e) {
  console.log("err:", e.message);
} finally {
  await c.query("ROLLBACK").catch(() => { });
  await c.end();
}
