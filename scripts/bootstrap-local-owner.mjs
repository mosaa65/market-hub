import { readFile } from "node:fs/promises";
import pg from "pg";

const inputFile = process.env.SUPABASE_BOOTSTRAP_INPUT_FILE;
const privateInput = inputFile ? JSON.parse(await readFile(inputFile, "utf8")) : {};
const apiUrl = privateInput.apiUrl || process.env.SUPABASE_BOOTSTRAP_URL;
const supabaseTarget = privateInput.supabaseTarget || process.env.SUPABASE_TARGET;
const secretKey = privateInput.secretKey || process.env.SUPABASE_BOOTSTRAP_SECRET_KEY;
const databasePassword = privateInput.databasePassword || process.env.SUPABASE_BOOTSTRAP_DB_PASSWORD;
const databaseUrl = privateInput.databaseUrl || process.env.SUPABASE_BOOTSTRAP_DATABASE_URL ||
  "postgresql://postgres@127.0.0.1:5433/postgres?sslmode=disable";
const email = (privateInput.email || process.env.SUPABASE_BOOTSTRAP_OWNER_EMAIL)?.trim().toLowerCase();
const fullName = (privateInput.fullName || process.env.SUPABASE_BOOTSTRAP_OWNER_NAME)?.trim();
const password = privateInput.password || process.env.SUPABASE_BOOTSTRAP_OWNER_PASSWORD;

if (!secretKey || !databasePassword) throw new Error("Local owner bootstrap requires private stack credentials.");
const databaseAddress = new URL(databaseUrl);
const hostMode = supabaseTarget === "docker" && apiUrl === "http://localhost:8000" &&
  databaseAddress.hostname === "127.0.0.1" && databaseAddress.port === "5433";
const composeMode = apiUrl === "http://api-gw:8000" && supabaseTarget === "docker" &&
  databaseAddress.hostname === "supabase-db" && databaseAddress.port === "5432";
if ((!hostMode && !composeMode) || databaseAddress.username !== "postgres" ||
  databaseAddress.pathname !== "/postgres" || databaseAddress.searchParams.get("sslmode") !== "disable") {
  throw new Error("Refusing owner bootstrap: the selected database is not the isolated local Supabase stack.");
}
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
  throw new Error("Enter a valid owner email address.");
}
if (!fullName || fullName.length < 2 || fullName.length > 120) {
  throw new Error("Enter the owner's name (2 to 120 characters).");
}
if (!password || password.length < 16 || password.length > 128) {
  throw new Error("The owner password must be 16 to 128 characters.");
}

const { Client } = pg;
const database = new Client({
  connectionString: databaseUrl,
  password: databasePassword,
  connectionTimeoutMillis: 10000,
  ssl: false,
});
await database.connect();
let createdUserId;
try {
  const state = await database.query(`
    SELECT
      (SELECT count(*)::int FROM public.profiles p
       WHERE NOT EXISTS (SELECT 1 FROM public.platform_admins pa WHERE pa.user_id = p.id)) AS customer_profiles,
      (SELECT count(*)::int FROM public.user_roles r
       WHERE NOT EXISTS (SELECT 1 FROM public.platform_admins pa WHERE pa.user_id = r.user_id)) AS customer_roles
  `);
  if (state.rows[0]?.customer_profiles !== 0 || state.rows[0]?.customer_roles !== 0) {
    throw new Error("First-owner bootstrap is allowed only before any customer profile or role exists.");
  }

  const response = await fetch(`${apiUrl}/auth/v1/admin/users`, {
    method: "POST",
    headers: {
      apikey: secretKey,
      Authorization: `Bearer ${secretKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: fullName },
    }),
  });
  const authResult = await response.json().catch(() => ({}));
  if (!response.ok || !authResult.id) {
    const detail = authResult.msg || authResult.message || `HTTP ${response.status}`;
    throw new Error(`Supabase Auth could not create the owner account: ${detail}`);
  }
  createdUserId = authResult.id;

  await database.query("BEGIN");
  const profile = await database.query(
    "SELECT id FROM public.profiles WHERE id = $1::uuid AND is_active = true",
    [createdUserId],
  );
  const roles = await database.query(`
    SELECT count(*)::int AS count
    FROM public.user_roles r
    WHERE NOT EXISTS (SELECT 1 FROM public.platform_admins pa WHERE pa.user_id = r.user_id)
  `);
  if (profile.rowCount !== 1 || roles.rows[0]?.count !== 0) {
    throw new Error("The new Auth account did not produce the expected clean profile state.");
  }
  await database.query(
    "INSERT INTO public.user_roles (user_id, role) VALUES ($1::uuid, 'owner'::public.app_role)",
    [createdUserId],
  );
  await database.query("COMMIT");
  console.log(`Initial store owner created: ${email} (${createdUserId}).`);
} catch (error) {
  try {
    await database.query("ROLLBACK");
  } catch {
    // Keep the original bootstrap failure as the actionable error.
  }
  if (createdUserId) {
    console.error(
      `Auth user ${createdUserId} may exist without an owner role; inspect it before retrying.`,
    );
  }
  throw error;
} finally {
  await database.end();
}
