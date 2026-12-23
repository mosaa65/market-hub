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
  const res = await nestApi.milling.custodyMilling({
    ...args.data,
    dieselProductId: args.data.dieselProductId || null,
    dieselQuantity: args.data.dieselQuantity ?? 0,
    directLaborCost: args.data.directLaborCost ?? 0,
  });
  return { ok: true as const, id: res.referenceNumber };
};

export const custodyMillingMultiFn = async (args: { data: any }) => {
  const { idempotencyKey, ...data } = args.data ?? {};
  const res = await nestApi.milling.custodyMillingMulti({
    ...data,
    // الـDTO يسمّي مفتاح التكرار requestId — كان يُرسل باسم idempotencyKey فيُتجاهل.
    requestId: idempotencyKey ?? data.requestId ?? undefined,
    dieselProductId: data.dieselProductId || null,
    dieselQuantity: data.dieselQuantity ?? 0,
    directLaborCost: data.directLaborCost ?? 0,
    fee: data.fee ?? null,
    packaging: data.packaging ?? [],
    bagExchange: data.bagExchange ?? null,
    documentDate: data.documentDate ?? null,
  });
  return {
    ok: true as const,
    id: res.referenceNumber,
    fee: {
      invoiceId: res.invoiceId ?? null,
      invoiceNumber: res.invoiceNumber ?? null,
      feeQuantity: Number(res.feeQuantity ?? 0),
      prepaidApplied: Number(res.prepaidApplied ?? 0),
      total: Number(res.total ?? 0),
      paid: Number(res.paid ?? 0),
      advanceApplied: Number(res.advanceApplied ?? 0),
      remaining: Number(res.remaining ?? 0),
    },
  };
};

export const custodyDeliveryFn = async (args: { data: any }) => {
  const res = await nestApi.milling.custodyDeliveryBatch({
    customerId: args.data.customerId,
    warehouseId: args.data.warehouseId,
    lines: args.data.lines ?? [],
    notes: args.data.notes ?? null,
    documentDate: args.data.documentDate ?? null,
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
    dieselProductId: args.data.dieselProductId || null,
    dieselQuantity: args.data.dieselQuantity ?? 0,
    directLaborCost: args.data.directLaborCost ?? 0,
    notes: args.data.notes ?? null,
    requestId: args.data.idempotencyKey ?? args.data.requestId ?? undefined,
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
    cashboxId: d.cashboxId ?? null,
    bankAccountId: d.bankAccountId ?? null,
    paymentMethodId: d.paymentMethodId ?? null,
    paymentReference: d.paymentReference ?? null,
    paid: d.paid ?? 0,
    paymentSplits: d.paymentSplits ?? null,
    notes: d.notes ?? null,
    billingBasis: d.billingBasis ?? "PER_KG",
    feeQuantity: d.feeQuantity ?? 0,
    documentDate: d.documentDate ?? null,
  });
  return {
    ok: true as const,
    id: res.documentId,
    document_id: res.documentId,
    invoice_id: res.invoiceId,
    invoice_number: res.invoiceNumber,
    document_number: res.documentNumber,
    paid: res.paid,
    advance_applied: res.advanceApplied,
    remaining: res.remaining,
  };
};

export const getMillingIntakeEditContextFn = async (documentId: string) => {
  return nestApi.milling.getIntakeEditContext(documentId);
};

export const getMillingIntakeRevisionsFn = async (documentId: string) => {
  return nestApi.milling.getIntakeRevisions(documentId);
};

export const updateMillingIntakeFn = async (documentId: string, data: any) => {
  return nestApi.milling.updateIntake(documentId, data);
};

export const getMillingDeliveryEditContextFn = async (idOrDocNumber: string) => {
  return nestApi.milling.getDeliveryEditContext(idOrDocNumber);
};

export const getMillingDeliveryRevisionsFn = async (idOrDocNumber: string) => {
  return nestApi.milling.getDeliveryRevisions(idOrDocNumber);
};

export const updateMillingDeliveryFn = async (idOrDocNumber: string, data: any) => {
  return nestApi.milling.updateDelivery(idOrDocNumber, data);
};

export const getMillingOperationEditContextFn = async (operationNumber: string) => {
  return nestApi.milling.getOperationEditContext(operationNumber);
};

export const getMillingOperationRevisionsFn = async (operationNumber: string) => {
  return nestApi.milling.getOperationRevisions(operationNumber);
};

export const updateMillingOperationFn = async (operationNumber: string, data: any) => {
  return nestApi.milling.updateOperation(operationNumber, data);
};

export const reverseMillingOperationFn = async (operationNumber: string, reason: string) => {
  return nestApi.milling.reverseOperation({ operationNumber, reason });
};
