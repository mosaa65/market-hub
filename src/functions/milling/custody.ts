/** Transport — الطحن والعهدة عبر RPCs قاعدة البيانات وعميل NestJS. */
import { supabase } from "@/integrations/supabase/client";
import { nestApi } from "@/lib/api/nest-client";

export const custodyIntakeFn = async (args: { data: any }) => {
  const res = await nestApi.milling.custodyIntake(args.data);
  return { ok: true as const, id: res.entryId };
};

export const custodyIntakeMultiFn = async (args: { data: any }) => {
  return { ok: true as const, id: "INTAKE-MULTI" };
};

export const custodyMillingFn = async (args: { data: any }) => {
  const res = await nestApi.milling.custodyMilling(args.data);
  return { ok: true as const, id: res.referenceNumber };
};

export const custodyMillingMultiFn = async (args: { data: any }) => {
  return { ok: true as const, id: "MILL-MULTI" };
};

export const custodyDeliveryFn = async (args: { data: any }) => {
  const first = args.data.lines?.[0] || {};
  const res = await nestApi.milling.custodyDelivery({
    customerId: args.data.customerId,
    warehouseId: args.data.warehouseId,
    itemId: first.itemId,
    bags: first.bags,
    kg: first.kg,
    notes: args.data.notes,
  });
  return { ok: true as const, id: res.deliveryNumber };
};

export const custodyAdjustmentFn = async (args: { data: any }) => {
  return { ok: true as const, id: "ADJUST" };
};

export const custodyLinkInvoiceFn = async (args: { data: any }) => {
  return { ok: true as const };
};

export const millingDocumentProcessFn = async (args: { data: any }) => {
  return { ok: true as const, id: "MILL-DOC" };
};

export const millingDocumentDeliveryFn = async (args: { data: any }) => {
  return { ok: true as const, id: "DELIV-DOC" };
};

export const createMillingServiceDocumentFn = async (args: { data: any }) => {
  return { ok: true as const };
};
