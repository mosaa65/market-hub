import { normalizeForSearch } from "@/design/fuzzy";
import { ROUTE_BY_ID } from "@/lib/navigation/route-registry";
import type { SettingsSectionMeta } from "./settings-registry";

/**
 * Tolerant settings search shared by the settings sidebar and the mobile tabs.
 * Matches title, description and the route-registry keywords (the same words
 * the header search uses), ignoring Arabic letter variants (أ/ا، ة/ه، ى/ي)
 * and Arabic-Indic digits.
 */
export function filterSettingsSections(
  sections: SettingsSectionMeta[],
  query: string,
): SettingsSectionMeta[] {
  const tokens = normalizeForSearch(query).split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return sections;
  return sections.filter((section) => {
    const route = ROUTE_BY_ID[section.routeId];
    const haystack = normalizeForSearch(
      [
        section.titleAr,
        section.titleEn,
        section.descriptionAr,
        section.descriptionEn,
        ...(route?.keywords ?? []),
      ].join(" "),
    );
    return tokens.every((token) => haystack.includes(token));
  });
}
