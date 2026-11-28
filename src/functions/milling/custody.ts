/** Transport — الطحن والعهدة عبر عميل NestJS (B1: جسور حقيقية بلا نجاح زائف). */
import { nestApi } from "@/lib/api/nest-client";

export const custodyIntakeFn = async (args: { data: any }) => {
  const res = await nestApi.milling.custodyIntake(args.data);
  return { ok: true as const, id: res.entryId };
};

export const custodyIntakeMultiFn = async (args: { data: any }) => {
  const res = await nestApi.milling.custodyIntakeMulti(args.data);
  return { ok: true as const, id: res.receiptNumber };
};

export const custodyMillingFn = async (args: { data: any }) => {
  const res = await nestApi.milling.custodyMilling(args.data);
  return { ok: true as const, id: res.referenceNumber };
};

export const custodyMillingMultiFn = async (args: { data: any }) => {
  const res = await nestApi.milling.custodyMillingMulti(args.data);
  return { ok: true as const, id: res.referenceNumber };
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
  const res = await nestApi.milling.custodyAdjustment({
    customerId: args.data.customerId,
    warehouseId: args.data.warehouseId,
    itemId: args.data.itemId,
    bagsDelta: args.data.bagsDelta ?? 0,
    kgDelta: args.data.kgDelta ?? 0,
    reason: args.data.reason,
  });
  return { ok: true as const, id: res.entryId };
};

export const custodyLinkInvoiceFn = async (args: { data: any }) => {
  await nestApi.milling.linkDocumentInvoice({
    documentId: args.data.documentId,
    invoiceId: args.data.invoiceId,
  });
  return { ok: true as const };
};

export const millingDocumentProcessFn = async (args: { data: any }) => {
  const res = await nestApi.milling.documentProcess({
    documentId: args.data.documentId,
    grainItemId: args.data.grainItemId,
    bagsOut: args.data.bagsOut ?? 0,
    kgOut: args.data.kgOut ?? 0,
    outputs: args.data.outputs ?? [],
    notes: args.data.notes ?? null,
  });
  return { ok: true as const, id: res.referenceNumber };
};

export const millingDocumentDeliveryFn = async (args: { data: any }) => {
  const res = await nestApi.milling.documentDelivery({
    documentId: args.data.documentId,
    lines: args.data.lines ?? [],
    notes: args.data.notes ?? null,
  });
  return { ok: true as const, id: res.deliveryNumber };
};

export const createMillingServiceDocumentFn = async (args: { data: any }) => {
  const d = args.data ?? {};
  const res = await nestApi.milling.createServiceDocument({
    customerId: d.customerId,
    warehouseId: d.warehouseId,
    grains: d.grains ?? [],
    serviceItemId: d.serviceItemId,
    serviceTotal: d.serviceTotal ?? 0,
    discount: d.discount ?? 0,
    paymentMethod: d.paymentMethod,
    paid: d.paid ?? 0,
    paymentMethodId: d.paymentMethodId ?? null,
    paymentSplits: d.paymentSplits ?? null,
    notes: d.notes ?? null,
    billingBasis: d.billingBasis ?? "PER_KG",
    feeQuantity: d.feeQuantity ?? 0,
  });
  return {
    ok: true as const,
    id: res.documentId,
    document_id: res.documentId,
    invoice_id: res.invoiceId,
    invoice_number: res.invoiceNumber,
    document_number: res.documentNumber,
  };
};
