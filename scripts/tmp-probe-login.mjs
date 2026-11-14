import 'dotenv/config';
const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_ANON_KEY;
const url = process.env.VITE_SUPABASE_URL;
const tries = [
  { phone: '+967772217218', password: 'Super#2004' },
  { phone: '967772217218', password: 'Super#2004' },
  { email: 'mousa.mc13@gmail.com', password: 'Super#2004' },
];
for (const body of tries) {
  const r = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: key, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  console.log(JSON.stringify(body), '→', r.status, JSON.stringify(await r.json()).slice(0, 200));
}
