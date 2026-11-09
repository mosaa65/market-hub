/** Transport — المرحلة 13.2 (جزء 2-ج): الطحن والعهدة (نطاق 012).
 *  استبدال: custody_intake(/multi)، custody_milling(/multi)، custody_delivery،
 *  custody_adjustment، custody_link_invoice، milling_document_process،
 *  milling_document_delivery، create_milling_service_document_multi_priced. */
import { z } from "zod";
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { sessionFromContext } from "@/server/shared/auth/session";
import {
  custodyAdjustment,
  custodyDelivery,
  custodyIntake,
  custodyIntakeMulti,
  custodyLinkInvoice,
  custodyMilling,
  custodyMillingMulti,
  createMillingServiceDocument,
  millingDocumentDelivery,
  millingDocumentProcess,
} from "@/server/domains/milling/application/custody.usecases";

const qty = z.number().min(0);
const lineSchema = z.object({ itemId: z.string().uuid(), bags: qty, kg: qty });

export const custodyIntakeFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z
      .object({
        customerId: z.string().uuid(),
        warehouseId: z.string().uuid(),
        itemId: z.string().uuid(),
        bags: qty,
        kg: qty,
        notes: z.string().nullable().optional(),
      })
      .parse,
  )
  .handler(async ({ data, context }) => {
    const { entryId } = await custodyIntake(sessionFromContext(context), {
      customerId: data.customerId,
      warehouseId: data.warehouseId,
      itemId: data.itemId,
      bags: data.bags,
      kg: data.kg,
      notes: data.notes ?? null,
    });
    return { ok: true as const, id: entryId };
  });

export const custodyIntakeMultiFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z
      .object({
        customerId: z.string().uuid(),
        warehouseId: z.string().uuid(),
        lines: z.array(lineSchema).min(1),
        notes: z.string().nullable().optional(),
      })
      .parse,
  )
  .handler(async ({ data, context }) => {
    const { docNumber } = await custodyIntakeMulti(sessionFromContext(context), {
      customerId: data.customerId,
      warehouseId: data.warehouseId,
      lines: data.lines.map(toDbLine),
      notes: data.notes ?? null,
    });
    return { ok: true as const, id: docNumber };
  });

export const custodyMillingFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z
      .object({
        customerId: z.string().uuid(),
        warehouseId: z.string().uuid(),
        grainItemId: z.string().uuid(),
        bagsOut: qty,
        kgOut: qty,
        outputs: z.array(lineSchema).min(1),
        notes: z.string().nullable().optional(),
        grainTypeId: z.string().uuid().nullable().optional(),
      })
      .parse,
  )
  .handler(async ({ data, context }) => {
    const { docNumber } = await custodyMilling(sessionFromContext(context), {
      customerId: data.customerId,
      warehouseId: data.warehouseId,
      grainItemId: data.grainItemId,
      bagsOut: data.bagsOut,
      kgOut: data.kgOut,
      outputs: data.outputs.map(toDbLine),
      notes: data.notes ?? null,
      grainTypeId: data.grainTypeId ?? null,
    });
    return { ok: true as const, id: docNumber };
  });

export const custodyMillingMultiFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z
      .object({
        customerId: z.string().uuid(),
        warehouseId: z.string().uuid(),
        grains: z.array(lineSchema).min(1),
        outputs: z.array(lineSchema).min(1),
        notes: z.string().nullable().optional(),
      })
      .parse,
  )
  .handler(async ({ data, context }) => {
    const { docNumber } = await custodyMillingMulti(sessionFromContext(context), {
      customerId: data.customerId,
      warehouseId: data.warehouseId,
      grains: data.grains.map(toDbLine),
      outputs: data.outputs.map(toDbLine),
      notes: data.notes ?? null,
    });
    return { ok: true as const, id: docNumber };
  });

export const custodyDeliveryFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z
      .object({
        customerId: z.string().uuid(),
        warehouseId: z.string().uuid(),
        lines: z.array(lineSchema).min(1),
        notes: z.string().nullable().optional(),
      })
      .parse,
  )
  .handler(async ({ data, context }) => {
    const { docNumber } = await custodyDelivery(sessionFromContext(context), {
      customerId: data.customerId,
      warehouseId: data.warehouseId,
      lines: data.lines.map(toDbLine),
      notes: data.notes ?? null,
    });
    return { ok: true as const, id: docNumber };
  });

export const custodyAdjustmentFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z
      .object({
        customerId: z.string().uuid(),
        warehouseId: z.string().uuid(),
        itemId: z.string().uuid(),
        bagsDelta: z.number(),
        kgDelta: z.number(),
        reason: z.string().min(1),
      })
      .parse,
  )
  .handler(async ({ data, context }) => {
    const { entryId } = await custodyAdjustment(sessionFromContext(context), data);
    return { ok: true as const, id: entryId };
  });

export const custodyLinkInvoiceFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ entryId: z.string().uuid(), invoiceId: z.string().uuid() }).parse)
  .handler(async ({ data, context }) =>
    custodyLinkInvoice(sessionFromContext(context), data.entryId, data.invoiceId),
  );

export const millingDocumentProcessFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z
      .object({
        documentId: z.string().uuid(),
        grainItemId: z.string().uuid(),
        bagsOut: qty,
        kgOut: qty,
        outputs: z.array(lineSchema).min(1),
        notes: z.string().nullable().optional(),
      })
      .parse,
  )
  .handler(async ({ data, context }) => {
    const { docNumber } = await millingDocumentProcess(sessionFromContext(context), {
      documentId: data.documentId,
      grainItemId: data.grainItemId,
      bagsOut: data.bagsOut,
      kgOut: data.kgOut,
      outputs: data.outputs.map(toDbLine),
      notes: data.notes ?? null,
    });
    return { ok: true as const, id: docNumber };
  });

export const millingDocumentDeliveryFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z
      .object({
        documentId: z.string().uuid(),
        lines: z.array(lineSchema).min(1),
        notes: z.string().nullable().optional(),
      })
      .parse,
  )
  .handler(async ({ data, context }) => {
    const { docNumber } = await millingDocumentDelivery(sessionFromContext(context), {
      documentId: data.documentId,
      lines: data.lines.map(toDbLine),
      notes: data.notes ?? null,
    });
    return { ok: true as const, id: docNumber };
  });

const splitSchema = z.object({
  method: z.string(),
  amount: z.number(),
  cashbox_id: z.string().uuid().nullable().optional(),
  bank_account_id: z.string().uuid().nullable().optional(),
  payment_method_id: z.string().nullable().optional(),
  reference: z.string().nullable().optional(),
});

export const createMillingServiceDocumentFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z
      .object({
        customerId: z.string().uuid(),
        warehouseId: z.string().uuid(),
        grains: z.array(lineSchema).min(1),
        serviceItemId: z.string().uuid(),
        serviceTotal: z.number().min(0),
        discount: z.number().min(0).optional(),
        paymentMethod: z.string(),
        paid: z.number().min(0),
        paymentSplits: z.array(splitSchema).nullable().optional(),
        notes: z.string().nullable().optional(),
        billingBasis: z.enum(["PER_BAG", "PER_KG"]),
        feeQuantity: z.number().positive(),
      })
      .parse,
  )
  .handler(async ({ data, context }) =>
    createMillingServiceDocument(sessionFromContext(context), {
      customerId: data.customerId,
      warehouseId: data.warehouseId,
      grains: data.grains.map(toDbLine),
      serviceItemId: data.serviceItemId,
      serviceTotal: data.serviceTotal,
      discount: data.discount ?? 0,
      paymentMethod: data.paymentMethod,
      paid: data.paid,
      paymentSplits: data.paymentSplits ?? null,
      notes: data.notes ?? null,
      billingBasis: data.billingBasis,
      feeQuantity: data.feeQuantity,
    }),
  );

function toDbLine(l: { itemId: string; bags: number; kg: number }) {
  return { item_id: l.itemId, bags: l.bags, kg: l.kg };
}
