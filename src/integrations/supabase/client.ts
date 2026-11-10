// Market-Hub ERP - Resilient Supabase Client
import { createClient } from "@supabase/supabase-js";
import type { Database } from "./types";
import { isPrivilegedSupabaseKey, parseSupabaseTarget, validateSupabaseTargetUrl } from "./target";

function createSupabaseClient() {
  const target = parseSupabaseTarget(import.meta.env.VITE_SUPABASE_TARGET as string | undefined);
  let configuredUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? "";

  // In optional Docker mobile mode, the same image must work on any Wi-Fi.
  // A phone cannot resolve the PC's `localhost`, so reuse the hostname from
  // the page URL for the browser-facing Supabase gateway. SSR keeps the
  // configured localhost URL; the server uses its private API/database URLs.
  if (target === "docker" && typeof window !== "undefined") {
    const pageHost = window.location.hostname;
    const apiUrl = new URL(configuredUrl);
    const apiHost = apiUrl.hostname.toLowerCase();
    if (
      pageHost &&
      !["localhost", "127.0.0.1", "::1"].includes(pageHost.toLowerCase()) &&
      ["localhost", "127.0.0.1", "::1"].includes(apiHost)
    ) {
      apiUrl.hostname = pageHost;
      configuredUrl = apiUrl.toString();
    }
  }

  const SUPABASE_URL = validateSupabaseTargetUrl(
    target,
    configuredUrl,
  );
  const SUPABASE_PUBLISHABLE_KEY =
    (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined)?.trim() ||
    (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ||
    "";

  if (!SUPABASE_PUBLISHABLE_KEY || isPrivilegedSupabaseKey(SUPABASE_PUBLISHABLE_KEY)) {
    throw new Error(
      "Set VITE_SUPABASE_PUBLISHABLE_KEY to a publishable/anon key. Secret keys cannot be used in the browser.",
    );
  }

  return createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: {
      // حفظ الجلسة دائماً في localStorage — تبقى صالحة حتى بعد إغلاق المتصفح
      // وإعادة فتحه، وتُجَدَّد التوكنات تلقائياً في الخلفية دون انقطاع.
      storage: typeof window !== "undefined" ? localStorage : undefined,
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
  });
}

let _supabase: ReturnType<typeof createSupabaseClient> | undefined;

export const supabase = new Proxy({} as ReturnType<typeof createSupabaseClient>, {
  get(_, prop, receiver) {
    if (!_supabase) _supabase = createSupabaseClient();
    return Reflect.get(_supabase, prop, receiver);
  },
});
