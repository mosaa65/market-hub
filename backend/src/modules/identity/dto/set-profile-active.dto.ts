import { createZodDto } from "nestjs-zod";
import { z } from "zod";

export const setProfileActiveSchema = z.object({
  userId: z.string().uuid({ message: "معرف المستخدم يجب أن يكون UUID صالح" }),
  isActive: z.boolean({ required_error: "حالة التنشيط مطلوبة" }),
});

export class SetProfileActiveDto extends createZodDto(setProfileActiveSchema) { }

export const setProfileActiveResponseSchema = z.object({
  ok: z.literal(true),
  message: z.string().optional(),
});

export class SetProfileActiveResponseDto extends createZodDto(setProfileActiveResponseSchema) { }
