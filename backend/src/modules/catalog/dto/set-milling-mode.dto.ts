import { createZodDto } from "nestjs-zod";
import { z } from "zod";

export const setMillingModeSchema = z.object({
  mode: z.enum(["none", "simplified"]),
});

export class SetMillingModeDto extends createZodDto(setMillingModeSchema) {}

export const setMillingModeResponseSchema = z.object({
  ok: z.literal(true),
  mode: z.enum(["none", "simplified"]),
});

export class SetMillingModeResponseDto extends createZodDto(setMillingModeResponseSchema) {}
