/**
 * Transport (NestJS) — Server Functions لنطاق تكاليف المشتريات الإضافية (Landed Costs).
 */
import { nestApi } from "@/lib/api/nest-client";

export const getLandedCostCandidatesFn = async (args: { data: any }) => {
  return nestApi.purchasing.getLandedCostCandidates(args.data);
};

export const previewLandedCostAllocationFn = async (args: { data: any }) => {
  return nestApi.purchasing.previewLandedCostAllocation(args.data);
};

export const createLandedCostVoucherFn = async (args: { data: any }) => {
  return nestApi.purchasing.createLandedCostVoucher(args.data);
};

export const postLandedCostVoucherFn = async (args: { data: { voucherId: string } }) => {
  return nestApi.purchasing.postLandedCostVoucher(args.data);
};
