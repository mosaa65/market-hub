export function formatUnitLabel(
  name: string | null | undefined,
  shortName?: string | null,
  fallback = "",
): string {
  const fullName = name?.trim();
  const abbreviation = shortName?.trim();
  if (!fullName) return abbreviation || fallback;
  if (
    !abbreviation ||
    fullName.localeCompare(abbreviation, undefined, { sensitivity: "accent" }) === 0
  )
    return fullName;
  return `${fullName} (${abbreviation})`;
}
