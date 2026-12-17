import { createFileRoute } from "@tanstack/react-router";

function asJavaScriptString(value: string | undefined): string {
  return JSON.stringify(value ?? "")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export const Route = createFileRoute("/runtime-config")({
  server: {
    handlers: {
      GET: () => {
        const config = {
          supabaseTarget: process.env.VITE_SUPABASE_TARGET || process.env.SUPABASE_TARGET || "",
          supabaseUrl: process.env.VITE_SUPABASE_URL || "",
          // Publishable/anon keys are public browser credentials. Never include
          // SUPABASE_SECRET_KEY or SUPABASE_SERVICE_ROLE_KEY in this response.
          supabasePublishableKey:
            process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
            process.env.SUPABASE_PUBLISHABLE_KEY ||
            process.env.VITE_SUPABASE_ANON_KEY ||
            "",
        };
        const body = `window.__VORTEX_RUNTIME_CONFIG__ = Object.freeze({supabaseTarget:${asJavaScriptString(config.supabaseTarget)},supabaseUrl:${asJavaScriptString(config.supabaseUrl)},supabasePublishableKey:${asJavaScriptString(config.supabasePublishableKey)}});`;

        return new Response(body, {
          headers: {
            "Content-Type": "application/javascript; charset=utf-8",
            "Cache-Control": "no-store, max-age=0",
            "X-Content-Type-Options": "nosniff",
          },
        });
      },
    },
  },
});
