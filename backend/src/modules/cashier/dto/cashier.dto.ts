import { createZodDto } from "nestjs-zod";
import { z } from "zod";

/** M7 — جلسات الكاشير: عقود الـ DTO (تُشارك مع عماد لبناء الواجهة عليها). */

export const openSessionSchema = z.object({
  cashboxId: z.string().uuid(),
  /** عهدة افتتاحية لكل عملة داخل الصندوق. */
  floats: z
    .array(
      z.object({
        currencyCode: z.string().regex(/^[A-Za-z]{3}$/),
        amount: z.number().nonnegative(),
      }),
    )
    .min(1),
  note: z.string().trim().max(500).optional().nullable(),
});
export type OpenSessionDto = z.infer<typeof openSessionSchema>;

export const closeSessionSchema = z.object({
  sessionId: z.string().uuid(),
  /** العدّ الفعلي لكل عملة — يجب أن يغطي كل عملات العهدة. */
  counts: z.array(
    z.object({
      currencyCode: z.string().regex(/^[A-Za-z]{3}$/),
      countedQty: z.number().nonnegative(),
    }),
  ),
  note: z.string().trim().max(500).optional().nullable(),
});
export type CloseSessionDto = z.infer<typeof closeSessionSchema>;

export const approveSessionSchema = z.object({
  sessionId: z.string().uuid(),
});
export type ApproveSessionDto = z.infer<typeof approveSessionSchema>;

export interface SessionVarianceLine {
  currencyCode: string;
  expected: number;
  counted: number;
  variance: number;
}

export interface OpenSessionResult {
  sessionId: string;
  sessionNumber: string;
}

export interface CloseSessionResult {
  sessionId: string;
  sessionNumber: string;
  status: "CLOSED";
  variances: SessionVarianceLine[];
}

export interface ApproveSessionResult {
  sessionId: string;
  status: "APPROVED";
}

/* ─── E8: أصناف DTO للـ controller (تحقق zod عبر nestjs-zod) ─── */

export class OpenSessionBodyDto extends createZodDto(openSessionSchema) {}
export class CloseSessionBodyDto extends createZodDto(closeSessionSchema) {}
export class ApproveSessionBodyDto extends createZodDto(approveSessionSchema) {}
