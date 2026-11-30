import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { NotFoundError } from "../../../core/errors/domain-error";

@Injectable()
export class IdentityRepository {
  async hasRole(tx: PoolClient, userId: string, role: string): Promise<boolean> {
    const { rows } = await tx.query<{ has_role: boolean }>(
      "SELECT public.has_role($1::uuid, $2::public.app_role) AS has_role",
      [userId, role],
    );
    return rows[0]?.has_role === true;
  }

  async isPlatformSuperadmin(tx: PoolClient, userId: string): Promise<boolean> {
    const { rows } = await tx.query<{ is_platform_superadmin: boolean }>(
      "SELECT public.is_platform_superadmin($1::uuid) AS is_platform_superadmin",
      [userId],
    );
    return rows[0]?.is_platform_superadmin === true;
  }

  async isPlatformAdminUser(tx: PoolClient, userId: string): Promise<boolean> {
    const { rows } = await tx.query<{ is_platform_admin: boolean }>(
      "SELECT EXISTS(SELECT 1 FROM public.platform_admins WHERE user_id = $1::uuid) AS is_platform_admin",
      [userId],
    );
    return rows[0]?.is_platform_admin === true;
  }

  async isProfileActive(tx: PoolClient, userId: string): Promise<boolean> {
    const { rows } = await tx.query<{ is_active: boolean }>(
      "SELECT is_active FROM public.profiles WHERE id = $1::uuid",
      [userId],
    );
    return rows[0]?.is_active === true;
  }

  async countStoreUsers(tx: PoolClient): Promise<number> {
    const { rows } = await tx.query<{ user_count: string }>(
      "SELECT count(*)::text AS user_count FROM public.user_roles",
    );
    return Number(rows[0]?.user_count ?? 0);
  }

  async getUserLimit(tx: PoolClient): Promise<number | null> {
    const { rows } = await tx.query<{ max_users: number | null }>(
      `SELECT pp.max_users
         FROM public.tenant_subscriptions ts
         LEFT JOIN public.platform_plans pp ON pp.id = ts.plan_id
        WHERE ts.tenant_id = 'default'
        LIMIT 1`,
    );
    const maxUsers = Number(rows[0]?.max_users);
    return Number.isFinite(maxUsers) && maxUsers > 0 ? maxUsers : null;
  }

  async createStoreUserProfile(
    tx: PoolClient,
    input: { userId: string; fullName: string; phone: string | null; language: "ar" | "en" },
  ): Promise<void> {
    await tx.query(
      `INSERT INTO public.profiles (id, full_name, phone, language, is_active)
       VALUES ($1::uuid, $2, $3, $4, true)
       ON CONFLICT (id) DO UPDATE SET
         full_name = EXCLUDED.full_name,
         phone = EXCLUDED.phone,
         language = EXCLUDED.language,
         is_active = true`,
      [input.userId, input.fullName, input.phone, input.language],
    );
  }

  async assignStoreRole(tx: PoolClient, userId: string, role: string): Promise<void> {
    await tx.query(
      "INSERT INTO public.user_roles (user_id, role) VALUES ($1::uuid, $2::public.app_role)",
      [userId, role],
    );
  }

  async otherActiveOwnerExists(tx: PoolClient, targetUserId: string): Promise<boolean> {
    const { rows } = await tx.query<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1
           FROM public.user_roles ur
           JOIN public.profiles p ON p.id = ur.user_id
          WHERE ur.role = 'owner'::public.app_role
            AND p.is_active
            AND ur.user_id <> $1::uuid
       ) AS exists`,
      [targetUserId],
    );
    return rows[0]?.exists === true;
  }

  async targetHasOwnerRole(tx: PoolClient, targetUserId: string): Promise<boolean> {
    const { rows } = await tx.query<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM public.user_roles WHERE user_id = $1::uuid AND role = 'owner'::public.app_role
       ) AS exists`,
      [targetUserId],
    );
    return rows[0]?.exists === true;
  }

  async updateProfileActive(
    tx: PoolClient,
    targetUserId: string,
    isActive: boolean,
  ): Promise<void> {
    const { rowCount } = await tx.query(
      "UPDATE public.profiles SET is_active = $2::boolean WHERE id = $1::uuid",
      [targetUserId, isActive],
    );
    if (rowCount === 0) throw new NotFoundError("profile", targetUserId);
  }

  async lockActiveOwnerStatus(tx: PoolClient): Promise<void> {
    await tx.query("SELECT pg_advisory_xact_lock(9915, hashtext('active-owner-status'))");
  }
}
