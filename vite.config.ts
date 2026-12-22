import { defineConfig } from "@lovable.dev/vite-tanstack-config";
import { VitePWA } from "vite-plugin-pwa";
import { loadEnv } from "vite";

const DEVELOPMENT_SERVER_ENV_KEYS = [
  "SUPABASE_TARGET",
  "VITE_SUPABASE_TARGET",
  "SUPABASE_URL",
  "SUPABASE_PUBLISHABLE_KEY",
  "SUPABASE_ANON_KEY",
  "SUPABASE_SECRET_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "SUPABASE_DB_URL",
  "SUPABASE_DB_HOST",
  "SUPABASE_DB_PORT",
  "SUPABASE_DB_NAME",
  "SUPABASE_DB_USER",
  "SUPABASE_DB_PASSWORD",
  "SERVER_DATABASE_URL",
] as const;

export default defineConfig(({ mode }) => {
  // Vite exposes .env values to import.meta.env, but server functions read
  // process.env. Hydrate only the server-side Supabase allowlist for local dev;
  // production receives runtime secrets from its environment/Compose instead.
  if (mode === "development") {
    const localEnv = loadEnv(mode, process.cwd(), "");
    for (const key of DEVELOPMENT_SERVER_ENV_KEYS) {
      if (process.env[key] === undefined && localEnv[key] !== undefined) {
        process.env[key] = localEnv[key];
      }
    }
  }

  return {
    vite: {
      // Pre-bundle the lazily imported screenshot engine so Vite resolves it
      // consistently during dev-server startup and dependency optimization.
      optimizeDeps: {
        include: ["modern-screenshot"],
      },
      server: {
        host: "0.0.0.0",
        // 3000 للواجهة و3001 للباك إند — نفس منافذ npm run dev وDocker.
        port: 3000,
        strictPort: true,
        // في التطوير تذهب /api مباشرة إلى NestJS المحلي.
        proxy: {
          "/api": {
            target: process.env.BACKEND_INTERNAL_URL || "http://127.0.0.1:3001",
            changeOrigin: true,
          },
        },
      },
    },
    plugins: [
      VitePWA({
        registerType: "autoUpdate",
        injectRegister: "auto",
        manifest: false,
        // Nitro serves .output/public and the Docker runtime only copies .output.
        // Emit the service worker there so production can actually register it.
        outDir: ".output/public",
        workbox: {
          // Nitro outputs the client bundle into .output/public, not ./dist.
          // Without this, precache finds zero files (warning in build log).
          globDirectory: ".output/public",
          // Avoid precaching huge lazy route chunks, large .ico, and all Arabic font subsets on first load.
          globPatterns: ["**/*.{html,png,svg,webp,css}"],
          globIgnores: ["**/inama-soft-logo.ico", "**/vortex-erp-*.png"],
          maximumFileSizeToCacheInBytes: 1 * 1024 * 1024,
          navigateFallback: null,
          runtimeCaching: [
            {
              urlPattern: ({ request }) => request.destination === "font",
              handler: "CacheFirst",
              options: {
                cacheName: "vortex-fonts",
                expiration: {
                  maxEntries: 60,
                  maxAgeSeconds: 60 * 24 * 60 * 60,
                },
              },
            },
            {
              urlPattern: ({ request, url }) =>
                url.pathname !== "/runtime-config" &&
                (request.destination === "style" ||
                  request.destination === "script" ||
                  request.destination === "worker"),
              handler: "CacheFirst",
              options: {
                cacheName: "vortex-static-assets",
                expiration: {
                  maxEntries: 120,
                  maxAgeSeconds: 30 * 24 * 60 * 60,
                },
              },
            },
            {
              urlPattern: ({ request }) => request.destination === "image",
              handler: "CacheFirst",
              options: {
                cacheName: "vortex-images",
                expiration: {
                  maxEntries: 60,
                  maxAgeSeconds: 30 * 24 * 60 * 60,
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: false,
        },
      }),
    ],
    tanstackStart: {
      server: { entry: "server" },
    },
  };
});
