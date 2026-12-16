// Seeds the four platform administrators into the CLOUD project.
//
// Why not supabase/seeds/01_system/06_platform_admins.sql directly?
// It inserts fixed UUIDs, so on an instance where the same email already
// exists under a different id it fails with
//   duplicate key value violates unique constraint "users_email_partial_key".
// This script:
//   1. resolves each admin by lower(email) in auth.users,
//   2. creates the missing ones (auth.users + identities + profiles),
//   3. grants the platform role in platform_admins,
//   4. grants the store role in user_roles (needed by every RLS policy),
//   5. verifies every account is complete.
//
// Idempotent: re-running changes nothing on an already-correct instance.
import { readFileSync } from "node:fs";
import pg from "pg";

const env = Object.fromEntries(
  readFileSync(".env", "utf8")
    .split(/\r?\n/)
    .filter((l) => l && !l.startsWith("#") && l.includes("="))
    .map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
    }),
);

const migrationDbUrl = env.SUPABASE_MIGRATION_DB_URL || env.SUPABASE_DB_URL;
const expectedProjectRef = "lnpyovtnedqrmxtrojjs";
let migrationDbTarget;
try {
  migrationDbTarget = migrationDbUrl ? new URL(migrationDbUrl) : null;
} catch {
  migrationDbTarget = null;
}
if (
  !migrationDbTarget ||
  migrationDbTarget.hostname !== `db.${expectedProjectRef}.supabase.co` ||
  decodeURIComponent(migrationDbTarget.username) !== "postgres"
) {
  throw new Error(
    "Refusing to seed: set SUPABASE_MIGRATION_DB_URL to the direct database URL for the expected cloud project.",
  );
}

const ADMINS = [
  {
    email: "mousa.mc13@gmail.com",
    phone: "+967772217218",
    name: "موسى العواضي",
    role: "superadmin",
  },
  { email: "shoeabvv@gmail.com", phone: "+967772317950", name: "يونس العفيف", role: "superadmin" },
  {
    email: "emadfasill2001@gmail.com",
    phone: "+967784795104",
    name: "عماد الجماعي",
    role: "superadmin",
  },
  {
    email: "ahmedhetar15@gmail.com",
    phone: "+967779121636",
    name: "أحمد الهتار",
    role: "superadmin",
  },
];

// Same development password the seed file documents; only applied to accounts
// this script creates (existing accounts keep whatever they already have).
const PASSWORD = "Super#2004";

const client = new pg.Client({
  connectionString: migrationDbUrl,
  ssl: { rejectUnauthorized: false },
  connectionTimeoutMillis: 30000,
});

await client.connect();
try {
  await client.query("CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions");
  await client.query("BEGIN");

  for (const a of ADMINS) {
    const phoneDigits = a.phone.replace(/\D/g, "");

    // 1) find or create the auth user
    const found = await client.query(
      "SELECT id FROM auth.users WHERE lower(email) = lower($1) LIMIT 1",
      [a.email],
    );

    let userId;
    let action;
    if (found.rows.length) {
      userId = found.rows[0].id;
      action = "existing";
    } else {
      const ins = await client.query(
        `INSERT INTO auth.users (
           id, instance_id, aud, role, email, phone, encrypted_password,
           email_confirmed_at, phone_confirmed_at,
           raw_app_meta_data, raw_user_meta_data,
           confirmation_token, recovery_token, email_change, email_change_token_new,
           created_at, updated_at
         ) VALUES (
           gen_random_uuid(),
           '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
           $1, $2, extensions.crypt($3, extensions.gen_salt('bf')),
           now(), now(),
           jsonb_build_object('provider','email','providers',jsonb_build_array('email','phone')),
           jsonb_build_object('full_name', $4::text),
           '', '', '', '', now(), now()
         ) RETURNING id`,
        [a.email, phoneDigits, PASSWORD, a.name],
      );
      userId = ins.rows[0].id;
      action = "created";
    }

    // 2) email identity (GoTrue reads identities, not auth.users.email, on login)
    await client.query(
      `INSERT INTO auth.identities (id, user_id, provider_id, provider, identity_data, created_at, updated_at, last_sign_in_at)
       VALUES (gen_random_uuid(), $1::uuid, $2::text, 'email',
               jsonb_build_object('sub',$2::text,'email',$3::text,'email_verified',true,'phone_verified',true,'phone',$4::text),
               now(), now(), NULL)
       ON CONFLICT (provider, provider_id) DO UPDATE
         SET identity_data = EXCLUDED.identity_data, updated_at = now()`,
      [userId, userId, a.email, a.phone],
    );

    // 3) phone identity — must carry identity_data.phone or phone login fails
    await client.query(
      `INSERT INTO auth.identities (id, user_id, provider_id, provider, identity_data, created_at, updated_at, last_sign_in_at)
       VALUES (gen_random_uuid(), $1::uuid, $2::text, 'phone',
               jsonb_build_object('sub',$2::text,'email_verified',false,'phone_verified',true,'phone',$3::text),
               now(), now(), NULL)
       ON CONFLICT (provider, provider_id) DO UPDATE
         SET identity_data = EXCLUDED.identity_data, updated_at = now()`,
      [userId, userId, a.phone],
    );

    // 4) profile
    await client.query(
      `INSERT INTO public.profiles (id, full_name, phone, language, theme, is_active)
       VALUES ($1, $2, $3, 'ar', 'dark', true)
       ON CONFLICT (id) DO UPDATE
         SET full_name = EXCLUDED.full_name, phone = EXCLUDED.phone,
             is_active = true, updated_at = now()`,
      [userId, a.name, a.phone],
    );

    // 5) platform role
    await client.query(
      `INSERT INTO public.platform_admins (user_id, role, is_active, mfa_required)
       VALUES ($1, $2, true, false)
       ON CONFLICT (user_id) DO UPDATE
         SET role = EXCLUDED.role, is_active = true, mfa_required = false`,
      [userId, a.role],
    );

    // 6) store role — without it every RLS policy hides the whole app
    await client.query(
      `INSERT INTO public.user_roles (user_id, role)
       VALUES ($1, 'owner'::public.app_role)
       ON CONFLICT DO NOTHING`,
      [userId],
    );

    console.log(`${action.padEnd(8)} ${a.role.padEnd(11)} ${a.email}  (${userId})`);
  }

  await client.query("COMMIT");

  // ---- verification: every admin must exist in all of the tables above ----
  console.log("\n== verification ==");
  const v = await client.query(
    `SELECT u.email,
            pa.role AS platform_role, pa.is_active,
            p.full_name, (p.is_active) AS profile_active,
            EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = u.id AND r.role = 'owner') AS store_role,
            EXISTS (SELECT 1 FROM auth.identities i WHERE i.user_id = u.id AND i.provider = 'email') AS email_id,
            EXISTS (SELECT 1 FROM auth.identities i WHERE i.user_id = u.id AND i.provider = 'phone') AS phone_id,
            public.is_platform_superadmin(u.id) AS resolves_superadmin
       FROM public.platform_admins pa
       JOIN auth.users u ON u.id = pa.user_id
       LEFT JOIN public.profiles p ON p.id = u.id
      ORDER BY pa.role, u.email`,
  );
  console.table(v.rows);

  const bad = v.rows.filter(
    (r) =>
      !r.store_role ||
      !r.email_id ||
      !r.phone_id ||
      (r.platform_role === "support" && r.resolves_superadmin),
  );
  if (bad.length) {
    console.error("INCOMPLETE accounts:", bad.map((b) => b.email).join(", "));
    process.exitCode = 1;
  } else {
    console.log("All platform admins are complete.");
  }
} catch (e) {
  await client.query("ROLLBACK").catch(() => {});
  throw e;
} finally {
  await client.end();
}
