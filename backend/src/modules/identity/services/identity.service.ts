import {
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { randomInt } from "node:crypto";
import { TransactionRunner } from "../../../core/database/transaction-runner";
import { ServerSession } from "../../../core/auth/session-context";
import {
  AuthorizationError,
  ConflictError,
  ValidationError,
} from "../../../core/errors/domain-error";
import { IdentityRepository } from "../infrastructure/identity.repository";
import { SetProfileActiveDto } from "../dto/set-profile-active.dto";
import { CreateUserDto, STORE_ROLES } from "../dto/create-user.dto";

const PASSWORD_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%*?";

interface SupabaseAdminConfig {
  url: string;
  secretKey: string;
}

interface CreatedAuthUser {
  id: string;
  email?: string;
}

@Injectable()
export class IdentityService {
  private readonly logger = new Logger(IdentityService.name);

  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly identityRepo: IdentityRepository,
  ) {}

  async createUser(
    session: ServerSession,
    accessToken: string,
    input: CreateUserDto,
  ): Promise<{
    ok: true;
    user_id: string;
    email: string;
    full_name: string;
    role: (typeof STORE_ROLES)[number];
    password?: string;
  }> {
    const config = this.getSupabaseAdminConfig();
    await this.verifyAccessToken(config, accessToken, session.userId);

    const email = input.email.trim().toLowerCase();
    const fullName = input.full_name.trim();
    const phone = input.phone?.trim() || null;
    const language = input.language === "en" ? "en" : "ar";
    const role = input.role;
    if (!STORE_ROLES.includes(role)) throw new ValidationError("الدور المحدد غير مسموح.");

    await this.assertMayCreateUser(session.userId, role);

    const isManualPassword = Boolean(input.password);
    const password = input.password || this.generatePassword();
    const createdUser = await this.createAuthUser(config, {
      email,
      password,
      fullName,
      language,
    });

    if (phone) await this.tryLinkPhone(config, createdUser.id, phone);

    try {
      await this.txRunner.withTransaction(async (tx) => {
        await this.identityRepo.createStoreUserProfile(tx, {
          userId: createdUser.id,
          fullName,
          phone,
          language,
        });
        await this.identityRepo.assignStoreRole(tx, createdUser.id, role);
      });
    } catch (error) {
      await this.rollbackAuthUser(config, createdUser.id);
      throw error;
    }

    return {
      ok: true,
      user_id: createdUser.id,
      email,
      full_name: fullName,
      role,
      ...(isManualPassword ? {} : { password }),
    };
  }

  private async assertMayCreateUser(
    userId: string,
    role: (typeof STORE_ROLES)[number],
  ): Promise<void> {
    await this.txRunner.withTransaction(async (tx) => {
      const [isOwner, isActive, isSuperadmin, userCount, maxUsers] = await Promise.all([
        this.identityRepo.hasRole(tx, userId, "owner"),
        this.identityRepo.isProfileActive(tx, userId),
        this.identityRepo.isPlatformSuperadmin(tx, userId),
        this.identityRepo.countStoreUsers(tx),
        this.identityRepo.getUserLimit(tx),
      ]);

      if ((!isOwner || !isActive) && !isSuperadmin) {
        throw new AuthorizationError("لا تملك صلاحية إضافة مستخدمين إلى هذا المتجر.");
      }
      // متجر بلا أي مستخدم: مدير المنصة يستطيع إنشاء المالك الأول فقط.
      if (userCount === 0 && !(isSuperadmin && role === "owner")) {
        throw new AuthorizationError("يجب تعيين مالك المتجر قبل إنشاء حسابات الموظفين.");
      }
      if (maxUsers !== null && userCount >= maxUsers) {
        throw new AuthorizationError(
          `تم الوصول إلى الحد الأقصى لعدد المستخدمين في باقتك الحالية (${maxUsers}). يرجى ترقية الباقة للمتابعة.`,
        );
      }
    });
  }

  private getSupabaseAdminConfig(): SupabaseAdminConfig {
    const url = (
      process.env.SUPABASE_URL?.trim() || process.env.VITE_SUPABASE_URL?.trim()
    )?.replace(/\/$/, "");
    const secretKey =
      process.env.SUPABASE_SECRET_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
    if (!url || !secretKey) {
      this.logger.error(
        `User provisioning is not configured: ${!url ? "SUPABASE_URL " : ""}${
          !secretKey ? "SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY)" : ""
        } missing on the backend.`,
      );
      throw new ServiceUnavailableException(
        "خدمة إنشاء الحسابات غير مهيأة في الخادم: أضف SUPABASE_URL ومفتاح SUPABASE_SECRET_KEY لخدمة الباك إند ثم أعد تشغيلها.",
      );
    }
    return { url, secretKey };
  }

  private async verifyAccessToken(
    config: SupabaseAdminConfig,
    accessToken: string,
    expectedUserId: string,
  ): Promise<void> {
    if (!accessToken)
      throw new UnauthorizedException("انتهت جلسة الدخول. يرجى تسجيل الدخول مجددًا.");
    let response: Response;
    try {
      response = await fetch(`${config.url}/auth/v1/user`, {
        headers: {
          apikey: config.secretKey,
          Authorization: `Bearer ${accessToken}`,
        },
      });
    } catch {
      throw new ServiceUnavailableException("تعذر الاتصال بخدمة المصادقة.");
    }
    if (response.status >= 500) {
      this.logger.error(`Supabase Auth /user check failed with status ${response.status}.`);
      throw new ServiceUnavailableException(
        "خدمة المصادقة لا تستجيب حالياً. أعد المحاولة بعد قليل.",
      );
    }
    if (
      response.status === 401 &&
      /invalid api key|no api key/i.test(await response.clone().text())
    ) {
      this.logger.error("Supabase rejected the backend secret key while verifying the session.");
      throw new ServiceUnavailableException(
        "مفتاح الخادم السري لـ Supabase غير صحيح. حدّث SUPABASE_SECRET_KEY في إعدادات الباك إند.",
      );
    }
    if (!response.ok) throw new UnauthorizedException("جلسة الدخول غير صالحة أو منتهية.");
    const user = (await response.json().catch(() => null)) as { id?: string } | null;
    if (!user?.id || user.id !== expectedUserId) {
      throw new UnauthorizedException("جلسة الدخول غير صالحة.");
    }
  }

  private async createAuthUser(
    config: SupabaseAdminConfig,
    input: { email: string; password: string; fullName: string; language: "ar" | "en" },
  ): Promise<CreatedAuthUser> {
    let response: Response;
    try {
      response = await fetch(`${config.url}/auth/v1/admin/users`, {
        method: "POST",
        headers: this.adminHeaders(config),
        body: JSON.stringify({
          email: input.email,
          password: input.password,
          email_confirm: true,
          user_metadata: { full_name: input.fullName, language: input.language },
        }),
      });
    } catch {
      throw new ServiceUnavailableException("تعذر الاتصال بخدمة إنشاء الحسابات.");
    }

    const body = (await response.json().catch(() => ({}))) as {
      id?: string;
      user?: { id?: string };
      msg?: string;
      message?: string;
      code?: string;
    };
    const id = body.user?.id ?? body.id;
    if (!response.ok || !id) {
      const details = `${body.message ?? ""} ${body.msg ?? ""} ${body.code ?? ""}`.toLowerCase();
      if (/already|registered|exists|duplicate|email_exists/.test(details)) {
        throw new ConflictError("هذا البريد الإلكتروني أو رقم الهاتف مسجّل مسبقًا لحساب آخر.");
      }
      if (/weak_password|password should|password is too|pwned/.test(details)) {
        throw new ValidationError(
          "كلمة المرور لا تحقق شروط الأمان في خدمة المصادقة. استخدم كلمة أطول تجمع حروفاً وأرقاماً ورموزاً، أو اختر التوليد التلقائي.",
        );
      }
      if (/email_address_invalid|invalid.*email|email.*invalid|validation_failed/.test(details)) {
        throw new ValidationError(
          "البريد الإلكتروني غير مقبول لدى خدمة المصادقة. جرّب بريداً آخر.",
        );
      }
      if (
        response.status === 401 ||
        response.status === 403 ||
        /bad_jwt|invalid api key|not_admin/.test(details)
      ) {
        this.logger.error(
          `Supabase Auth admin rejected the backend key (status ${response.status}, ${body.code ?? body.msg ?? body.message ?? "no code"}).`,
        );
        throw new ServiceUnavailableException(
          "خدمة المصادقة رفضت مفتاح الخادم. تأكد أن SUPABASE_SECRET_KEY في الباك إند هو المفتاح السري (secret / service_role) لنفس المشروع.",
        );
      }
      this.logger.error(
        `Supabase Auth user creation failed with status ${response.status}: ${body.code ?? ""} ${body.msg ?? body.message ?? ""}`.trim(),
      );
      throw new ServiceUnavailableException("تعذر إنشاء حساب المستخدم. تحقق من إعدادات المصادقة.");
    }
    return { id, email: input.email };
  }

  private async tryLinkPhone(
    config: SupabaseAdminConfig,
    userId: string,
    phone: string,
  ): Promise<void> {
    const digits = phone.replace(/[^0-9]/g, "");
    const phoneE164 = phone.startsWith("+") ? phone : `+${digits}`;
    try {
      const response = await fetch(
        `${config.url}/auth/v1/admin/users/${encodeURIComponent(userId)}`,
        {
          method: "PUT",
          headers: this.adminHeaders(config),
          body: JSON.stringify({ phone: phoneE164, phone_confirm: true }),
        },
      );
      if (!response.ok) {
        this.logger.warn(`Phone linking failed for newly created user ${userId}.`);
      }
    } catch {
      this.logger.warn(`Phone linking could not reach Supabase Auth for user ${userId}.`);
    }
  }

  private async rollbackAuthUser(config: SupabaseAdminConfig, userId: string): Promise<void> {
    try {
      const response = await fetch(
        `${config.url}/auth/v1/admin/users/${encodeURIComponent(userId)}`,
        { method: "DELETE", headers: this.adminHeaders(config) },
      );
      if (!response.ok) this.logger.error(`Could not rollback orphan Auth user ${userId}.`);
    } catch {
      this.logger.error(`Could not reach Supabase Auth to rollback user ${userId}.`);
    }
  }

  private adminHeaders(config: SupabaseAdminConfig): HeadersInit {
    return {
      apikey: config.secretKey,
      Authorization: `Bearer ${config.secretKey}`,
      "Content-Type": "application/json",
    };
  }

  private generatePassword(length = 16): string {
    return Array.from(
      { length },
      () => PASSWORD_ALPHABET[randomInt(PASSWORD_ALPHABET.length)],
    ).join("");
  }

  async setProfileActive(session: ServerSession, input: SetProfileActiveDto): Promise<void> {
    if (!input.userId || input.isActive === undefined || input.isActive === null) {
      throw new ValidationError("User and active status are required");
    }

    await this.txRunner.withTransaction(async (tx) => {
      const isOwner = await this.identityRepo.hasRole(tx, session.userId, "owner");
      const isSuperadmin = await this.identityRepo.isPlatformSuperadmin(tx, session.userId);
      const targetIsPlatformAdmin = await this.identityRepo.isPlatformAdminUser(tx, input.userId);

      // Business Rule: Check actor permissions
      if (!isOwner && !isSuperadmin) {
        throw new AuthorizationError(
          "Only a store owner or platform superadmin may change account status",
        );
      }
      if (input.userId === session.userId && !input.isActive) {
        throw new AuthorizationError("You cannot deactivate your own account");
      }
      if (targetIsPlatformAdmin) {
        throw new AuthorizationError("Manage platform access through the platform admin registry");
      }

      // Business Rule: Lock advisory lock and prevent deactivating last active owner
      await this.identityRepo.lockActiveOwnerStatus(tx);
      const targetHasOwner = await this.identityRepo.targetHasOwnerRole(tx, input.userId);
      const otherOwnerExists = await this.identityRepo.otherActiveOwnerExists(tx, input.userId);

      if (!input.isActive && targetHasOwner && !otherOwnerExists) {
        throw new AuthorizationError("The last active store owner cannot be deactivated");
      }

      await this.identityRepo.updateProfileActive(tx, input.userId, input.isActive);
    });
  }
}
