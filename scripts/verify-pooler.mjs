import pg from "pg";

const client = new pg.Client({
  host: "aws-0-ap-northeast-1.pooler.supabase.com",
  port: 6543,
  user: "postgres.kwzqvgdyadylwnvjghqn",
  password: process.env.SUPABASE_DB_PASSWORD,
  database: "postgres",
  ssl: { rejectUnauthorized: false },
  connectionTimeoutMillis: 8000,
});
try {
  await client.connect();
  const { rows } = await client.query(
    "select current_user, count(*)::int as fns from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'",
  );
  console.log("CONNECTED", rows[0]);
  await client.end();
} catch (err) {
  console.error("FAILED:", String(err?.message ?? err).slice(0, 200));
  process.exit(1);
}
