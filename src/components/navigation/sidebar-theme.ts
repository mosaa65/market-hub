/**
 * Sidebar colour tokens — one source for the sidebar, its explorer header and
 * the live preview in «تخصيص القائمة الجانبية».
 *
 * Every class is a literal string so Tailwind can see it. Transitions in the
 * sidebar are colour-only on purpose: animating `all`/`transform` on 100+ rows
 * made scrolling feel heavy on mid-range laptops and phones.
 */
import type { SidebarPreferences } from "@/lib/navigation/sidebar-preferences";
import type { SidebarStyleKey } from "@/lib/navigation/sidebar-views";

export interface SidebarTone {
  /** Icon tile, resting. */
  box: string;
  /** Icon tile on the open page. */
  boxActive: string;
  /** Plain coloured text/icon. */
  text: string;
  /** Row background of the open page. */
  row: string;
  /** Start-edge indicator of the open page. */
  bar: string;
  /** Small dot (counts, legends). */
  dot: string;
  /** Gradient start for module headers (`bg-gradient-to-b {glow} to-transparent`). */
  glow: string;
}

export const SIDEBAR_TONE_NAMES = [
  "lime",
  "emerald",
  "green",
  "teal",
  "cyan",
  "sky",
  "blue",
  "indigo",
  "violet",
  "purple",
  "fuchsia",
  "pink",
  "rose",
  "red",
  "orange",
  "amber",
  "yellow",
  "slate",
] as const;
export type SidebarToneName = (typeof SIDEBAR_TONE_NAMES)[number] | "primary" | "onBrand";

export const SIDEBAR_TONES: Record<SidebarToneName, SidebarTone> = {
  primary: {
    box: "bg-primary/12 text-primary",
    boxActive: "bg-primary/22 text-primary ring-1 ring-primary/35",
    text: "text-primary",
    row: "bg-primary/10",
    bar: "bg-primary",
    dot: "bg-primary",
    glow: "from-primary/16",
  },
  onBrand: {
    box: "bg-white/14 text-white",
    boxActive: "bg-white text-slate-900 shadow-sm",
    text: "text-white",
    row: "bg-white/16",
    bar: "bg-white",
    dot: "bg-white",
    glow: "from-white/14",
  },
  lime: {
    box: "bg-lime-500/12 text-lime-600 dark:text-lime-400",
    boxActive: "bg-lime-500/22 text-lime-700 ring-1 ring-lime-500/35 dark:text-lime-300",
    text: "text-lime-600 dark:text-lime-400",
    row: "bg-lime-500/10",
    bar: "bg-lime-500",
    dot: "bg-lime-500",
    glow: "from-lime-500/16",
  },
  emerald: {
    box: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400",
    boxActive:
      "bg-emerald-500/22 text-emerald-700 ring-1 ring-emerald-500/35 dark:text-emerald-300",
    text: "text-emerald-600 dark:text-emerald-400",
    row: "bg-emerald-500/10",
    bar: "bg-emerald-500",
    dot: "bg-emerald-500",
    glow: "from-emerald-500/16",
  },
  green: {
    box: "bg-green-500/12 text-green-600 dark:text-green-400",
    boxActive: "bg-green-500/22 text-green-700 ring-1 ring-green-500/35 dark:text-green-300",
    text: "text-green-600 dark:text-green-400",
    row: "bg-green-500/10",
    bar: "bg-green-500",
    dot: "bg-green-500",
    glow: "from-green-500/16",
  },
  teal: {
    box: "bg-teal-500/12 text-teal-600 dark:text-teal-400",
    boxActive: "bg-teal-500/22 text-teal-700 ring-1 ring-teal-500/35 dark:text-teal-300",
    text: "text-teal-600 dark:text-teal-400",
    row: "bg-teal-500/10",
    bar: "bg-teal-500",
    dot: "bg-teal-500",
    glow: "from-teal-500/16",
  },
  cyan: {
    box: "bg-cyan-500/12 text-cyan-600 dark:text-cyan-400",
    boxActive: "bg-cyan-500/22 text-cyan-700 ring-1 ring-cyan-500/35 dark:text-cyan-300",
    text: "text-cyan-600 dark:text-cyan-400",
    row: "bg-cyan-500/10",
    bar: "bg-cyan-500",
    dot: "bg-cyan-500",
    glow: "from-cyan-500/16",
  },
  sky: {
    box: "bg-sky-500/12 text-sky-600 dark:text-sky-400",
    boxActive: "bg-sky-500/22 text-sky-700 ring-1 ring-sky-500/35 dark:text-sky-300",
    text: "text-sky-600 dark:text-sky-400",
    row: "bg-sky-500/10",
    bar: "bg-sky-500",
    dot: "bg-sky-500",
    glow: "from-sky-500/16",
  },
  blue: {
    box: "bg-blue-500/12 text-blue-600 dark:text-blue-400",
    boxActive: "bg-blue-500/22 text-blue-700 ring-1 ring-blue-500/35 dark:text-blue-300",
    text: "text-blue-600 dark:text-blue-400",
    row: "bg-blue-500/10",
    bar: "bg-blue-500",
    dot: "bg-blue-500",
    glow: "from-blue-500/16",
  },
  indigo: {
    box: "bg-indigo-500/12 text-indigo-600 dark:text-indigo-400",
    boxActive: "bg-indigo-500/22 text-indigo-700 ring-1 ring-indigo-500/35 dark:text-indigo-300",
    text: "text-indigo-600 dark:text-indigo-400",
    row: "bg-indigo-500/10",
    bar: "bg-indigo-500",
    dot: "bg-indigo-500",
    glow: "from-indigo-500/16",
  },
  violet: {
    box: "bg-violet-500/12 text-violet-600 dark:text-violet-400",
    boxActive: "bg-violet-500/22 text-violet-700 ring-1 ring-violet-500/35 dark:text-violet-300",
    text: "text-violet-600 dark:text-violet-400",
    row: "bg-violet-500/10",
    bar: "bg-violet-500",
    dot: "bg-violet-500",
    glow: "from-violet-500/16",
  },
  purple: {
    box: "bg-purple-500/12 text-purple-600 dark:text-purple-400",
    boxActive: "bg-purple-500/22 text-purple-700 ring-1 ring-purple-500/35 dark:text-purple-300",
    text: "text-purple-600 dark:text-purple-400",
    row: "bg-purple-500/10",
    bar: "bg-purple-500",
    dot: "bg-purple-500",
    glow: "from-purple-500/16",
  },
  fuchsia: {
    box: "bg-fuchsia-500/12 text-fuchsia-600 dark:text-fuchsia-400",
    boxActive:
      "bg-fuchsia-500/22 text-fuchsia-700 ring-1 ring-fuchsia-500/35 dark:text-fuchsia-300",
    text: "text-fuchsia-600 dark:text-fuchsia-400",
    row: "bg-fuchsia-500/10",
    bar: "bg-fuchsia-500",
    dot: "bg-fuchsia-500",
    glow: "from-fuchsia-500/16",
  },
  pink: {
    box: "bg-pink-500/12 text-pink-600 dark:text-pink-400",
    boxActive: "bg-pink-500/22 text-pink-700 ring-1 ring-pink-500/35 dark:text-pink-300",
    text: "text-pink-600 dark:text-pink-400",
    row: "bg-pink-500/10",
    bar: "bg-pink-500",
    dot: "bg-pink-500",
    glow: "from-pink-500/16",
  },
  rose: {
    box: "bg-rose-500/12 text-rose-600 dark:text-rose-400",
    boxActive: "bg-rose-500/22 text-rose-700 ring-1 ring-rose-500/35 dark:text-rose-300",
    text: "text-rose-600 dark:text-rose-400",
    row: "bg-rose-500/10",
    bar: "bg-rose-500",
    dot: "bg-rose-500",
    glow: "from-rose-500/16",
  },
  red: {
    box: "bg-red-500/12 text-red-600 dark:text-red-400",
    boxActive: "bg-red-500/22 text-red-700 ring-1 ring-red-500/35 dark:text-red-300",
    text: "text-red-600 dark:text-red-400",
    row: "bg-red-500/10",
    bar: "bg-red-500",
    dot: "bg-red-500",
    glow: "from-red-500/16",
  },
  orange: {
    box: "bg-orange-500/12 text-orange-600 dark:text-orange-400",
    boxActive: "bg-orange-500/22 text-orange-700 ring-1 ring-orange-500/35 dark:text-orange-300",
    text: "text-orange-600 dark:text-orange-400",
    row: "bg-orange-500/10",
    bar: "bg-orange-500",
    dot: "bg-orange-500",
    glow: "from-orange-500/16",
  },
  amber: {
    box: "bg-amber-500/12 text-amber-600 dark:text-amber-400",
    boxActive: "bg-amber-500/22 text-amber-700 ring-1 ring-amber-500/35 dark:text-amber-300",
    text: "text-amber-600 dark:text-amber-400",
    row: "bg-amber-500/10",
    bar: "bg-amber-500",
    dot: "bg-amber-500",
    glow: "from-amber-500/16",
  },
  yellow: {
    box: "bg-yellow-500/12 text-yellow-600 dark:text-yellow-400",
    boxActive: "bg-yellow-500/22 text-yellow-700 ring-1 ring-yellow-500/35 dark:text-yellow-300",
    text: "text-yellow-600 dark:text-yellow-400",
    row: "bg-yellow-500/10",
    bar: "bg-yellow-500",
    dot: "bg-yellow-500",
    glow: "from-yellow-500/16",
  },
  slate: {
    box: "bg-slate-500/12 text-slate-600 dark:text-slate-400",
    boxActive: "bg-slate-500/22 text-slate-700 ring-1 ring-slate-500/35 dark:text-slate-300",
    text: "text-slate-600 dark:text-slate-400",
    row: "bg-slate-500/10",
    bar: "bg-slate-500",
    dot: "bg-slate-500",
    glow: "from-slate-500/16",
  },
};

/** Default colour of each section family. */
export const SIDEBAR_CATEGORY_TONE: Record<SidebarStyleKey, SidebarToneName> = {
  command_center: "primary",
  milling: "orange",
  production: "yellow",
  sales: "lime",
  customers: "indigo",
  procurement: "amber",
  suppliers: "rose",
  vouchers: "emerald",
  inventory: "cyan",
  catalog: "pink",
  expenses: "fuchsia",
  treasury: "sky",
  finance: "violet",
  opening_balances: "purple",
  owner_drawings: "green",
  hr: "teal",
  reports: "blue",
  statements: "teal",
  admin: "red",
  settings: "slate",
};

export function isSidebarToneName(value: string | undefined): value is SidebarToneName {
  return Boolean(value && value in SIDEBAR_TONES);
}

/** Resolves the tone of a section from the user's colour preferences. */
export function getSidebarTone(
  styleCategory: SidebarStyleKey,
  groupKey: string,
  preferences: Pick<SidebarPreferences, "iconColorMode" | "customIconColors" | "surface">,
): SidebarTone {
  if (preferences.surface === "brand") return SIDEBAR_TONES.onBrand;
  if (preferences.iconColorMode === "system") return SIDEBAR_TONES.primary;
  const custom = preferences.customIconColors[groupKey];
  if (preferences.iconColorMode === "custom" && isSidebarToneName(custom)) {
    return SIDEBAR_TONES[custom];
  }
  return SIDEBAR_TONES[SIDEBAR_CATEGORY_TONE[styleCategory] ?? "primary"];
}

/** Root attributes that paint the sidebar surface (see `.vx-sidebar` in styles.css). */
export function sidebarSurfaceProps(surface: SidebarPreferences["surface"]) {
  return {
    "data-surface": surface,
    // Brand and midnight are dark surfaces: scoping `.dark` makes every
    // `dark:` variant and dark token apply inside the sidebar only.
    className: surface === "brand" || surface === "midnight" ? "dark" : undefined,
  };
}
