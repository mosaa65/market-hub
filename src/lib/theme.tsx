/* eslint-disable react-refresh/only-export-components */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { supabase } from "@/integrations/supabase/client";
import {
  ACCENT_STORAGE_KEY,
  ARCHIVE_STORAGE_KEY,
  CUSTOM_COLOR_STORAGE_KEY,
  DEFAULT_ACCENT_THEME,
  DEFAULT_COLOR_ARCHIVE,
  DEFAULT_CUSTOM_HEX,
  compatibleModeVariant,
  defaultModeVariantFor,
  GUEST_PREFERENCES_KEY,
  MODE_VARIANTS,
  THEME_SYNC_BROADCAST_CHANNEL,
  applyAccentThemeVariables,
  applyModeVariant,
  getUserThemeStorageKey,
  MODE_VARIANT_STORAGE_KEY,
  parseUserThemePreferences,
  readStoredAccentTheme,
  readStoredColorArchive,
  readStoredCustomHex,
  readStoredModeVariant,
  serializeUserThemePreferences,
  type AccentThemeId,
  type ArchivedColor,
  type ModeVariantId,
  type UserThemePreferences,
} from "./color-theme";
import {
  FONT_STORAGE_KEY,
  DEFAULT_FONT_THEME,
  readStoredFontTheme,
  applyFontTheme,
  FONT_FAMILY_BOOT_MAP,
  type FontThemeId,
} from "./font-theme";

export type Theme = "dark" | "light";

const STORAGE_KEY = "theme";
const DEFAULT_THEME: Theme = "light";

export type ThemeSyncStatus = "synced" | "syncing" | "local" | "error";

export interface ThemeContextValue {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;

  /** درجة عرض العرض الحالية (الافتراضي/الفخم/النقي/الرمادي/المعتم) */
  modeVariant: ModeVariantId;
  setModeVariant: (variant: ModeVariantId) => void;

  // نوع خط الواجهة
  fontTheme: FontThemeId;
  setFontTheme: (fontId: FontThemeId) => void;

  // Accent Themes & Custom Color System
  accentTheme: AccentThemeId;
  setAccentTheme: (id: AccentThemeId) => void;
  customColor: string;
  setCustomColor: (hex: string) => void;
  colorArchive: ArchivedColor[];
  addToArchive: (hex: string, name_ar?: string, name_en?: string) => void;
  removeFromArchive: (idOrHex: string) => void;
  resetArchive: () => void;

  // مزامنة المستخدم السحابية وتعدد الأجهزة
  userId: string | null;
  isCloudSynced: boolean;
  syncStatus: ThemeSyncStatus;
  lastSyncedAt: Date | null;
  forceSyncCloud: () => Promise<void>;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

/** قراءة السمة العامة من التخزين المحلي */
function readStoredTheme(): Theme {
  if (typeof window === "undefined") return DEFAULT_THEME;
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === "dark" || stored === "light") return stored;
  } catch {
    /* التخزين قد يكون محجوباً */
  }
  return DEFAULT_THEME;
}

/** قراءة التفضيلات المحلية للمستخدم المحدد أو الزائر */
function readPreferencesForUserOrGuest(userId: string | null): UserThemePreferences {
  if (typeof window === "undefined") {
    return {
      theme: DEFAULT_THEME,
      accentTheme: DEFAULT_ACCENT_THEME,
      customColor: DEFAULT_CUSTOM_HEX,
      colorArchive: DEFAULT_COLOR_ARCHIVE,
      modeVariant: defaultModeVariantFor(DEFAULT_THEME),
      fontTheme: DEFAULT_FONT_THEME,
      updatedAt: Date.now(),
    };
  }

  try {
    const key = userId ? getUserThemeStorageKey(userId) : GUEST_PREFERENCES_KEY;
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = parseUserThemePreferences(raw);
      if (parsed) return parsed;
    }
  } catch {
    /* ignore */
  }

  // fallback to root keys
  const theme = readStoredTheme();
  return {
    theme,
    accentTheme: readStoredAccentTheme(),
    customColor: readStoredCustomHex(),
    colorArchive: readStoredColorArchive(),
    modeVariant: readStoredModeVariant(theme),
    fontTheme: readStoredFontTheme(),
    updatedAt: Date.now(),
  };
}

/** حفظ التفضيلات محلياً وتحديث مفاتيح البداية السريعة */
function persistPreferencesLocally(userId: string | null, prefs: UserThemePreferences) {
  if (typeof window === "undefined") return;
  try {
    const key = userId ? getUserThemeStorageKey(userId) : GUEST_PREFERENCES_KEY;
    const serialized = serializeUserThemePreferences(prefs);
    localStorage.setItem(key, serialized);
    // شاشة الدخول (قبل الجلسة) تأخذ مظهر آخر مستخدم على هذا الجهاز، لا مظهراً
    // افتراضياً مختلفاً عن النظام.
    if (userId) localStorage.setItem(GUEST_PREFERENCES_KEY, serialized);

    // مفاتيح الإقلاع السريع (Zero-Flash pre-render boot script)
    localStorage.setItem(STORAGE_KEY, prefs.theme);
    localStorage.setItem(ACCENT_STORAGE_KEY, prefs.accentTheme);
    localStorage.setItem(CUSTOM_COLOR_STORAGE_KEY, prefs.customColor);
    localStorage.setItem(ARCHIVE_STORAGE_KEY, JSON.stringify(prefs.colorArchive));
    localStorage.setItem(
      MODE_VARIANT_STORAGE_KEY,
      compatibleModeVariant(prefs.theme, prefs.modeVariant),
    );
    localStorage.setItem(FONT_STORAGE_KEY, prefs.fontTheme || DEFAULT_FONT_THEME);
  } catch {
    /* quota or private mode */
  }
}

/** يطبّق السمة واللون على عنصر الجذر */
function applyTheme(
  theme: Theme,
  accentId: AccentThemeId = readStoredAccentTheme(),
  customHex: string = readStoredCustomHex(),
  modeVariant: ModeVariantId = readStoredModeVariant(theme),
  fontTheme: FontThemeId = readStoredFontTheme(),
): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.classList.toggle("dark", theme === "dark");
  root.classList.toggle("light", theme === "light");
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", theme === "dark" ? "#101218" : "#FDFDFE");

  // تطبيق درجة العرض (فخم/نقي/رمادي/معتم) — الافتراضي بدون كلاس
  applyModeVariant(compatibleModeVariant(theme, modeVariant));

  // تطبيق متغيرات لون الثيم
  applyAccentThemeVariables(accentId, theme, customHex);

  // تطبيق نوع الخط فورياً
  applyFontTheme(fontTheme);
}

/**
 * سكربت الحجب قبل الرسم (Zero-Flash Head Script).
 * يقرأ السمة الفاتحة/المظلمة ولون الثيم المخصص ويطبّقهما على <html> قبل أن يرسم المتصفح أي بكسل.
 */
export const THEME_BOOT_SCRIPT = `(function(){
  try {
    var t = localStorage.getItem("${STORAGE_KEY}");
    if (t !== "dark" && t !== "light") { t = "${DEFAULT_THEME}"; }
    var r = document.documentElement;
    r.classList.toggle("dark", t === "dark");
    r.classList.toggle("light", t === "light");
    r.dataset.theme = t;
    r.style.colorScheme = t;
    var m = document.querySelector('meta[name="theme-color"]');
    if (m) { m.setAttribute("content", t === "dark" ? "#101218" : "#FDFDFE"); }

    // نوع الخط المختار (تطبيق فوري قبل الرسم لمنع وميض الخطوط)
    var f = localStorage.getItem("${FONT_STORAGE_KEY}") || "${DEFAULT_FONT_THEME}";
    r.dataset.fontTheme = f;
    var fm = ${JSON.stringify(FONT_FAMILY_BOOT_MAP)};
    if (fm && fm[f]) {
      r.style.setProperty("--font-active-arabic", fm[f]);
      r.style.setProperty("--font-arabic", fm[f]);
    }

    // درجة العرض الافتراضية: أبيض بورسلان للنهار ورمادي فحمي لليل.
    var v = localStorage.getItem("${MODE_VARIANT_STORAGE_KEY}") || (t === "dark" ? "slate" : "porcelain");
    var vc = { "porcelain": "light-porcelain", "luxe": "light-luxe", "pure": "light-pure", "sand": "light-sand", "mist": "light-mist", "slate": "dark-slate", "deep": "dark-deep", "navy": "dark-navy", "cocoa": "dark-cocoa" };
    var vb = { "porcelain": "light", "luxe": "light", "pure": "light", "sand": "light", "mist": "light", "slate": "dark", "deep": "dark", "navy": "dark", "cocoa": "dark" };
    if (vb[v] && vb[v] !== t) { v = t === "dark" ? "slate" : "porcelain"; }
    // لا تضف كلاس الدرجة إلا إذا كان وضعها الأساسي مطابقاً للسمة الحالية،
    // وإلا يبقى كلاس فاتح فوق .dark (أو العكس) فينكسر التباين.
    if (vc[v] && vb[v] === t) { r.classList.add(vc[v]); }
    r.dataset.modeVariant = v;

    var a = localStorage.getItem("${ACCENT_STORAGE_KEY}") || "${DEFAULT_ACCENT_THEME}";
    r.dataset.accent = a;

    var presets = {
      emerald: {
        dark: { p: "oklch(0.68 0.20 155)", fg: "oklch(1 0 0)", r: "oklch(0.68 0.20 155 / 0.6)", sp: "oklch(0.68 0.20 155)", tp: "oklch(0.68 0.20 155 / 0.20)", tf: "oklch(0.85 0.15 155)", ti: "oklch(0.68 0.18 155 / 0.20)", tif: "oklch(0.85 0.15 155)", sar: "oklch(1 0 0 / 0.10)", c1: "oklch(0.68 0.20 155)" },
        light: { p: "oklch(0.54 0.18 155)", fg: "oklch(0.99 0.01 55)", r: "oklch(0.54 0.18 155 / 0.5)", sp: "oklch(0.50 0.18 155)", tp: "oklch(0.54 0.18 155 / 0.12)", tf: "oklch(0.34 0.16 155)", ti: "oklch(0.54 0.18 155 / 0.12)", tif: "oklch(0.34 0.16 155)", sar: "oklch(0.50 0.18 155 / 0.18)", c1: "oklch(0.54 0.18 155)" }
      },
      amethyst: {
        dark: { p: "oklch(0.66 0.24 295)", fg: "oklch(1 0 0)", r: "oklch(0.66 0.24 295 / 0.6)", sp: "oklch(0.66 0.24 295)", tp: "oklch(0.66 0.24 295 / 0.20)", tf: "oklch(0.84 0.16 295)", ti: "oklch(0.66 0.24 295 / 0.20)", tif: "oklch(0.84 0.16 295)", sar: "oklch(1 0 0 / 0.10)", c1: "oklch(0.66 0.24 295)" },
        light: { p: "oklch(0.55 0.24 295)", fg: "oklch(0.99 0.01 55)", r: "oklch(0.55 0.24 295 / 0.5)", sp: "oklch(0.52 0.22 295)", tp: "oklch(0.55 0.24 295 / 0.12)", tf: "oklch(0.38 0.20 295)", ti: "oklch(0.55 0.24 295 / 0.12)", tif: "oklch(0.38 0.20 295)", sar: "oklch(0.52 0.22 295 / 0.18)", c1: "oklch(0.55 0.24 295)" }
      },
      ruby: {
        dark: { p: "oklch(0.65 0.24 15)", fg: "oklch(1 0 0)", r: "oklch(0.65 0.24 15 / 0.6)", sp: "oklch(0.65 0.24 15)", tp: "oklch(0.65 0.24 15 / 0.20)", tf: "oklch(0.84 0.16 15)", ti: "oklch(0.65 0.24 15 / 0.20)", tif: "oklch(0.84 0.16 15)", sar: "oklch(1 0 0 / 0.10)", c1: "oklch(0.65 0.24 15)" },
        light: { p: "oklch(0.55 0.23 15)", fg: "oklch(0.99 0.01 55)", r: "oklch(0.55 0.23 15 / 0.5)", sp: "oklch(0.51 0.21 15)", tp: "oklch(0.55 0.23 15 / 0.12)", tf: "oklch(0.38 0.18 15)", ti: "oklch(0.55 0.23 15 / 0.12)", tif: "oklch(0.38 0.18 15)", sar: "oklch(0.51 0.21 15 / 0.18)", c1: "oklch(0.55 0.23 15)" }
      },
      amber: {
        dark: { p: "oklch(0.74 0.19 75)", fg: "oklch(0.12 0 0)", r: "oklch(0.74 0.19 75 / 0.6)", sp: "oklch(0.74 0.19 75)", tp: "oklch(0.74 0.19 75 / 0.20)", tf: "oklch(0.88 0.14 75)", ti: "oklch(0.74 0.19 75 / 0.20)", tif: "oklch(0.88 0.14 75)", sar: "oklch(1 0 0 / 0.10)", c1: "oklch(0.74 0.19 75)" },
        light: { p: "oklch(0.58 0.18 75)", fg: "oklch(1 0 0)", r: "oklch(0.58 0.18 75 / 0.5)", sp: "oklch(0.54 0.17 75)", tp: "oklch(0.58 0.18 75 / 0.12)", tf: "oklch(0.40 0.16 75)", ti: "oklch(0.58 0.18 75 / 0.12)", tif: "oklch(0.40 0.16 75)", sar: "oklch(0.54 0.17 75 / 0.18)", c1: "oklch(0.58 0.18 75)" }
      },
      topaz: {
        dark: { p: "oklch(0.70 0.18 215)", fg: "oklch(0.10 0 0)", r: "oklch(0.70 0.18 215 / 0.6)", sp: "oklch(0.70 0.18 215)", tp: "oklch(0.70 0.18 215 / 0.20)", tf: "oklch(0.86 0.13 215)", ti: "oklch(0.70 0.18 215 / 0.20)", tif: "oklch(0.86 0.13 215)", sar: "oklch(1 0 0 / 0.10)", c1: "oklch(0.70 0.18 215)" },
        light: { p: "oklch(0.56 0.18 215)", fg: "oklch(1 0 0)", r: "oklch(0.56 0.18 215 / 0.5)", sp: "oklch(0.52 0.17 215)", tp: "oklch(0.56 0.18 215 / 0.12)", tf: "oklch(0.36 0.16 215)", ti: "oklch(0.56 0.18 215 / 0.12)", tif: "oklch(0.36 0.16 215)", sar: "oklch(0.52 0.17 215 / 0.18)", c1: "oklch(0.56 0.18 215)" }
      }
    };

    if (a in presets) {
      var s = presets[a][t];
      r.style.setProperty("--primary", s.p);
      r.style.setProperty("--primary-foreground", s.fg);
      r.style.setProperty("--ring", s.r);
      r.style.setProperty("--sidebar-primary", s.sp);
      r.style.setProperty("--sidebar-primary-foreground", s.fg);
      r.style.setProperty("--sidebar-ring", s.r);
      r.style.setProperty("--sidebar-active-ring", s.sar);
      r.style.setProperty("--tone-primary", s.tp);
      r.style.setProperty("--tone-primary-fg", s.tf);
      r.style.setProperty("--tone-info", s.ti);
      r.style.setProperty("--tone-info-fg", s.tif);
      r.style.setProperty("--chart-1", s.c1);
    } else if (a === "custom") {
      var c = localStorage.getItem("${CUSTOM_COLOR_STORAGE_KEY}") || "${DEFAULT_CUSTOM_HEX}";
      var clean = c.replace("#","");
      if(clean.length === 6) {
        var n = parseInt(clean, 16);
        var red = (n >> 16) & 255, green = (n >> 8) & 255, blue = n & 255;
        var lum = (0.299 * red + 0.587 * green + 0.114 * blue) / 255;
        var fg = lum > 0.62 ? "oklch(0.12 0 0)" : "oklch(1 0 0)";
        var rgbStr = "rgb(" + red + " " + green + " " + blue + ")";
        var fgDark = "rgb(" + Math.min(255, red + 45) + " " + Math.min(255, green + 45) + " " + Math.min(255, blue + 45) + ")";
        var fgLight = "rgb(" + Math.max(0, red - 30) + " " + Math.max(0, green - 30) + " " + Math.max(0, blue - 30) + ")";
        r.style.setProperty("--primary", rgbStr);
        r.style.setProperty("--primary-foreground", fg);
        r.style.setProperty("--ring", "rgb(" + red + " " + green + " " + blue + " / 0.55)");
        r.style.setProperty("--sidebar-primary", rgbStr);
        r.style.setProperty("--sidebar-primary-foreground", fg);
        r.style.setProperty("--sidebar-ring", "rgb(" + red + " " + green + " " + blue + " / 0.55)");
        r.style.setProperty("--sidebar-active-ring", "rgb(" + red + " " + green + " " + blue + " / 0.18)");
        r.style.setProperty("--tone-primary", "rgb(" + red + " " + green + " " + blue + " / 0.15)");
        r.style.setProperty("--tone-primary-fg", t === "dark" ? fgDark : fgLight);
        r.style.setProperty("--tone-info", "rgb(" + red + " " + green + " " + blue + " / 0.15)");
        r.style.setProperty("--tone-info-fg", t === "dark" ? fgDark : fgLight);
        r.style.setProperty("--chart-1", rgbStr);
      }
    }
  } catch(e) {}
})();`;

export function ThemeProvider({ children }: { children: ReactNode }) {
  const initialPrefs = readPreferencesForUserOrGuest(null);

  const [theme, setThemeState] = useState<Theme>(initialPrefs.theme);
  const [modeVariant, setModeVariantState] = useState<ModeVariantId>(
    compatibleModeVariant(
      initialPrefs.theme,
      initialPrefs.modeVariant || readStoredModeVariant(initialPrefs.theme),
    ),
  );
  const [lightModeVariant, setLightModeVariantState] = useState<ModeVariantId>(
    compatibleModeVariant(
      "light",
      initialPrefs.lightModeVariant ??
        (initialPrefs.theme === "light" ? initialPrefs.modeVariant : undefined),
    ),
  );
  const [darkModeVariant, setDarkModeVariantState] = useState<ModeVariantId>(
    compatibleModeVariant(
      "dark",
      initialPrefs.darkModeVariant ??
        (initialPrefs.theme === "dark" ? initialPrefs.modeVariant : undefined),
    ),
  );
  const [fontTheme, setFontThemeState] = useState<FontThemeId>(
    initialPrefs.fontTheme || readStoredFontTheme(),
  );
  const [accentTheme, setAccentThemeState] = useState<AccentThemeId>(initialPrefs.accentTheme);
  const [customColor, setCustomColorState] = useState<string>(initialPrefs.customColor);
  const [colorArchive, setColorArchive] = useState<ArchivedColor[]>(initialPrefs.colorArchive);

  const [userId, setUserId] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState<ThemeSyncStatus>("local");
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);

  const cloudSyncTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const broadcastChannelRef = useRef<BroadcastChannel | null>(null);
  const localPreferenceRevisionRef = useRef(0);
  const stateRef = useRef({
    theme,
    modeVariant,
    lightModeVariant,
    darkModeVariant,
    fontTheme,
    accentTheme,
    customColor,
    colorArchive,
    userId,
  });

  stateRef.current = {
    theme,
    modeVariant,
    lightModeVariant,
    darkModeVariant,
    fontTheme,
    accentTheme,
    customColor,
    colorArchive,
    userId,
  };

  // 1. تطبيق الثيم والخط فورياً على DOM عند أي تغيير (مع درجة العرض)
  useEffect(() => {
    applyTheme(theme, accentTheme, customColor, modeVariant, fontTheme);
  }, [theme, accentTheme, customColor, modeVariant, fontTheme]);

  // دالة المزامنة السحابية المؤجلة (Debounced Cloud Sync)
  const syncToCloud = useCallback((targetUserId: string, prefs: UserThemePreferences) => {
    if (!targetUserId) return;
    setSyncStatus("syncing");

    if (cloudSyncTimer.current) {
      clearTimeout(cloudSyncTimer.current);
    }

    cloudSyncTimer.current = setTimeout(async () => {
      try {
        const payload = {
          theme: prefs.theme,
          accentTheme: prefs.accentTheme,
          customColor: prefs.customColor,
          colorArchive: prefs.colorArchive,
          modeVariant: compatibleModeVariant(prefs.theme, prefs.modeVariant),
          lightModeVariant: compatibleModeVariant("light", prefs.lightModeVariant),
          darkModeVariant: compatibleModeVariant("dark", prefs.darkModeVariant),
          fontTheme: prefs.fontTheme || DEFAULT_FONT_THEME,
          updatedAt: prefs.updatedAt || Date.now(),
        };

        // المزامنة عبر مسارين لضمان الدقة والموثوقية:
        // 1. بيانات المستخدم raw_user_meta_data (تتزامن عبر كل الأجهزة لحظة تسجيل الدخول)
        const updateAuthPromise = supabase.auth.updateUser({
          data: { theme_preferences: payload },
        });

        // 2. عمود theme في جدول profiles (إذا كان متوفراً)
        const updateProfilesPromise = supabase
          .from("profiles")
          .update({ theme: JSON.stringify(payload) } as any)
          .eq("id", targetUserId);

        await Promise.allSettled([updateAuthPromise, updateProfilesPromise]);

        setSyncStatus("synced");
        setLastSyncedAt(new Date());
      } catch (err) {
        console.warn("[Theme] Cloud sync error (operating in local fallback):", err);
        setSyncStatus("error");
      }
    }, 450);
  }, []);

  // إرسال تحديثات فورية عبر النوافذ المفتوحة
  const broadcastChange = useCallback(
    (prefs: UserThemePreferences, targetUserId: string | null) => {
      try {
        if (broadcastChannelRef.current) {
          broadcastChannelRef.current.postMessage({
            type: "THEME_CHANGE",
            userId: targetUserId,
            prefs,
          });
        }
      } catch {
        // المزامنة عبر BroadcastChannel اختيارية — نتجاهل فشلها بصمت
      }
    },
    [],
  );

  // حفظ محلي وإطلاق المزامنة
  const commitPreferences = useCallback(
    (newPrefs: UserThemePreferences, currentUserId: string | null) => {
      localPreferenceRevisionRef.current += 1;
      const prefs: UserThemePreferences = {
        ...newPrefs,
        modeVariant: compatibleModeVariant(newPrefs.theme, newPrefs.modeVariant),
        lightModeVariant: compatibleModeVariant(
          "light",
          newPrefs.lightModeVariant ??
            (newPrefs.theme === "light" ? newPrefs.modeVariant : stateRef.current.lightModeVariant),
        ),
        darkModeVariant: compatibleModeVariant(
          "dark",
          newPrefs.darkModeVariant ??
            (newPrefs.theme === "dark" ? newPrefs.modeVariant : stateRef.current.darkModeVariant),
        ),
      };
      persistPreferencesLocally(currentUserId, prefs);
      broadcastChange(prefs, currentUserId);

      if (currentUserId) {
        syncToCloud(currentUserId, prefs);
      } else {
        setSyncStatus("local");
      }
    },
    [broadcastChange, syncToCloud],
  );

  // تحديث سمة العرض (فاتح / داكن)
  const setTheme = useCallback(
    (next: Theme) => {
      setThemeState(next);
      // استعد درجة هذا الوضع نفسها، بدلاً من فرض ثيم فاتح افتراضي عند كل تبديل.
      const nextVariant =
        next === "dark" ? stateRef.current.darkModeVariant : stateRef.current.lightModeVariant;
      setModeVariantState(nextVariant);
      const prefs: UserThemePreferences = {
        theme: next,
        modeVariant: nextVariant,
        lightModeVariant: stateRef.current.lightModeVariant,
        darkModeVariant: stateRef.current.darkModeVariant,
        fontTheme: stateRef.current.fontTheme,
        accentTheme: stateRef.current.accentTheme,
        customColor: stateRef.current.customColor,
        colorArchive: stateRef.current.colorArchive,
        updatedAt: Date.now(),
      };
      commitPreferences(prefs, stateRef.current.userId);
    },
    [commitPreferences],
  );

  /** تحديث درجة عرض النظام (الافتراضي/الفخم/النقي/الرمادي/المعتم) */
  const setModeVariant = useCallback(
    (variant: ModeVariantId) => {
      const nextTheme = MODE_VARIANTS[variant].base;
      const nextLightModeVariant =
        nextTheme === "light" ? variant : stateRef.current.lightModeVariant;
      const nextDarkModeVariant = nextTheme === "dark" ? variant : stateRef.current.darkModeVariant;
      setThemeState(nextTheme);
      setModeVariantState(variant);
      setLightModeVariantState(nextLightModeVariant);
      setDarkModeVariantState(nextDarkModeVariant);
      const prefs: UserThemePreferences = {
        theme: nextTheme,
        modeVariant: variant,
        lightModeVariant: nextLightModeVariant,
        darkModeVariant: nextDarkModeVariant,
        fontTheme: stateRef.current.fontTheme,
        accentTheme: stateRef.current.accentTheme,
        customColor: stateRef.current.customColor,
        colorArchive: stateRef.current.colorArchive,
        updatedAt: Date.now(),
      };
      commitPreferences(prefs, stateRef.current.userId);
    },
    [commitPreferences],
  );

  /** تحديث خط الواجهة المعتمد محلياً */
  const setFontTheme = useCallback(
    (fontId: FontThemeId) => {
      setFontThemeState(fontId);
      applyFontTheme(fontId);
      const prefs: UserThemePreferences = {
        theme: stateRef.current.theme,
        modeVariant: stateRef.current.modeVariant,
        fontTheme: fontId,
        accentTheme: stateRef.current.accentTheme,
        customColor: stateRef.current.customColor,
        colorArchive: stateRef.current.colorArchive,
        updatedAt: Date.now(),
      };
      commitPreferences(prefs, stateRef.current.userId);
    },
    [commitPreferences],
  );

  const toggleTheme = useCallback(() => {
    const next: Theme = stateRef.current.theme === "dark" ? "light" : "dark";
    setTheme(next);
  }, [setTheme]);

  // تحديث الثيم النشط (الأزرق، الزمرد، الأرجوان، الياقوت، الذهب، التوباز أو مخصص)
  const setAccentTheme = useCallback(
    (id: AccentThemeId) => {
      setAccentThemeState(id);
      const prefs: UserThemePreferences = {
        theme: stateRef.current.theme,
        modeVariant: stateRef.current.modeVariant,
        fontTheme: stateRef.current.fontTheme,
        accentTheme: id,
        customColor: stateRef.current.customColor,
        colorArchive: stateRef.current.colorArchive,
        updatedAt: Date.now(),
      };
      commitPreferences(prefs, stateRef.current.userId);
    },
    [commitPreferences],
  );

  // تحديث اللون المخصص
  const setCustomColor = useCallback(
    (hex: string) => {
      const formatted = hex.startsWith("#") ? hex.toUpperCase() : `#${hex.toUpperCase()}`;
      setCustomColorState(formatted);
      const prefs: UserThemePreferences = {
        theme: stateRef.current.theme,
        modeVariant: stateRef.current.modeVariant,
        fontTheme: stateRef.current.fontTheme,
        accentTheme: stateRef.current.accentTheme,
        customColor: formatted,
        colorArchive: stateRef.current.colorArchive,
        updatedAt: Date.now(),
      };
      commitPreferences(prefs, stateRef.current.userId);
    },
    [commitPreferences],
  );

  // إضافة لون للأرشيف
  const addToArchive = useCallback(
    (hex: string, name_ar?: string, name_en?: string) => {
      const formatted = hex.startsWith("#") ? hex.toUpperCase() : `#${hex.toUpperCase()}`;
      setColorArchive((prev) => {
        if (prev.some((item) => item.hex.toUpperCase() === formatted)) {
          return prev;
        }
        const newItem: ArchivedColor = {
          id: `custom-${Date.now()}`,
          hex: formatted,
          name_ar: name_ar || `لون مخصص (${formatted})`,
          name_en: name_en || `Custom ${formatted}`,
          isPreset: false,
        };
        const next = [newItem, ...prev];
        const prefs: UserThemePreferences = {
          theme: stateRef.current.theme,
          modeVariant: stateRef.current.modeVariant,
          fontTheme: stateRef.current.fontTheme,
          accentTheme: stateRef.current.accentTheme,
          customColor: stateRef.current.customColor,
          colorArchive: next,
          updatedAt: Date.now(),
        };
        commitPreferences(prefs, stateRef.current.userId);
        return next;
      });
    },
    [commitPreferences],
  );

  // إزالة لون من الأرشيف
  const removeFromArchive = useCallback(
    (idOrHex: string) => {
      setColorArchive((prev) => {
        const next = prev.filter(
          (item) => item.id !== idOrHex && item.hex.toUpperCase() !== idOrHex.toUpperCase(),
        );
        const prefs: UserThemePreferences = {
          theme: stateRef.current.theme,
          modeVariant: stateRef.current.modeVariant,
          fontTheme: stateRef.current.fontTheme,
          accentTheme: stateRef.current.accentTheme,
          customColor: stateRef.current.customColor,
          colorArchive: next,
          updatedAt: Date.now(),
        };
        commitPreferences(prefs, stateRef.current.userId);
        return next;
      });
    },
    [commitPreferences],
  );

  // استعادة الأرشيف الافتراضي
  const resetArchive = useCallback(() => {
    setColorArchive(DEFAULT_COLOR_ARCHIVE);
    const prefs: UserThemePreferences = {
      theme: stateRef.current.theme,
      modeVariant: stateRef.current.modeVariant,
      fontTheme: stateRef.current.fontTheme,
      accentTheme: stateRef.current.accentTheme,
      customColor: stateRef.current.customColor,
      colorArchive: DEFAULT_COLOR_ARCHIVE,
      updatedAt: Date.now(),
    };
    commitPreferences(prefs, stateRef.current.userId);
  }, [commitPreferences]);

  // جلب ومزامنة إعدادات المستخدم من السحابة عند تسجيل الدخول
  const loadUserPreferences = useCallback(
    async (user: any) => {
      if (!user || !user.id) return;
      const uid = user.id;
      const revisionAtStart = localPreferenceRevisionRef.current;
      setUserId(uid);
      setSyncStatus("syncing");

      // 1. محاولة القراءة من الكاش المحلي للمستخدم أولاً للاستجابة الفورية
      const cachedLocal = readPreferencesForUserOrGuest(uid);
      let resolvedPrefs: UserThemePreferences = cachedLocal;

      try {
        // 2. التحقق من السحابة (user_metadata و profiles.theme)
        let rawCloud: unknown = null;
        let cloudPrefs: UserThemePreferences | null = null;
        if (user.user_metadata?.theme_preferences) {
          rawCloud = user.user_metadata.theme_preferences;
          cloudPrefs = parseUserThemePreferences(rawCloud);
        }

        if (!cloudPrefs) {
          const { data: profileData } = await supabase
            .from("profiles")
            .select("theme")
            .eq("id", uid)
            .maybeSingle();

          if (profileData && (profileData as any).theme) {
            rawCloud = (profileData as any).theme;
            cloudPrefs = parseUserThemePreferences(rawCloud);
          }
        }

        const cloudHasExplicitVariant = (() => {
          try {
            const obj = typeof rawCloud === "string" ? JSON.parse(rawCloud) : rawCloud;
            return Boolean(obj && typeof obj === "object" && typeof obj.modeVariant === "string");
          } catch {
            return false;
          }
        })();
        const cloudHasExplicitLightVariant = (() => {
          try {
            const obj = typeof rawCloud === "string" ? JSON.parse(rawCloud) : rawCloud;
            return Boolean(
              obj && typeof obj === "object" && typeof obj.lightModeVariant === "string",
            );
          } catch {
            return false;
          }
        })();
        const cloudHasExplicitDarkVariant = (() => {
          try {
            const obj = typeof rawCloud === "string" ? JSON.parse(rawCloud) : rawCloud;
            return Boolean(
              obj && typeof obj === "object" && typeof obj.darkModeVariant === "string",
            );
          } catch {
            return false;
          }
        })();

        // لا تسمح لاستجابة تسجيل دخول بطيئة أن تعيد وضعاً قديماً فوق اختيار
        // أجراه المستخدم للتو من زر الهيدر أو صفحة المظهر.
        if (localPreferenceRevisionRef.current !== revisionAtStart) {
          const latestLocalPrefs: UserThemePreferences = {
            theme: stateRef.current.theme,
            modeVariant: compatibleModeVariant(
              stateRef.current.theme,
              stateRef.current.modeVariant,
            ),
            lightModeVariant: stateRef.current.lightModeVariant,
            darkModeVariant: stateRef.current.darkModeVariant,
            fontTheme: stateRef.current.fontTheme,
            accentTheme: stateRef.current.accentTheme,
            customColor: stateRef.current.customColor,
            colorArchive: stateRef.current.colorArchive,
            updatedAt: Date.now(),
          };
          persistPreferencesLocally(uid, latestLocalPrefs);
          syncToCloud(uid, latestLocalPrefs);
          return;
        }

        if (cloudPrefs) {
          // إذا لم تكن السحابة تحتوي على modeVariant صريح (بيانات قديمة)، نحافظ على درجة المستخدم المحلية
          if (!cloudHasExplicitVariant) {
            cloudPrefs.modeVariant = compatibleModeVariant(
              cloudPrefs.theme,
              cachedLocal.modeVariant || readStoredModeVariant(cloudPrefs.theme),
            );
          }
          if (!cloudHasExplicitLightVariant) {
            cloudPrefs.lightModeVariant = compatibleModeVariant(
              "light",
              cachedLocal.lightModeVariant ??
                (cachedLocal.theme === "light" ? cachedLocal.modeVariant : undefined),
            );
          }
          if (!cloudHasExplicitDarkVariant) {
            cloudPrefs.darkModeVariant = compatibleModeVariant(
              "dark",
              cachedLocal.darkModeVariant ??
                (cachedLocal.theme === "dark" ? cachedLocal.modeVariant : undefined),
            );
          }
          // إذا كانت التفضيلات السحابية أحدث أو موجودة، نعتمدها
          if (!cachedLocal || cloudPrefs.updatedAt >= cachedLocal.updatedAt) {
            resolvedPrefs = cloudPrefs;
          } else {
            // الكاش المحلي أحدث (مثلاً تم التعديل أثناء انقطاع الاتصال)، نرفعه للسحابة
            syncToCloud(uid, cachedLocal);
          }
        } else {
          // لا توجد تفضيلات سحابية بعد (مستخدم جديد) -> نرفع التفضيلات الحالية فوراً
          const initialToUpload: UserThemePreferences = {
            theme: stateRef.current.theme,
            modeVariant: compatibleModeVariant(
              stateRef.current.theme,
              stateRef.current.modeVariant,
            ),
            lightModeVariant: stateRef.current.lightModeVariant,
            darkModeVariant: stateRef.current.darkModeVariant,
            fontTheme: stateRef.current.fontTheme || DEFAULT_FONT_THEME,
            accentTheme: stateRef.current.accentTheme,
            customColor: stateRef.current.customColor,
            colorArchive: stateRef.current.colorArchive,
            updatedAt: Date.now(),
          };
          syncToCloud(uid, initialToUpload);
          resolvedPrefs = initialToUpload;
        }

        const nextVariant = compatibleModeVariant(resolvedPrefs.theme, resolvedPrefs.modeVariant);
        const nextLightModeVariant = compatibleModeVariant(
          "light",
          resolvedPrefs.lightModeVariant ??
            (resolvedPrefs.theme === "light" ? nextVariant : undefined),
        );
        const nextDarkModeVariant = compatibleModeVariant(
          "dark",
          resolvedPrefs.darkModeVariant ??
            (resolvedPrefs.theme === "dark" ? nextVariant : undefined),
        );
        const nextFont = resolvedPrefs.fontTheme || DEFAULT_FONT_THEME;

        // تطبيق التفضيلات المعتمَدة كاملة دون إسقاط modeVariant أو fontTheme
        setThemeState(resolvedPrefs.theme);
        setModeVariantState(nextVariant);
        setLightModeVariantState(nextLightModeVariant);
        setDarkModeVariantState(nextDarkModeVariant);
        setFontThemeState(nextFont);
        setAccentThemeState(resolvedPrefs.accentTheme);
        setCustomColorState(resolvedPrefs.customColor);
        setColorArchive(resolvedPrefs.colorArchive);
        applyTheme(
          resolvedPrefs.theme,
          resolvedPrefs.accentTheme,
          resolvedPrefs.customColor,
          nextVariant,
          nextFont,
        );
        persistPreferencesLocally(uid, {
          ...resolvedPrefs,
          modeVariant: nextVariant,
          lightModeVariant: nextLightModeVariant,
          darkModeVariant: nextDarkModeVariant,
          fontTheme: nextFont,
        });

        setSyncStatus("synced");
        setLastSyncedAt(new Date());
      } catch (e) {
        console.warn("[Theme] Error loading cloud theme preferences:", e);
        setSyncStatus("local");
      }
    },
    [syncToCloud],
  );

  // عند تسجيل الخروج: استعادة التفضيلات المحلية للزائر دون مسح بيانات المستخدم السحابية
  const handleUserLogout = useCallback(() => {
    setUserId(null);
    setSyncStatus("local");
    const guestPrefs = readPreferencesForUserOrGuest(null);
    const guestVariant = compatibleModeVariant(guestPrefs.theme, guestPrefs.modeVariant);
    const guestLightVariant = compatibleModeVariant(
      "light",
      guestPrefs.lightModeVariant ?? (guestPrefs.theme === "light" ? guestVariant : undefined),
    );
    const guestDarkVariant = compatibleModeVariant(
      "dark",
      guestPrefs.darkModeVariant ?? (guestPrefs.theme === "dark" ? guestVariant : undefined),
    );
    const guestFont = guestPrefs.fontTheme || DEFAULT_FONT_THEME;
    setThemeState(guestPrefs.theme);
    setModeVariantState(guestVariant);
    setLightModeVariantState(guestLightVariant);
    setDarkModeVariantState(guestDarkVariant);
    setFontThemeState(guestFont);
    setAccentThemeState(guestPrefs.accentTheme);
    setCustomColorState(guestPrefs.customColor);
    setColorArchive(guestPrefs.colorArchive);
    applyTheme(
      guestPrefs.theme,
      guestPrefs.accentTheme,
      guestPrefs.customColor,
      guestVariant,
      guestFont,
    );
    persistPreferencesLocally(null, {
      ...guestPrefs,
      modeVariant: guestVariant,
      lightModeVariant: guestLightVariant,
      darkModeVariant: guestDarkVariant,
      fontTheme: guestFont,
    });
  }, []);

  // زر المزامنة الفورية اليدوية
  const forceSyncCloud = useCallback(async () => {
    const currentUid = stateRef.current.userId;
    if (!currentUid) {
      setSyncStatus("local");
      return;
    }
    const currentPrefs: UserThemePreferences = {
      theme: stateRef.current.theme,
      modeVariant: stateRef.current.modeVariant,
      lightModeVariant: stateRef.current.lightModeVariant,
      darkModeVariant: stateRef.current.darkModeVariant,
      fontTheme: stateRef.current.fontTheme,
      accentTheme: stateRef.current.accentTheme,
      customColor: stateRef.current.customColor,
      colorArchive: stateRef.current.colorArchive,
      updatedAt: Date.now(),
    };
    syncToCloud(currentUid, currentPrefs);
  }, [syncToCloud]);

  // الاشتراك في أحداث Supabase Auth و BroadcastChannel للتزامن الفوري عبر الأجهزة والتبويبات
  useEffect(() => {
    // 1. BroadcastChannel للمزامنة الفورية بين تبويبات المتصفح
    try {
      if (typeof window !== "undefined" && "BroadcastChannel" in window) {
        const channel = new BroadcastChannel(THEME_SYNC_BROADCAST_CHANNEL);
        broadcastChannelRef.current = channel;

        channel.onmessage = (event) => {
          const { userId: msgUserId, prefs } = event.data || {};
          if (msgUserId === stateRef.current.userId && prefs) {
            const v = compatibleModeVariant(prefs.theme, prefs.modeVariant);
            const lightVariant = compatibleModeVariant(
              "light",
              prefs.lightModeVariant ?? (prefs.theme === "light" ? v : undefined),
            );
            const darkVariant = compatibleModeVariant(
              "dark",
              prefs.darkModeVariant ?? (prefs.theme === "dark" ? v : undefined),
            );
            const f = prefs.fontTheme || DEFAULT_FONT_THEME;
            setThemeState(prefs.theme);
            setModeVariantState(v);
            setLightModeVariantState(lightVariant);
            setDarkModeVariantState(darkVariant);
            setFontThemeState(f);
            setAccentThemeState(prefs.accentTheme);
            setCustomColorState(prefs.customColor);
            setColorArchive(prefs.colorArchive);
            applyTheme(prefs.theme, prefs.accentTheme, prefs.customColor, v, f);
          }
        };
      }
    } catch {
      // فشل قراءة تفضيلات الثيم المخزنة محليًا — نتجاهله ونستخدم الافتراضي
    }

    // 2. مزامنة عند التبديل بين التبويبات عبر حدث storage
    const handleStorageChange = (e: StorageEvent) => {
      if (
        e.key === STORAGE_KEY ||
        e.key === ACCENT_STORAGE_KEY ||
        e.key === CUSTOM_COLOR_STORAGE_KEY ||
        e.key === MODE_VARIANT_STORAGE_KEY ||
        e.key === FONT_STORAGE_KEY
      ) {
        const activePrefs = readPreferencesForUserOrGuest(stateRef.current.userId);
        const v = compatibleModeVariant(activePrefs.theme, activePrefs.modeVariant);
        const lightVariant = compatibleModeVariant(
          "light",
          activePrefs.lightModeVariant ?? (activePrefs.theme === "light" ? v : undefined),
        );
        const darkVariant = compatibleModeVariant(
          "dark",
          activePrefs.darkModeVariant ?? (activePrefs.theme === "dark" ? v : undefined),
        );
        const f = activePrefs.fontTheme || DEFAULT_FONT_THEME;
        setThemeState(activePrefs.theme);
        setModeVariantState(v);
        setLightModeVariantState(lightVariant);
        setDarkModeVariantState(darkVariant);
        setFontThemeState(f);
        setAccentThemeState(activePrefs.accentTheme);
        setCustomColorState(activePrefs.customColor);
        setColorArchive(activePrefs.colorArchive);
        applyTheme(activePrefs.theme, activePrefs.accentTheme, activePrefs.customColor, v, f);
      }
    };
    window.addEventListener("storage", handleStorageChange);

    // 3. استعلام جلسة المصادقة المبدئية
    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (data.session?.user) {
          loadUserPreferences(data.session.user);
        } else {
          setSyncStatus("local");
        }
      })
      .catch(() => {
        setSyncStatus("local");
      });

    // 4. الاستماع إلى تغييرات حالة تسجيل الدخول / الخروج
    const { data: authListener } = supabase.auth.onAuthStateChange((event, session) => {
      if (
        event === "SIGNED_IN" ||
        event === "INITIAL_SESSION" ||
        event === "TOKEN_REFRESHED" ||
        event === "USER_UPDATED"
      ) {
        if (session?.user) {
          loadUserPreferences(session.user);
        }
      } else if (event === "SIGNED_OUT") {
        handleUserLogout();
      }
    });

    return () => {
      window.removeEventListener("storage", handleStorageChange);
      if (broadcastChannelRef.current) {
        broadcastChannelRef.current.close();
      }
      authListener?.subscription?.unsubscribe();
      if (cloudSyncTimer.current) {
        clearTimeout(cloudSyncTimer.current);
      }
    };
  }, [loadUserPreferences, handleUserLogout]);

  return (
    <ThemeContext.Provider
      value={{
        theme,
        setTheme,
        toggleTheme,
        modeVariant,
        setModeVariant,
        fontTheme,
        setFontTheme,
        accentTheme,
        setAccentTheme,
        customColor,
        setCustomColor,
        colorArchive,
        addToArchive,
        removeFromArchive,
        resetArchive,
        userId,
        isCloudSynced: syncStatus === "synced",
        syncStatus,
        lastSyncedAt,
        forceSyncCloud,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (ctx) return ctx;
  // خارج المزوّد (اختبارات معزولة):
  const fallbackPrefs = readPreferencesForUserOrGuest(null);
  const fallbackVariant = compatibleModeVariant(fallbackPrefs.theme, fallbackPrefs.modeVariant);
  const fallbackLightVariant = compatibleModeVariant(
    "light",
    fallbackPrefs.lightModeVariant ??
      (fallbackPrefs.theme === "light" ? fallbackVariant : undefined),
  );
  const fallbackDarkVariant = compatibleModeVariant(
    "dark",
    fallbackPrefs.darkModeVariant ?? (fallbackPrefs.theme === "dark" ? fallbackVariant : undefined),
  );
  const fallbackFont = fallbackPrefs.fontTheme || DEFAULT_FONT_THEME;
  return {
    theme: fallbackPrefs.theme,
    setTheme: (t) =>
      applyTheme(
        t,
        fallbackPrefs.accentTheme,
        fallbackPrefs.customColor,
        t === "dark" ? fallbackDarkVariant : fallbackLightVariant,
        fallbackFont,
      ),
    toggleTheme: () => {
      const next = fallbackPrefs.theme === "dark" ? "light" : "dark";
      applyTheme(
        next,
        fallbackPrefs.accentTheme,
        fallbackPrefs.customColor,
        next === "dark" ? fallbackDarkVariant : fallbackLightVariant,
        fallbackFont,
      );
    },
    modeVariant: fallbackVariant,
    setModeVariant: (variant: ModeVariantId) => applyModeVariant(variant),
    fontTheme: fallbackFont,
    setFontTheme: (fontId: FontThemeId) => applyFontTheme(fontId),
    accentTheme: fallbackPrefs.accentTheme,
    setAccentTheme: (id) =>
      applyAccentThemeVariables(id, fallbackPrefs.theme, fallbackPrefs.customColor),
    customColor: fallbackPrefs.customColor,
    setCustomColor: () => {},
    colorArchive: fallbackPrefs.colorArchive,
    addToArchive: () => {},
    removeFromArchive: () => {},
    resetArchive: () => {},
    userId: null,
    isCloudSynced: false,
    syncStatus: "local",
    lastSyncedAt: null,
    forceSyncCloud: async () => {},
  };
}
