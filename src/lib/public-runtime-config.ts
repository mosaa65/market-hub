export type PublicRuntimeConfig = {
  supabaseTarget?: string;
  supabaseUrl?: string;
  supabasePublishableKey?: string;
};

declare global {
  interface Window {
    __VORTEX_RUNTIME_CONFIG__?: PublicRuntimeConfig;
  }
}

const buildTimeConfig: PublicRuntimeConfig = {
  supabaseTarget:
    typeof import.meta !== "undefined" && import.meta.env
      ? import.meta.env.VITE_SUPABASE_TARGET
      : undefined,
  supabaseUrl:
    typeof import.meta !== "undefined" && import.meta.env
      ? import.meta.env.VITE_SUPABASE_URL
      : undefined,
  supabasePublishableKey:
    (typeof import.meta !== "undefined" && import.meta.env
      ? import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY
      : undefined) || undefined,
};

export function getPublicRuntimeConfig(): PublicRuntimeConfig {
  if (typeof window === "undefined") {
    return {
      supabaseTarget:
        process.env.VITE_SUPABASE_TARGET ||
        process.env.SUPABASE_TARGET ||
        buildTimeConfig.supabaseTarget,
      supabaseUrl: process.env.VITE_SUPABASE_URL || buildTimeConfig.supabaseUrl,
      supabasePublishableKey:
        process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
        process.env.SUPABASE_PUBLISHABLE_KEY ||
        buildTimeConfig.supabasePublishableKey,
    };
  }
  const runtimeConfig = window.__VORTEX_RUNTIME_CONFIG__;
  return {
    supabaseTarget: runtimeConfig?.supabaseTarget || buildTimeConfig.supabaseTarget,
    supabaseUrl: runtimeConfig?.supabaseUrl || buildTimeConfig.supabaseUrl,
    supabasePublishableKey:
      runtimeConfig?.supabasePublishableKey || buildTimeConfig.supabasePublishableKey,
  };
}
