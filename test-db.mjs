import pg from "pg";
const url = process.env.SUPABASE_DB_URL;
const client = new pg.Client({
  connectionString: url,
  ssl: { rejectUnauthorized: false },
});
try {
  await client.connect();
  const res = await client.query("select count(*)::int as users from auth.users");
  console.log("POOLER_OK users =", res.rows[0].users);
} catch (e) {
  console.error("POOLER_FAIL:", e.code || "", e.message);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => { });

+}
