import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { createHash, randomBytes } from "node:crypto";
import type { PoolClient } from "pg";
import { PgService } from "../../../core/database/pg.service";
import { ServerSession } from "../../../core/auth/session-context";
import { AuthorizationError, ValidationError } from "../../../core/errors/domain-error";
import { IdentityRepository } from "../../identity/infrastructure/identity.repository";
import { SaveOAuthAppConfigDto, UpdateDriveScheduleDto } from "../dto/google-drive-backup.dto";
import { GoogleDriveApiClient, GoogleDriveFileItem } from "./google-drive-api.client";
import {
  BACKUP_ENGINE_VERSION,
  BACKUP_SCHEMA_VERSION,
  BackupCategorySummary,
  SERVER_KEY_VERSION,
  decryptBackupPackage,
  decryptSecretText,
  encryptBackupPackage,
  encryptSecretText,
  signOAuthState,
  verifyOAuthState,
} from "./google-drive-crypto";
import {
  DriveScheduleFrequency,
  evaluateDriveSchedule,
  validateTimeZone,
} from "./google-drive-schedule";
import { DatabaseSnapshotService } from "./database-snapshot.service";

interface DriveConfigRow {
  id: string;
  user_id: string;
  user_email: string | null;
  google_account_id: string | null;
  google_email: string | null;
  google_name: string | null;
  google_avatar_url: string | null;
  refresh_token_encrypted: string | null;
  drive_folder_id: string | null;
  drive_folder_name: string;
  enabled: boolean;
  frequency: DriveScheduleFrequency;
  execution_time: string;
  timezone: string;
  weekly_day: number;
  retention_count: "all" | "30" | "15" | "7";
  last_backup_at: string | null;
  last_backup_status: "success" | "failed" | "in_progress" | null;
  last_backup_file_name: string | null;
  last_backup_file_id: string | null;
  last_backup_size_bytes: number | null;
  last_error: string | null;
  next_run_at: string | null;
  last_scheduled_slot: string | null;
  connected_at: string | null;
}

interface OAuthCredentials {
  clientId: string;
  clientSecret: string | null;
  redirectUriOverride?: string | null;
  source: "env" | "database";
}

export interface DriveBackupInspectionResult {
  file: GoogleDriveFileItem;
  metadata: {
    backupId: string;
    createdAt: string;
    createdByEmail?: string;
    schemaVersion: string;
    engineVersion: string;
    checksumSha256: string;
    tablesCount: number;
  };
  categoryStats: BackupCategorySummary;
  warnings: string[];
}

const GOOGLE_CLIENT_ID_PATTERN = /^[0-9]+-[a-z0-9_-]+\.apps\.googleusercontent\.com$/i;

function normalizeGoogleClientId(raw?: string | null): string | null {
  if (!raw) return null;
  let cleaned = raw.trim();
  cleaned = cleaned.replace(/^(?:VITE_)?GOOGLE_DRIVE_CLIENT_ID\s*=\s*/i, "").trim();
  cleaned = cleaned.replace(/^["`']+|["`']+$/g, "").replace(/\s+/g, "");
  return GOOGLE_CLIENT_ID_PATTERN.test(cleaned) ? cleaned : null;
}

function normalizeGoogleClientSecret(raw?: string | null): string | null {
  if (!raw) return null;
  let cleaned = raw.trim();
  cleaned = cleaned.replace(/^GOOGLE_DRIVE_CLIENT_SECRET\s*=\s*/i, "").trim();
  cleaned = cleaned.replace(/^["`']+|["`']+$/g, "").trim();
  if (!cleaned) return null;
  // Guard against Firebase API keys, App IDs, or OAuth Client IDs pasted into CLIENT_SECRET by mistake.
  if (
    cleaned.startsWith("AIza") ||
    /^1:[0-9]+:web:/i.test(cleaned) ||
    GOOGLE_CLIENT_ID_PATTERN.test(cleaned)
  ) {
    return null;
  }
  return cleaned;
}

const SCHEDULER_POLL_MS = 60_000;
const DRIVE_LOCK_NAMESPACE = 84210;

@Injectable()
export class GoogleDriveBackupService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(GoogleDriveBackupService.name);
  private schedulerTimer: NodeJS.Timeout | null = null;
  private schedulerTickBusy = false;
  private schemaVerified = false;
  private readonly activeUserBackups = new Set<string>();

  constructor(
    private readonly pg: PgService,
    private readonly identityRepo: IdentityRepository,
    private readonly driveApi: GoogleDriveApiClient,
    private readonly snapshotService: DatabaseSnapshotService,
  ) {}

  onModuleInit(): void {
    if (process.env.VERCEL || process.env.DISABLE_GDRIVE_BACKUP_SCHEDULER === "true") {
      return;
    }
    this.schedulerTimer = setInterval(() => {
      void this.runDueScheduledBackups().catch((err) => {
        this.logger.warn(
          `Google Drive scheduled tick error: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
    }, SCHEDULER_POLL_MS);
    this.schedulerTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.schedulerTimer) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
  }

  private async ensureSchemaReady(): Promise<void> {
    if (this.schemaVerified) return;
    const client = await this.pg.connect();
    try {
      const { rows } = await client.query<{ exists: boolean }>(
        "SELECT to_regclass('public.google_drive_backup_configs') IS NOT NULL AS exists",
      );
      if (rows[0]?.exists) {
        await client
          .query(
            "ALTER TABLE public.google_drive_oauth_app_settings ALTER COLUMN client_secret_encrypted DROP NOT NULL",
          )
          .catch(() => undefined);
        this.schemaVerified = true;
        return;
      }
      await client.query(`
        BEGIN;
        ALTER TABLE public.backup_logs DROP CONSTRAINT IF EXISTS backup_logs_action_type_check;
        ALTER TABLE public.backup_logs ADD CONSTRAINT backup_logs_action_type_check CHECK (
          action_type = ANY (ARRAY['manual_local'::text,'manual_cloud'::text,'auto_scheduled'::text,'pre_restore_safety'::text,'google_drive_manual'::text,'google_drive_scheduled'::text,'google_drive_restore'::text])
        );
        ALTER TABLE public.backup_logs DROP CONSTRAINT IF EXISTS backup_logs_storage_type_check;
        ALTER TABLE public.backup_logs ADD CONSTRAINT backup_logs_storage_type_check CHECK (
          storage_type = ANY (ARRAY['local'::text,'cloud'::text,'both'::text,'google_drive'::text])
        );
        CREATE TABLE IF NOT EXISTS public.google_drive_oauth_app_settings (
          id smallint PRIMARY KEY DEFAULT 1,
          client_id text NOT NULL,
          client_secret_encrypted text,
          redirect_uri_override text,
          updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
          created_at timestamp with time zone NOT NULL DEFAULT now(),
          updated_at timestamp with time zone NOT NULL DEFAULT now(),
          CONSTRAINT google_drive_oauth_app_settings_singleton CHECK (id = 1)
        );
        CREATE TABLE IF NOT EXISTS public.google_drive_backup_configs (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          user_id uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
          user_email text,
          google_account_id text,
          google_email text,
          google_name text,
          google_avatar_url text,
          refresh_token_encrypted text,
          drive_folder_id text,
          drive_folder_name text NOT NULL DEFAULT 'Vortex ERP Backups',
          enabled boolean NOT NULL DEFAULT false,
          frequency text NOT NULL DEFAULT 'daily',
          execution_time text NOT NULL DEFAULT '00:00',
          timezone text NOT NULL DEFAULT 'Asia/Aden',
          weekly_day smallint NOT NULL DEFAULT 0,
          retention_count text NOT NULL DEFAULT 'all',
          last_backup_at timestamp with time zone,
          last_backup_status text,
          last_backup_file_name text,
          last_backup_file_id text,
          last_backup_size_bytes bigint,
          last_error text,
          next_run_at timestamp with time zone,
          last_scheduled_slot text,
          connected_at timestamp with time zone,
          created_at timestamp with time zone NOT NULL DEFAULT now(),
          updated_at timestamp with time zone NOT NULL DEFAULT now()
        );
        COMMIT;
      `);
      this.schemaVerified = true;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      this.logger.warn(
        `Could not auto-bootstrap Google Drive backup tables: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    } finally {
      client.release();
    }
  }

  private async assertAuthorizedUser(
    session: ServerSession,
    options: { ownerOrAdminOnly?: boolean } = {},
  ): Promise<{ userId: string; email?: string; isOwnerOrAdmin: boolean }> {
    if (!session?.userId) {
      throw new AuthorizationError("المصادقة مطلوبة لإدارة النسخ الاحتياطي على Google Drive");
    }

    const client = await this.pg.connect();
    try {
      const active = await this.identityRepo.isProfileActive(client, session.userId);
      if (!active) {
        throw new AuthorizationError("الحساب غير نشط.");
      }

      const [isPlatformAdmin, isOwner, isManager] = await Promise.all([
        this.identityRepo.isPlatformAdminUser(client, session.userId),
        this.identityRepo.hasRole(client, session.userId, "owner"),
        this.identityRepo.hasRole(client, session.userId, "manager"),
      ]);

      const claimsRole = String(
        (session.claims?.app_metadata as Record<string, unknown> | undefined)?.role ||
          session.role ||
          "",
      );
      const isOwnerOrAdmin = isPlatformAdmin || isOwner || claimsRole === "owner";
      const canManageBackups = isOwnerOrAdmin || isManager || claimsRole === "manager";

      if (options.ownerOrAdminOnly && !isOwnerOrAdmin) {
        throw new AuthorizationError(
          "صلاحية المالك أو مسؤول المنصة مطلوبة لتعديل إعدادات تطبيق Google OAuth.",
        );
      }
      if (!canManageBackups) {
        throw new AuthorizationError(
          "حقوق المالك أو المدير مطلوبة لإدارة النسخ الاحتياطي والاستعادة.",
        );
      }

      const email = typeof session.claims?.email === "string" ? session.claims.email : undefined;
      return { userId: session.userId, email, isOwnerOrAdmin };
    } finally {
      client.release();
    }
  }

  private async resolveOAuthCredentials(): Promise<OAuthCredentials | null> {
    const rawEnvClientId =
      process.env.GOOGLE_DRIVE_CLIENT_ID?.trim() ||
      process.env.VITE_GOOGLE_DRIVE_CLIENT_ID?.trim();
    const envClientId = normalizeGoogleClientId(rawEnvClientId);
    if (rawEnvClientId && !envClientId) {
      this.logger.warn(
        "Ignoring malformed GOOGLE_DRIVE_CLIENT_ID / VITE_GOOGLE_DRIVE_CLIENT_ID env var (expected *.apps.googleusercontent.com).",
      );
    }

    const rawEnvSecret = process.env.GOOGLE_DRIVE_CLIENT_SECRET?.trim();
    const envClientSecret = normalizeGoogleClientSecret(rawEnvSecret);
    if (rawEnvSecret && !envClientSecret) {
      this.logger.warn(
        "Ignoring invalid GOOGLE_DRIVE_CLIENT_SECRET env var (looks like an API key, App ID, or Client ID).",
      );
    }

    const envRedirect = process.env.GOOGLE_DRIVE_REDIRECT_URI?.trim() || null;

    if (envClientId) {
      return {
        clientId: envClientId,
        clientSecret: envClientSecret,
        redirectUriOverride: envRedirect,
        source: "env",
      };
    }

    const client = await this.pg.connect();
    try {
      const { rows } = await client.query<{
        client_id: string;
        client_secret_encrypted: string | null;
        redirect_uri_override: string | null;
      }>(
        `SELECT client_id, client_secret_encrypted, redirect_uri_override
           FROM public.google_drive_oauth_app_settings
          WHERE id = 1`,
      );
      const row = rows[0];
      const dbClientId = normalizeGoogleClientId(row?.client_id);
      if (!dbClientId) {
        return null;
      }
      const decryptedSecret = row?.client_secret_encrypted
        ? decryptSecretText(row.client_secret_encrypted)
        : null;
      return {
        clientId: dbClientId,
        clientSecret: normalizeGoogleClientSecret(decryptedSecret),
        redirectUriOverride: row?.redirect_uri_override?.trim() || null,
        source: "database",
      };
    } catch {
      return null;
    } finally {
      client.release();
    }
  }

  private computeRedirectUri(origin: string, creds?: OAuthCredentials | null): string {
    if (creds?.redirectUriOverride && creds.redirectUriOverride.trim()) {
      return creds.redirectUriOverride.trim();
    }
    if (process.env.GOOGLE_DRIVE_REDIRECT_URI?.trim()) {
      return process.env.GOOGLE_DRIVE_REDIRECT_URI.trim();
    }
    const cleanOrigin = origin.replace(/\/$/, "");
    return `${cleanOrigin}/api/backups/google-drive/oauth/callback`;
  }

  private maskClientId(clientId?: string): string | null {
    if (!clientId) return null;
    if (clientId.length <= 14) return `${clientId.slice(0, 4)}***`;
    return `${clientId.slice(0, 10)}…${clientId.slice(-16)}`;
  }

  private async getUserConfigRow(
    client: PoolClient,
    userId: string,
  ): Promise<DriveConfigRow | null> {
    const { rows } = await client.query<DriveConfigRow>(
      `SELECT * FROM public.google_drive_backup_configs WHERE user_id = $1::uuid`,
      [userId],
    );
    return rows[0] ?? null;
  }

  async getStatus(session: ServerSession, requestOrigin: string, directAccessToken?: string) {
    await this.ensureSchemaReady();
    const { userId, isOwnerOrAdmin } = await this.assertAuthorizedUser(session);
    const creds = await this.resolveOAuthCredentials();
    const redirectUri = this.computeRedirectUri(requestOrigin, creds);

    const client = await this.pg.connect();
    try {
      const config = await this.getUserConfigRow(client, userId);
      const { rows: logRows } = await client.query<{
        id: string;
        actor_name: string;
        action_type: string;
        storage_type: string;
        status: string;
        file_name: string;
        file_size_bytes: number;
        metadata: Record<string, unknown> | null;
        error_message: string | null;
        created_at: string;
      }>(
        `SELECT id, actor_name, action_type, storage_type, status, file_name,
                file_size_bytes::bigint, metadata, error_message, created_at
           FROM public.backup_logs
          WHERE storage_type = 'google_drive'
             OR action_type IN ('google_drive_manual', 'google_drive_scheduled', 'google_drive_restore', 'pre_restore_safety')
          ORDER BY created_at DESC
          LIMIT 30`,
      );

      const connected = Boolean(
        (config?.refresh_token_encrypted || directAccessToken) && config?.google_email,
      );
      const schedule = {
        enabled: Boolean(config?.enabled && connected),
        frequency: (config?.frequency ?? "daily") as DriveScheduleFrequency,
        executionTime: config?.execution_time ?? "00:00",
        timezone: config?.timezone ?? "Asia/Aden",
        weeklyDay: Number(config?.weekly_day ?? 0),
        retentionCount: (config?.retention_count ?? "all") as "all" | "30" | "15" | "7",
        folderName: config?.drive_folder_name ?? "Vortex ERP Backups",
        lastBackupAt: config?.last_backup_at ?? null,
        lastBackupStatus: config?.last_backup_status ?? null,
        lastBackupFileName: config?.last_backup_file_name ?? null,
        lastBackupFileId: config?.last_backup_file_id ?? null,
        lastBackupSizeBytes: config?.last_backup_size_bytes
          ? Number(config.last_backup_size_bytes)
          : null,
        lastError: config?.last_error ?? null,
        nextRunAt: config?.next_run_at ?? null,
      };

      return {
        oauthConfigured: Boolean(creds?.clientId && creds?.clientSecret),
        oauthClientId: creds?.clientId ?? null,
        hasClientSecret: Boolean(creds?.clientSecret),
        oauthSource: creds?.source ?? "none",
        oauthClientIdMasked: this.maskClientId(creds?.clientId),
        redirectUri,
        canConfigureOAuthApp: isOwnerOrAdmin,
        connected,
        account: connected
          ? {
              email: config!.google_email!,
              name: config!.google_name || config!.google_email!,
              avatarUrl: config!.google_avatar_url,
              connectedAt: config!.connected_at,
              folderId: config!.drive_folder_id,
              folderName: config!.drive_folder_name,
            }
          : null,
        schedule,
        logs: logRows.map((l) => ({
          ...l,
          file_size_bytes: Number(l.file_size_bytes ?? 0),
        })),
      };
    } finally {
      client.release();
    }
  }

  async saveOAuthAppConfig(session: ServerSession, dto: SaveOAuthAppConfigDto) {
    await this.ensureSchemaReady();
    const { userId } = await this.assertAuthorizedUser(session, { ownerOrAdminOnly: true });
    const secretTrimmed = dto.clientSecret?.trim() || "";
    const encryptedSecret = secretTrimmed ? encryptSecretText(secretTrimmed) : null;
    const redirectOverride = dto.redirectUriOverride?.trim() || null;

    const client = await this.pg.connect();
    try {
      await client.query(
        `INSERT INTO public.google_drive_oauth_app_settings
           (id, client_id, client_secret_encrypted, redirect_uri_override, updated_by, updated_at)
         VALUES (1, $1, $2, $3, $4::uuid, now())
         ON CONFLICT (id) DO UPDATE SET
           client_id = EXCLUDED.client_id,
           client_secret_encrypted = EXCLUDED.client_secret_encrypted,
           redirect_uri_override = EXCLUDED.redirect_uri_override,
           updated_by = EXCLUDED.updated_by,
           updated_at = now()`,
        [dto.clientId, encryptedSecret, redirectOverride, userId],
      );
      return {
        saved: true,
        oauthClientIdMasked: this.maskClientId(dto.clientId),
      };
    } finally {
      client.release();
    }
  }

  async startOAuthFlow(session: ServerSession, origin: string) {
    await this.ensureSchemaReady();
    const { userId } = await this.assertAuthorizedUser(session);
    const creds = await this.resolveOAuthCredentials();
    if (!creds || !creds.clientSecret) {
      throw new ValidationError(
        "لم يتم إعداد السر الخاص بتطبيق Google OAuth بعد. أضف GOOGLE_DRIVE_CLIENT_SECRET أو استخدم الربط المباشر عبر المتصفح.",
      );
    }

    const redirectUri = this.computeRedirectUri(origin, creds);
    const state = signOAuthState({
      userId,
      origin,
      redirectUri,
      nonce: randomBytes(12).toString("hex"),
      exp: Date.now() + 10 * 60 * 1000,
    });

    const authUrl = this.driveApi.buildAuthUrl({
      clientId: creds.clientId,
      redirectUri,
      state,
    });

    return { authUrl, redirectUri };
  }

  async handleOAuthCallback(params: {
    code?: string;
    state?: string;
    error?: string;
    fallbackOrigin: string;
  }): Promise<{ ok: boolean; origin: string; email?: string; errorMessage?: string }> {
    await this.ensureSchemaReady();

    if (params.error) {
      let origin = params.fallbackOrigin;
      if (params.state) {
        try {
          origin = verifyOAuthState(params.state).origin || origin;
        } catch {
          // ignore
        }
      }
      return {
        ok: false,
        origin,
        errorMessage:
          params.error === "access_denied"
            ? "تم إلغاء منح الصلاحية من قِبل المستخدم."
            : `خطأ تفويض Google: ${params.error}`,
      };
    }

    if (!params.code || !params.state) {
      return {
        ok: false,
        origin: params.fallbackOrigin,
        errorMessage: "معطيات الاستجابة من Google غير مكتملة.",
      };
    }

    let statePayload;
    try {
      statePayload = verifyOAuthState(params.state);
    } catch (err) {
      return {
        ok: false,
        origin: params.fallbackOrigin,
        errorMessage: err instanceof Error ? err.message : "جلسة الربط غير صالحة.",
      };
    }

    const creds = await this.resolveOAuthCredentials();
    if (!creds || !creds.clientSecret) {
      return {
        ok: false,
        origin: statePayload.origin || params.fallbackOrigin,
        errorMessage: "إعدادات Google OAuth غير مكتملة على الخادم.",
      };
    }

    const origin = statePayload.origin || params.fallbackOrigin;
    const redirectUri = statePayload.redirectUri || this.computeRedirectUri(origin, creds);

    const tokens = await this.driveApi.exchangeCodeForTokens({
      code: params.code,
      clientId: creds.clientId,
      clientSecret: creds.clientSecret,
      redirectUri,
    });

    const profile = await this.driveApi.getUserProfile(tokens.accessToken);
    const client = await this.pg.connect();
    try {
      const existing = await this.getUserConfigRow(client, statePayload.userId);
      const refreshTokenToStore = tokens.refreshToken
        ? encryptSecretText(tokens.refreshToken)
        : existing?.refresh_token_encrypted;

      if (!refreshTokenToStore) {
        throw new Error(
          "لم تُرجع Google رمز التحديث الدائم (refresh_token). يرجى إزالة صلاحية التطبيق من حساب Google وإعادة الربط.",
        );
      }

      const folderName = existing?.drive_folder_name || "Vortex ERP Backups";
      const folder = await this.driveApi.ensureBackupFolder(
        tokens.accessToken,
        folderName,
        existing?.drive_folder_id,
      );

      const { rows: userRows } = await client.query<{ email: string | null }>(
        `SELECT email FROM auth.users WHERE id = $1::uuid`,
        [statePayload.userId],
      );

      const freq = existing?.frequency || "daily";
      const execTime = existing?.execution_time || "00:00";
      const tz = validateTimeZone(existing?.timezone || "Asia/Aden");
      const weeklyDay = Number(existing?.weekly_day ?? 0);
      const nextRunAt = evaluateDriveSchedule(new Date(), {
        frequency: freq,
        executionTime: execTime,
        timezone: tz,
        weeklyDay,
      }).nextRunAt.toISOString();

      await client.query(
        `INSERT INTO public.google_drive_backup_configs (
           user_id, user_email, google_account_id, google_email, google_name, google_avatar_url,
           refresh_token_encrypted, drive_folder_id, drive_folder_name,
           enabled, frequency, execution_time, timezone, weekly_day, retention_count,
           next_run_at, connected_at, last_error, updated_at
         ) VALUES (
           $1::uuid, $2, $3, $4, $5, $6,
           $7, $8, $9,
           COALESCE($10, false), $11, $12, $13, $14, $15,
           $16::timestamptz, now(), NULL, now()
         )
         ON CONFLICT (user_id) DO UPDATE SET
           user_email = COALESCE(EXCLUDED.user_email, public.google_drive_backup_configs.user_email),
           google_account_id = EXCLUDED.google_account_id,
           google_email = EXCLUDED.google_email,
           google_name = EXCLUDED.google_name,
           google_avatar_url = EXCLUDED.google_avatar_url,
           refresh_token_encrypted = EXCLUDED.refresh_token_encrypted,
           drive_folder_id = EXCLUDED.drive_folder_id,
           drive_folder_name = EXCLUDED.drive_folder_name,
           next_run_at = EXCLUDED.next_run_at,
           connected_at = now(),
           last_error = NULL,
           updated_at = now()`,
        [
          statePayload.userId,
          userRows[0]?.email ?? null,
          profile.id,
          profile.email,
          profile.name,
          profile.picture ?? null,
          refreshTokenToStore,
          folder.id,
          folder.name,
          existing?.enabled ?? false,
          freq,
          execTime,
          tz,
          weeklyDay,
          existing?.retention_count ?? "all",
          nextRunAt,
        ],
      );

      return { ok: true, origin, email: profile.email };
    } finally {
      client.release();
    }
  }

  async connectDirectToken(
    session: ServerSession,
    directAccessToken: string | undefined,
    preferredFolderName?: string,
  ) {
    await this.ensureSchemaReady();
    const { userId } = await this.assertAuthorizedUser(session);
    if (!directAccessToken) {
      throw new ValidationError("رمز وصول Google Drive غير متوفر.");
    }

    const profile = await this.driveApi.getUserProfile(directAccessToken);
    const client = await this.pg.connect();
    try {
      const existing = await this.getUserConfigRow(client, userId);
      const folderName =
        preferredFolderName?.trim() || existing?.drive_folder_name || "Vortex ERP Backups";
      const folder = await this.driveApi.ensureBackupFolder(
        directAccessToken,
        folderName,
        existing?.drive_folder_id,
      );

      const { rows: userRows } = await client.query<{ email: string | null }>(
        `SELECT email FROM auth.users WHERE id = $1::uuid`,
        [userId],
      );

      const freq = existing?.frequency || "daily";
      const execTime = existing?.execution_time || "00:00";
      const tz = validateTimeZone(existing?.timezone || "Asia/Aden");
      const weeklyDay = Number(existing?.weekly_day ?? 0);
      const nextRunAt = evaluateDriveSchedule(new Date(), {
        frequency: freq,
        executionTime: execTime,
        timezone: tz,
        weeklyDay,
      }).nextRunAt.toISOString();

      await client.query(
        `INSERT INTO public.google_drive_backup_configs (
           user_id, user_email, google_account_id, google_email, google_name, google_avatar_url,
           drive_folder_id, drive_folder_name,
           enabled, frequency, execution_time, timezone, weekly_day, retention_count,
           next_run_at, connected_at, last_error, updated_at
         ) VALUES (
           $1::uuid, $2, $3, $4, $5, $6,
           $7, $8,
           $9, $10, $11, $12, $13, $14,
           $15::timestamptz, now(), NULL, now()
         )
         ON CONFLICT (user_id) DO UPDATE SET
           user_email = COALESCE(EXCLUDED.user_email, public.google_drive_backup_configs.user_email),
           google_account_id = EXCLUDED.google_account_id,
           google_email = EXCLUDED.google_email,
           google_name = EXCLUDED.google_name,
           google_avatar_url = EXCLUDED.google_avatar_url,
           drive_folder_id = EXCLUDED.drive_folder_id,
           drive_folder_name = EXCLUDED.drive_folder_name,
           next_run_at = EXCLUDED.next_run_at,
           connected_at = now(),
           last_error = NULL,
           updated_at = now()`,
        [
          userId,
          userRows[0]?.email ?? null,
          profile.id,
          profile.email,
          profile.name,
          profile.picture ?? null,
          folder.id,
          folder.name,
          existing?.enabled ?? false,
          freq,
          execTime,
          tz,
          weeklyDay,
          existing?.retention_count ?? "all",
          nextRunAt,
        ],
      );

      return {
        connected: true,
        account: {
          email: profile.email,
          name: profile.name,
          avatarUrl: profile.picture ?? null,
          folderId: folder.id,
          folderName: folder.name,
        },
      };
    } finally {
      client.release();
    }
  }

  async disconnect(session: ServerSession) {
    await this.ensureSchemaReady();
    const { userId } = await this.assertAuthorizedUser(session);

    const client = await this.pg.connect();
    try {
      const existing = await this.getUserConfigRow(client, userId);
      if (existing?.refresh_token_encrypted) {
        try {
          const token = decryptSecretText(existing.refresh_token_encrypted);
          await this.driveApi.revokeToken(token);
        } catch {
          // ignore revoke failure
        }
      }

      await client.query(
        `UPDATE public.google_drive_backup_configs
            SET google_account_id = NULL,
                google_email = NULL,
                google_name = NULL,
                google_avatar_url = NULL,
                refresh_token_encrypted = NULL,
                drive_folder_id = NULL,
                enabled = false,
                connected_at = NULL,
                last_error = NULL,
                updated_at = now()
          WHERE user_id = $1::uuid`,
        [userId],
      );

      return { disconnected: true };
    } finally {
      client.release();
    }
  }

  async updateSchedule(session: ServerSession, dto: UpdateDriveScheduleDto) {
    await this.ensureSchemaReady();
    const { userId, email } = await this.assertAuthorizedUser(session);

    const tz = validateTimeZone(dto.timezone || "Asia/Aden");
    const folderName = dto.folderName.trim() || "Vortex ERP Backups";
    const { nextRunAt } = evaluateDriveSchedule(new Date(), {
      frequency: dto.frequency,
      executionTime: dto.executionTime,
      timezone: tz,
      weeklyDay: dto.weeklyDay,
    });

    const client = await this.pg.connect();
    try {
      const existing = await this.getUserConfigRow(client, userId);
      const isConnected = Boolean(existing?.refresh_token_encrypted && existing?.google_email);
      if (dto.enabled && !isConnected) {
        throw new ValidationError("يرجى ربط حساب Google Drive أولاً قبل تفعيل الجدولة التلقائية.");
      }

      let driveFolderId = existing?.drive_folder_id ?? null;
      if (isConnected && existing && existing.drive_folder_name !== folderName) {
        const { accessToken } = await this.getFreshAccessTokenForConfig(existing);
        const folder = await this.driveApi.ensureBackupFolder(accessToken, folderName);
        driveFolderId = folder.id;
      }

      await client.query(
        `INSERT INTO public.google_drive_backup_configs (
           user_id, user_email, drive_folder_id, drive_folder_name,
           enabled, frequency, execution_time, timezone, weekly_day, retention_count,
           next_run_at, updated_at
         ) VALUES (
           $1::uuid, $2, $3, $4,
           $5, $6, $7, $8, $9, $10,
           $11::timestamptz, now()
         )
         ON CONFLICT (user_id) DO UPDATE SET
           drive_folder_id = COALESCE($3, public.google_drive_backup_configs.drive_folder_id),
           drive_folder_name = EXCLUDED.drive_folder_name,
           enabled = EXCLUDED.enabled,
           frequency = EXCLUDED.frequency,
           execution_time = EXCLUDED.execution_time,
           timezone = EXCLUDED.timezone,
           weekly_day = EXCLUDED.weekly_day,
           retention_count = EXCLUDED.retention_count,
           next_run_at = EXCLUDED.next_run_at,
           updated_at = now()`,
        [
          userId,
          email ?? null,
          driveFolderId,
          folderName,
          dto.enabled,
          dto.frequency,
          dto.executionTime,
          tz,
          dto.weeklyDay,
          dto.retentionCount,
          nextRunAt.toISOString(),
        ],
      );

      return {
        saved: true,
        nextRunAt: nextRunAt.toISOString(),
        folderId: driveFolderId,
        folderName,
      };
    } finally {
      client.release();
    }
  }

  private async getFreshAccessTokenForConfig(
    config: DriveConfigRow,
    directAccessToken?: string,
  ): Promise<{ accessToken: string; folderId: string }> {
    if (config.refresh_token_encrypted) {
      const creds = await this.resolveOAuthCredentials();
      if (creds && creds.clientSecret) {
        const refreshToken = decryptSecretText(config.refresh_token_encrypted);
        const refreshed = await this.driveApi.refreshAccessToken({
          refreshToken,
          clientId: creds.clientId,
          clientSecret: creds.clientSecret,
        });

        const folder = await this.driveApi.ensureBackupFolder(
          refreshed.accessToken,
          config.drive_folder_name || "Vortex ERP Backups",
          config.drive_folder_id,
        );

        if (folder.id !== config.drive_folder_id) {
          const client = await this.pg.connect();
          try {
            await client.query(
              `UPDATE public.google_drive_backup_configs SET drive_folder_id = $2, updated_at = now() WHERE id = $1`,
              [config.id, folder.id],
            );
          } finally {
            client.release();
          }
        }

        return { accessToken: refreshed.accessToken, folderId: folder.id };
      }
    }

    if (directAccessToken) {
      const folder = await this.driveApi.ensureBackupFolder(
        directAccessToken,
        config.drive_folder_name || "Vortex ERP Backups",
        config.drive_folder_id,
      );
      if (folder.id !== config.drive_folder_id) {
        const client = await this.pg.connect();
        try {
          await client.query(
            `UPDATE public.google_drive_backup_configs SET drive_folder_id = $2, updated_at = now() WHERE id = $1`,
            [config.id, folder.id],
          );
        } finally {
          client.release();
        }
      }
      return { accessToken: directAccessToken, folderId: folder.id };
    }

    throw new ValidationError("حساب Google Drive غير مربوط. يرجى ربط الحساب أولاً.");
  }



  async createLocalBackupPackage(session: ServerSession): Promise<{
    fileName: string;
    content: string;
  }> {
    await this.ensureSchemaReady();
    const { userId, email } = await this.assertAuthorizedUser(session);
    const snapshot = await this.snapshotService.exportAllPublicTables();
    const backupId = `local_bak_${Date.now()}_${randomBytes(3).toString("hex")}`;
    const pkg = encryptBackupPackage({
      metadata: {
        backup_id: backupId,
        tenant_id: "default",
        schema_version: BACKUP_SCHEMA_VERSION,
        engine_version: BACKUP_ENGINE_VERSION,
        key_version: SERVER_KEY_VERSION,
        created_at: snapshot.exportedAt,
        created_by: userId,
        created_by_email: email,
        backup_type: "manual_local",
        storage_type: "local",
        file_size_bytes: 0,
        auth_tag: "",
        checksum_sha256: "",
        status: "success",
        tables_summary: snapshot.tablesSummary,
        server_dynamic: true,
      },
      tables: snapshot.tables,
    });
    const client = await this.pg.connect();
    try {
      await this.insertBackupLog(client, {
        actorId: userId,
        actorName: email || "المالك (Owner)",
        actionType: "manual_local",
        storageType: "local",
        status: "success",
        fileName: pkg.fileName,
        fileSizeBytes: pkg.sizeBytes,
        metadata: {
          backup_id: backupId,
          table_count: snapshot.tableCount,
          total_rows: snapshot.totalRows,
        },
      });
    } finally {
      client.release();
    }
    return { fileName: pkg.fileName, content: pkg.fileContent };
  }

  async runBackupNow(session: ServerSession, directAccessToken?: string) {
    await this.ensureSchemaReady();
    const { userId, email } = await this.assertAuthorizedUser(session);
    const client = await this.pg.connect();
    try {
      let config = await this.getUserConfigRow(client, userId);
      if ((!config || !config.refresh_token_encrypted) && directAccessToken) {
        await this.connectDirectToken(session, directAccessToken, config?.drive_folder_name);
        config = await this.getUserConfigRow(client, userId);
      }
      if (!config || (!config.refresh_token_encrypted && !directAccessToken)) {
        throw new ValidationError("يرجى ربط حساب Google Drive أولاً قبل إنشاء نسخة احتياطية.");
      }
      return await this.executeBackupForConfig(config, {
        trigger: "manual",
        actorId: userId,
        actorName: config.google_email || email || "المالك (Owner)",
        directAccessToken,
      });
    } finally {
      client.release();
    }
  }

  private async executeBackupForConfig(
    config: DriveConfigRow,
    opts: {
      trigger: "manual" | "scheduled";
      actorId?: string;
      actorName: string;
      slotId?: string;
      directAccessToken?: string;
    },
  ) {
    if (this.activeUserBackups.has(config.user_id)) {
      throw new ValidationError(
        "توجد عملية نسخ احتياطي إلى Google Drive قيد التنفيذ حالياً لهذا الحساب.",
      );
    }
    this.activeUserBackups.add(config.user_id);

    const actionType =
      opts.trigger === "scheduled" ? "google_drive_scheduled" : "google_drive_manual";

    const client = await this.pg.connect();
    try {
      await client.query(
        `UPDATE public.google_drive_backup_configs
            SET last_backup_status = 'in_progress', last_error = NULL, updated_at = now()
          WHERE id = $1`,
        [config.id],
      );

      const { accessToken, folderId } = await this.getFreshAccessTokenForConfig(
        config,
        opts.directAccessToken,
      );
      const snapshot = await this.snapshotService.exportAllPublicTables();
      const backupId = `gdrive_bak_${Date.now()}_${randomBytes(3).toString("hex")}`;

      const pkg = encryptBackupPackage({
        metadata: {
          backup_id: backupId,
          tenant_id: "default",
          schema_version: BACKUP_SCHEMA_VERSION,
          engine_version: BACKUP_ENGINE_VERSION,
          key_version: SERVER_KEY_VERSION,
          created_at: snapshot.exportedAt,
          created_by: opts.actorId || config.user_id,
          created_by_email: config.google_email || config.user_email || undefined,
          backup_type: actionType,
          storage_type: "google_drive",
          file_size_bytes: 0,
          auth_tag: "",
          checksum_sha256: "",
          status: "success",
          tables_summary: snapshot.tablesSummary,
          server_dynamic: true,
        },
        tables: snapshot.tables,
      });

      const uploaded = await this.driveApi.uploadBackupFile(accessToken, {
        folderId,
        fileName: pkg.fileName,
        content: pkg.fileContent,
        appProperties: {
          vortexBackupId: backupId,
          vortexApp: "market-hub",
          tableCount: String(snapshot.tableCount),
          totalRows: String(snapshot.totalRows),
        },
      });

      // Enforce Drive retention policy
      await this.enforceDriveRetention(accessToken, folderId, config.retention_count);

      const nextRunAt = evaluateDriveSchedule(new Date(), {
        frequency: config.frequency,
        executionTime: config.execution_time,
        timezone: validateTimeZone(config.timezone),
        weeklyDay: Number(config.weekly_day ?? 0),
      }).nextRunAt.toISOString();

      await client.query(
        `UPDATE public.google_drive_backup_configs
            SET last_backup_at = now(),
                last_backup_status = 'success',
                last_backup_file_name = $2,
                last_backup_file_id = $3,
                last_backup_size_bytes = $4,
                last_error = NULL,
                next_run_at = $5::timestamptz,
                last_scheduled_slot = COALESCE($6, last_scheduled_slot),
                updated_at = now()
          WHERE id = $1`,
        [config.id, uploaded.name, uploaded.id, pkg.sizeBytes, nextRunAt, opts.slotId ?? null],
      );

      await this.insertBackupLog(client, {
        actorId: opts.actorId ?? config.user_id,
        actorName: opts.actorName,
        actionType,
        storageType: "google_drive",
        status: "success",
        fileName: uploaded.name,
        fileSizeBytes: pkg.sizeBytes,
        metadata: {
          backup_id: backupId,
          google_drive_file_id: uploaded.id,
          google_email: config.google_email,
          folder_name: config.drive_folder_name,
          table_count: snapshot.tableCount,
          total_rows: snapshot.totalRows,
          checksum_sha256: pkg.checksumSha256,
        },
      });

      return {
        ok: true,
        fileId: uploaded.id,
        fileName: uploaded.name,
        sizeBytes: pkg.sizeBytes,
        tableCount: snapshot.tableCount,
        totalRows: snapshot.totalRows,
        createdAt: uploaded.createdTime,
        nextRunAt,
      };
    } catch (error) {
      const msg =
        error instanceof Error ? error.message : "فشل رفع النسخة الاحتياطية إلى Google Drive";
      await client
        .query(
          `UPDATE public.google_drive_backup_configs
              SET last_backup_status = 'failed',
                  last_error = $2,
                  updated_at = now()
            WHERE id = $1`,
          [config.id, msg],
        )
        .catch(() => undefined);

      await this.insertBackupLog(client, {
        actorId: opts.actorId ?? config.user_id,
        actorName: opts.actorName,
        actionType,
        storageType: "google_drive",
        status: "failed",
        fileName: "vortex_gdrive_backup_failed.vortexbak",
        fileSizeBytes: 0,
        errorMessage: msg,
      }).catch(() => undefined);

      throw error;
    } finally {
      this.activeUserBackups.delete(config.user_id);
      client.release();
    }
  }

  private async enforceDriveRetention(
    accessToken: string,
    folderId: string,
    retention: "all" | "30" | "15" | "7",
  ): Promise<void> {
    if (retention === "all") return;
    const keep = Number.parseInt(retention, 10);
    if (!Number.isFinite(keep) || keep <= 0) return;

    const files = await this.driveApi.listBackupFiles(accessToken, folderId);
    // Never auto-prune pre-restore safety snapshots during normal retention
    const regularBackups = files.filter((f) => f.name.startsWith("vortex_gdrive_backup_"));
    if (regularBackups.length <= keep) return;

    for (const expired of regularBackups.slice(keep)) {
      await this.driveApi.deleteFile(accessToken, expired.id).catch(() => undefined);
    }
  }

  async listDriveFiles(
    session: ServerSession,
    directAccessToken?: string,
  ): Promise<{ files: GoogleDriveFileItem[] }> {
    await this.ensureSchemaReady();
    const { userId } = await this.assertAuthorizedUser(session);
    const client = await this.pg.connect();
    try {
      const config = await this.getUserConfigRow(client, userId);
      if (!config || (!config.refresh_token_encrypted && !directAccessToken)) {
        return { files: [] };
      }
      const { accessToken, folderId } = await this.getFreshAccessTokenForConfig(
        config,
        directAccessToken,
      );
      const files = await this.driveApi.listBackupFiles(accessToken, folderId);
      return { files };
    } finally {
      client.release();
    }
  }

  async downloadDriveFile(
    session: ServerSession,
    fileId: string,
    directAccessToken?: string,
  ): Promise<{ fileName: string; content: string }> {
    await this.ensureSchemaReady();
    const { userId } = await this.assertAuthorizedUser(session);
    const client = await this.pg.connect();
    try {
      const config = await this.getUserConfigRow(client, userId);
      if (!config || (!config.refresh_token_encrypted && !directAccessToken)) {
        throw new ValidationError("حساب Google Drive غير مربوط.");
      }
      const { accessToken } = await this.getFreshAccessTokenForConfig(config, directAccessToken);
      const meta = await this.driveApi.getFileMetadata(accessToken, fileId);
      const content = await this.driveApi.downloadFileText(accessToken, fileId);
      return { fileName: meta.name, content };
    } finally {
      client.release();
    }
  }

  async deleteDriveFile(
    session: ServerSession,
    fileId: string,
    directAccessToken?: string,
  ): Promise<{ deleted: true }> {
    await this.ensureSchemaReady();
    const { userId } = await this.assertAuthorizedUser(session);
    const client = await this.pg.connect();
    try {
      const config = await this.getUserConfigRow(client, userId);
      if (!config || (!config.refresh_token_encrypted && !directAccessToken)) {
        throw new ValidationError("حساب Google Drive غير مربوط.");
      }
      const { accessToken } = await this.getFreshAccessTokenForConfig(config, directAccessToken);
      await this.driveApi.getFileMetadata(accessToken, fileId);
      await this.driveApi.deleteFile(accessToken, fileId);
      return { deleted: true };
    } finally {
      client.release();
    }
  }

  async inspectDriveFile(
    session: ServerSession,
    fileId: string,
    passphrase?: string,
    directAccessToken?: string,
  ): Promise<DriveBackupInspectionResult> {
    await this.ensureSchemaReady();
    const { userId } = await this.assertAuthorizedUser(session);
    const client = await this.pg.connect();
    try {
      const config = await this.getUserConfigRow(client, userId);
      if (!config || (!config.refresh_token_encrypted && !directAccessToken)) {
        throw new ValidationError("حساب Google Drive غير مربوط.");
      }
      const { accessToken } = await this.getFreshAccessTokenForConfig(config, directAccessToken);
      const meta = await this.driveApi.getFileMetadata(accessToken, fileId);
      const rawContent = await this.driveApi.downloadFileText(accessToken, fileId);
      const decrypted = decryptBackupPackage(rawContent, passphrase);

      return {
        file: meta,
        metadata: {
          backupId: decrypted.header.backup_id,
          createdAt: decrypted.header.created_at,
          createdByEmail: decrypted.header.created_by_email,
          schemaVersion: decrypted.header.schema_version,
          engineVersion: decrypted.header.engine_version,
          checksumSha256: decrypted.header.checksum_sha256,
          tablesCount: decrypted.categoryStats.totalTables,
        },
        categoryStats: decrypted.categoryStats,
        warnings: decrypted.warnings,
      };
    } finally {
      client.release();
    }
  }

  async restoreFromDriveFile(
    session: ServerSession,
    fileId: string,
    options: { passphrase?: string; createSafetyBackup?: boolean; directAccessToken?: string },
  ) {
    await this.ensureSchemaReady();
    const { userId, email } = await this.assertAuthorizedUser(session);
    const client = await this.pg.connect();

    let safetyBackupFileName: string | null = null;
    let targetFileName = fileId;

    try {
      const config = await this.getUserConfigRow(client, userId);
      if (!config || (!config.refresh_token_encrypted && !options.directAccessToken)) {
        throw new ValidationError("حساب Google Drive غير مربوط.");
      }

      const { accessToken, folderId } = await this.getFreshAccessTokenForConfig(
        config,
        options.directAccessToken,
      );
      const meta = await this.driveApi.getFileMetadata(accessToken, fileId);
      targetFileName = meta.name;

      // 1) Download & verify integrity BEFORE modifying database
      const rawContent = await this.driveApi.downloadFileText(accessToken, fileId);
      const decrypted = decryptBackupPackage(rawContent, options.passphrase);

      // 2) Create pre-restore safety snapshot on Google Drive (default enabled)
      if (options.createSafetyBackup !== false) {
        const preSnapshot = await this.snapshotService.exportAllPublicTables();
        const safetyId = `safety_pre_restore_${Date.now()}`;
        const safetyPkg = encryptBackupPackage({
          metadata: {
            backup_id: safetyId,
            tenant_id: "default",
            schema_version: BACKUP_SCHEMA_VERSION,
            engine_version: BACKUP_ENGINE_VERSION,
            key_version: SERVER_KEY_VERSION,
            created_at: preSnapshot.exportedAt,
            created_by: userId,
            created_by_email: config.google_email || email,
            backup_type: "pre_restore_safety",
            storage_type: "google_drive",
            file_size_bytes: 0,
            auth_tag: "",
            checksum_sha256: "",
            status: "success",
            tables_summary: preSnapshot.tablesSummary,
            server_dynamic: true,
          },
          tables: preSnapshot.tables,
        });
        const stamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "");
        const customSafetyName = `vortex_prerestore_safety_${stamp}.vortexbak`;
        const uploadedSafety = await this.driveApi.uploadBackupFile(accessToken, {
          folderId,
          fileName: customSafetyName,
          content: safetyPkg.fileContent,
          appProperties: {
            vortexBackupId: safetyId,
            vortexType: "pre_restore_safety",
          },
        });
        safetyBackupFileName = uploadedSafety.name;

        await this.insertBackupLog(client, {
          actorId: userId,
          actorName: email || config.google_email || "المالك (Owner)",
          actionType: "pre_restore_safety",
          storageType: "google_drive",
          status: "success",
          fileName: uploadedSafety.name,
          fileSizeBytes: safetyPkg.sizeBytes,
          metadata: {
            google_drive_file_id: uploadedSafety.id,
            restoring_from: meta.name,
          },
        });
      }

      // 3) Execute atomic transactional restore
      const restoreResult = await this.snapshotService.restoreSnapshot(
        decrypted.payload.tables as Record<string, unknown[]>,
      );

      await this.insertBackupLog(client, {
        actorId: userId,
        actorName: email || config.google_email || "المالك (Owner)",
        actionType: "google_drive_restore",
        storageType: "google_drive",
        status: "success",
        fileName: meta.name,
        fileSizeBytes: meta.sizeBytes,
        metadata: {
          google_drive_file_id: meta.id,
          restored_tables: restoreResult.restoredTables,
          restored_rows: restoreResult.restoredRows,
          skipped_tables: restoreResult.skippedTables,
          safety_backup_file_name: safetyBackupFileName,
        },
      });

      return {
        ok: true,
        fileName: meta.name,
        restoredTables: restoreResult.restoredTables,
        restoredRows: restoreResult.restoredRows,
        skippedTables: restoreResult.skippedTables,
        safetyBackupFileName,
        restoredAt: new Date().toISOString(),
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : "فشلت عملية الاستعادة من Google Drive";
      await this.insertBackupLog(client, {
        actorId: userId,
        actorName: email || "المالك (Owner)",
        actionType: "google_drive_restore",
        storageType: "google_drive",
        status: "failed",
        fileName: targetFileName,
        fileSizeBytes: 0,
        errorMessage: msg,
      }).catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async runDueScheduledBackups(): Promise<void> {
    if (this.schedulerTickBusy) return;
    this.schedulerTickBusy = true;

    const client = await this.pg.connect();
    try {
      await this.ensureSchemaReady();
      const { rows: configs } = await client.query<DriveConfigRow>(
        `SELECT *
           FROM public.google_drive_backup_configs
          WHERE enabled = true
            AND refresh_token_encrypted IS NOT NULL
            AND (next_run_at IS NULL OR next_run_at <= now())`,
      );

      const now = new Date();
      for (const config of configs) {
        const lockKey = createHash("sha256").update(config.user_id).digest().readInt32BE(0);
        const { rows: lockRows } = await client.query<{ locked: boolean }>(
          "SELECT pg_try_advisory_lock($1, $2) AS locked",
          [DRIVE_LOCK_NAMESPACE, lockKey],
        );
        if (!lockRows[0]?.locked) continue;

        try {
          const evalRes = evaluateDriveSchedule(now, {
            frequency: config.frequency,
            executionTime: config.execution_time,
            timezone: validateTimeZone(config.timezone),
            weeklyDay: Number(config.weekly_day ?? 0),
          });

          const dueSlot = evalRes.mostRecentDueSlot;
          if (!dueSlot) {
            await client.query(
              `UPDATE public.google_drive_backup_configs SET next_run_at = $2::timestamptz WHERE id = $1`,
              [config.id, evalRes.nextRunAt.toISOString()],
            );
            continue;
          }

          if (config.last_scheduled_slot && config.last_scheduled_slot >= dueSlot.slotId) {
            await client.query(
              `UPDATE public.google_drive_backup_configs SET next_run_at = $2::timestamptz WHERE id = $1`,
              [config.id, evalRes.nextRunAt.toISOString()],
            );
            continue;
          }

          await this.executeBackupForConfig(config, {
            trigger: "scheduled",
            actorId: config.user_id,
            actorName: `مجدول Google Drive (${config.google_email || "تلقائي"})`,
            slotId: dueSlot.slotId,
          });
        } catch (err) {
          this.logger.warn(
            `Scheduled Google Drive backup failed for user ${config.user_id}: ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
        } finally {
          await client
            .query("SELECT pg_advisory_unlock($1, $2)", [DRIVE_LOCK_NAMESPACE, lockKey])
            .catch(() => undefined);
        }
      }
    } finally {
      client.release();
      this.schedulerTickBusy = false;
    }
  }

  private async insertBackupLog(
    client: PoolClient,
    entry: {
      actorId?: string;
      actorName: string;
      actionType: string;
      storageType: string;
      status: string;
      fileName: string;
      fileSizeBytes: number;
      metadata?: Record<string, unknown>;
      errorMessage?: string;
    },
  ): Promise<void> {
    await client.query(
      `INSERT INTO public.backup_logs
         (tenant_id, actor_id, actor_name, action_type, storage_type, status, file_name, file_size_bytes, metadata, error_message)
       VALUES ('default', $1::uuid, $2, $3, $4, $5, $6, $7, $8::jsonb, $9)`,
      [
        entry.actorId ?? null,
        entry.actorName,
        entry.actionType,
        entry.storageType,
        entry.status,
        entry.fileName,
        entry.fileSizeBytes,
        entry.metadata ? JSON.stringify(entry.metadata) : null,
        entry.errorMessage ?? null,
      ],
    );
  }
}
