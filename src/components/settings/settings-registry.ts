import React from "react";
import type { LucideIcon } from "lucide-react";
import { ROUTE_BY_ID } from "@/lib/navigation/route-registry";
import { routeIcon } from "@/lib/navigation/route-icons";
import { CompanySection } from "./sections/company-section";
import { CurrenciesSection } from "./sections/currencies-section";
import { ExchangeRatesSection } from "./sections/exchange-rates-section";
import { DocumentNumberingSection } from "./sections/document-numbering-section";
import { PrintingSection } from "./sections/printing-section";
import { ReportIdentitySection } from "./sections/report-identity-section";
import { CatalogSection } from "./sections/catalog-section";
import { StockSettingsSection } from "./sections/stock-settings-section";
import { SubscriptionSection } from "./sections/subscription-section";
import { AppearanceSection } from "./sections/appearance-section";
import { TableAppearanceSection } from "./sections/table-appearance-section";
import { NumberFormatSection } from "./sections/number-format-section";
import { BackupSection } from "@/components/settings/sections/backup-section";
import { SidebarNavigationSection } from "./sections/sidebar-navigation-section";
import { CommunicationSection } from "./sections/communication-section";

export type SettingsSectionId = string;

export interface SettingsSectionMeta {
  id: SettingsSectionId;
  /** Entry in the central route registry this section is reached by. */
  routeId: string;
  titleAr: string;
  titleEn: string;
  descriptionAr: string;
  descriptionEn: string;
  icon: LucideIcon;
  badgeAr?: string;
  badgeEn?: string;
  component: React.ComponentType<any>;
}

const registry = new Map<SettingsSectionId, SettingsSectionMeta>();

/**
 * Registers a settings screen.
 *
 * Titles, descriptions and icons are NOT written here: they are read from the
 * central route registry entry (`routeId`). The main sidebar, the settings
 * sidebar, the header search and the command palette therefore always show the
 * exact same name for the same screen — renaming happens in one place.
 */
function registerSettingsSection(meta: {
  id: SettingsSectionId;
  routeId: string;
  component: React.ComponentType<any>;
  badgeAr?: string;
  badgeEn?: string;
}) {
  const route = ROUTE_BY_ID[meta.routeId];
  if (!route) {
    throw new Error(`Settings section "${meta.id}" points to unknown route "${meta.routeId}"`);
  }
  registry.set(meta.id, {
    ...meta,
    titleAr: route.titleAr,
    titleEn: route.titleEn,
    descriptionAr: route.descriptionAr,
    descriptionEn: route.descriptionEn,
    icon: routeIcon(meta.routeId),
  });
}

export function getRegisteredSettingsSections(): SettingsSectionMeta[] {
  return Array.from(registry.values());
}

export function getSettingsSection(id: SettingsSectionId): SettingsSectionMeta | undefined {
  return registry.get(id);
}

/** The section shown when /settings is opened without `?section=`. */
export function getDefaultSettingsSectionId(): SettingsSectionId {
  return getRegisteredSettingsSections()[0]?.id ?? "company";
}

// Registration order == display order (same order as the main sidebar).
registerSettingsSection({ id: "company", routeId: "company-settings", component: CompanySection });
registerSettingsSection({
  id: "currencies",
  routeId: "currencies-settings",
  component: CurrenciesSection,
});
registerSettingsSection({
  id: "exchange-rates",
  routeId: "exchange-rates-settings",
  component: ExchangeRatesSection,
});
registerSettingsSection({
  id: "document-numbering",
  routeId: "document-numbering-settings",
  component: DocumentNumberingSection,
});
registerSettingsSection({
  id: "printing",
  routeId: "printing-settings",
  component: PrintingSection,
});
registerSettingsSection({
  id: "report-identity",
  routeId: "report-identity-settings",
  component: ReportIdentitySection,
});
registerSettingsSection({
  id: "communication",
  routeId: "communication-settings",
  component: CommunicationSection,
});
registerSettingsSection({
  id: "stock-settings",
  routeId: "stock-settings",
  component: StockSettingsSection,
});
registerSettingsSection({ id: "catalog", routeId: "catalog-settings", component: CatalogSection });
registerSettingsSection({
  id: "number-format",
  routeId: "number-format-settings",
  component: NumberFormatSection,
});
registerSettingsSection({
  id: "appearance",
  routeId: "appearance-settings",
  component: AppearanceSection,
});
registerSettingsSection({
  id: "table-appearance",
  routeId: "table-appearance-settings",
  component: TableAppearanceSection,
});
registerSettingsSection({
  id: "sidebar-navigation",
  routeId: "sidebar-navigation-settings",
  component: SidebarNavigationSection,
});
registerSettingsSection({
  id: "backup",
  routeId: "backup-settings",
  component: BackupSection,
});
registerSettingsSection({
  id: "subscription",
  routeId: "subscription-settings",
  component: SubscriptionSection,
  badgeAr: "مؤسسات",
  badgeEn: "Enterprise",
});
