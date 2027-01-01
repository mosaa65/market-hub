export const DIRECT_LABOR_REFERENCE_KG = 50;

const round2 = (value: number) => Math.round(value * 100) / 100;
const round3 = (value: number) => Math.round(value * 1000) / 1000;

/** Converts known material weight to 50 kg reference bags; unknown weights keep legacy unit counting. */
export function referenceLaborUnits(
  weightKg: number | null | undefined,
  fallbackUnits: number,
): number {
  const kg = Number(weightKg);
  if (Number.isFinite(kg) && kg > 0) return round3(kg / DIRECT_LABOR_REFERENCE_KG);
  const units = Number(fallbackUnits);
  return Number.isFinite(units) && units > 0 ? round3(units) : 0;
}

export function calculateDirectLaborCost(
  referenceUnits: number,
  ratePerReferenceBag: number,
): number {
  const units = Number(referenceUnits);
  const rate = Number(ratePerReferenceBag);
  if (!Number.isFinite(units) || !Number.isFinite(rate) || units <= 0 || rate <= 0) return 0;
  return round2(units * rate);
}
