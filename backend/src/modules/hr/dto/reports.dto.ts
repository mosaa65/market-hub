import { createZodDto } from "nestjs-zod";
import { z } from "zod";

/** المرحلة 7 — فلاتر التقارير. */

const uuid = z.string().uuid({ message: "المعرّف يجب أن يكون UUID صالحاً" });
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: "تاريخ غير صالح (YYYY-MM-DD)" });

export const reportsQuerySchema = z.object({
  run_id: uuid.optional(),
  employee_id: uuid.optional(),
  department_id: uuid.optional(),
  cost_center_id: uuid.optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  year: z.coerce.number().int().min(2000).max(2100).optional(),
  months: z.coerce.number().int().min(1).max(60).optional(),
  window_days: z.coerce.number().int().min(1).max(365).optional(),
  status: z.string().trim().max(40).optional(),
  limit: z.coerce.number().int().min(1).max(10000).optional(),
});
export class ReportsQueryDto extends createZodDto(reportsQuerySchema) {}
