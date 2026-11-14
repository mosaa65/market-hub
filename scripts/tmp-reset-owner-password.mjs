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
const r = await c.query("update auth.users set phone = '+967772217218', phone_confirmed_at = now(), encrypted_password = crypt('Super#2004', gen_salt('bf')) where email = 'mousa.mc13@gmail.com' returning id, phone");
console.log('updated rows:', r.rowCount);
await c.end();
