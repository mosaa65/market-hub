/** Transport — المرحلة 14: اعتماد تغيير سياسة صنف (استبدال approve_item_policy_change). */
import { z } from "zod";
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { sessionFromContext } from "@/server/shared/auth/session";
import { approveItemPolicyChange } from "@/server/domains/inventory/application/approve-policy-change.usecase";

const inputSchema = z.object({
  itemId: z.string().uuid(),
  itemNature: z.enum(["GOOD", "SERVICE"]),
  inventoryPolicy: z.enum(["TRACKED", "UNTRACKED", "CUSTOMER_OWNED"]),
  costingMethod: z.enum(["MOVING_AVERAGE", "FIFO", "STANDARD", "NONE"]),
  tracking: z.enum(["NONE", "BATCH", "SERIAL"]),
  reason: z.string().min(1).max(2000),
});

export const approveItemPolicyChangeFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(inputSchema.parse)
  .handler(async ({ data, context }) => {
    const result = await approveItemPolicyChange(sessionFromContext(context), data);
    return { auditId: result.auditId };
  });
