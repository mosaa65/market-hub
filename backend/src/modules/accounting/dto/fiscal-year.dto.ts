import { createZodDto } from "nestjs-zod";
import { z } from "zod";

const year = z.coerce
  .number({ message: "السنة المالية مطلوبة" })
  .int({ message: "السنة المالية رقم صحيح" })
  .min(2000, { message: "السنة المالية خارج النطاق" })
  .max(2100, { message: "السنة المالية خارج النطاق" });

export const openFiscalYearSchema = z.object({ year });
export class OpenFiscalYearDto extends createZodDto(openFiscalYearSchema) {}

/**
 * الإقفال السنوي. drawingsTarget اختياري: إقفال أرصدة المسحوبات (32xx) في
 * رأس المال (3111) أو الأرباح المحتجزة (3911)، أو تركها كما هي (NONE).
 */
export const closeFiscalYearSchema = z.object({
  year,
  confirmYear: year,
  drawingsTarget: z.enum(["NONE", "3111", "3911"]).optional().default("NONE"),
  acknowledgeWarnings: z.boolean().optional().default(false),
  notes: z.string().max(500).nullable().optional(),
});
export class CloseFiscalYearDto extends createZodDto(closeFiscalYearSchema) {}

export const reopenFiscalYearSchema = z.object({
  year,
  reason: z
    .string()
    .trim()
    .min(5, { message: "سبب إعادة فتح السنة مطلوب (5 أحرف على الأقل)" })
    .max(500),
});
export class ReopenFiscalYearDto extends createZodDto(reopenFiscalYearSchema) {}

export type OpenFiscalYearInput = z.infer<typeof openFiscalYearSchema>;
export type CloseFiscalYearInput = z.infer<typeof closeFiscalYearSchema>;
export type ReopenFiscalYearInput = z.infer<typeof reopenFiscalYearSchema>;
