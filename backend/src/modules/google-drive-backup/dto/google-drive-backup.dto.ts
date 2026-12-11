import { createZodDto } from "nestjs-zod";
import { z } from "zod";

export const saveOAuthAppConfigSchema = z.object({
  clientId: z.string().trim().min(10, "معرّف عميل Google OAuth غير صالح"),
  clientSecret: z
    .string()
    .trim()
    .min(6, "السر الخاص بعميل Google OAuth غير صالح")
    .optional()
    .or(z.literal("")),
  redirectUriOverride: z
    .string()
    .trim()
    .url("رابط إعادة التوجيه غير صالح")
    .optional()
    .or(z.literal("")),
});
export class SaveOAuthAppConfigDto extends createZodDto(saveOAuthAppConfigSchema) {}

export const startOAuthSchema = z.object({
  origin: z.string().trim().url().optional(),
});
export class StartOAuthDto extends createZodDto(startOAuthSchema) {}

export const updateDriveScheduleSchema = z.object({
  enabled: z.boolean(),
  frequency: z.enum(["twice_daily", "daily", "weekly"]),
  executionTime: z
    .string()
    .regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/, "صيغة الوقت يجب أن تكون HH:mm"),
  timezone: z.string().trim().min(2).max(64).default("Asia/Aden"),
  weeklyDay: z.number().int().min(0).max(6).default(0),
  retentionCount: z.enum(["all", "30", "15", "7"]).default("all"),
  folderName: z.string().trim().min(1).max(120).default("Vortex ERP Backups"),
});
export class UpdateDriveScheduleDto extends createZodDto(updateDriveScheduleSchema) {}

export const inspectDriveBackupSchema = z.object({
  passphrase: z.string().optional(),
});
export class InspectDriveBackupDto extends createZodDto(inspectDriveBackupSchema) {}

export const restoreDriveBackupSchema = z.object({
  confirmPhrase: z
    .string()
    .trim()
    .refine((val) => val.toUpperCase() === "RESTORE" || val === "استعادة", {
      message: "يرجى كتابة RESTORE أو استعادة لتأكيد تنفيذ الاستعادة",
    }),
  passphrase: z.string().optional(),
  createSafetyBackup: z.boolean().optional().default(true),
});
export class RestoreDriveBackupDto extends createZodDto(restoreDriveBackupSchema) {}
