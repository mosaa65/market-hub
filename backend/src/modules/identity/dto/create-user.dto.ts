import { createZodDto } from "nestjs-zod";
import { z } from "zod";

export const STORE_ROLES = ["owner", "manager", "accountant", "cashier", "warehouse"] as const;

export const createUserSchema = z.object({
  email: z.string().trim().email().max(255),
  full_name: z.string().trim().min(2).max(120),
  phone: z.string().trim().max(40).optional().nullable(),
  role: z.enum(STORE_ROLES),
  language: z.enum(["ar", "en"]).default("ar"),
  password: z.string().min(8).max(128).optional(),
});

export class CreateUserDto extends createZodDto(createUserSchema) {}

export const createUserResponseSchema = z.object({
  ok: z.literal(true),
  user_id: z.string().uuid(),
  email: z.string().email(),
  full_name: z.string(),
  role: z.enum(STORE_ROLES),
  password: z.string().optional(),
});

export class CreateUserResponseDto extends createZodDto(createUserResponseSchema) {}
