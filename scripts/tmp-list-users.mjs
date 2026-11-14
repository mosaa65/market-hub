import 'dotenv/config';
import pg from 'pg';
const c = new pg.Client({
  host: 'aws-0-eu-central-1.pooler.supabase.com',
  port: 5432,
  database: 'postgres',
  user: 'postgres.lnpyovtnedqrmxtrojjs',
  password: process.env.SUPABASE_DB_PASSWORD || 'Py4ZiOafmQgG6ieO',
  ssl: { rejectUnauthorized: false },
});
await c.connect();
const r = await c.query("select email, phone, email_confirmed_at is not null as confirmed from auth.users order by created_at desc limit 10");
console.log(r.rows);
await c.end();
