import type { SidebarViewGroup } from "@/lib/navigation";

export function groupTitle(group: Pick<SidebarViewGroup, "titleAr" | "titleEn">, isAr: boolean) {
  return isAr ? group.titleAr : group.titleEn;
}

/** «شاشة واحدة / شاشتان / 3 شاشات / 12 شاشة» — Arabic counting rules. */
export function screensLabel(count: number, isAr: boolean) {
  if (!isAr) return `${count} ${count === 1 ? "screen" : "screens"}`;
  if (count === 1) return "شاشة واحدة";
  if (count === 2) return "شاشتان";
  return `${count} ${count <= 10 ? "شاشات" : "شاشة"}`;
}
