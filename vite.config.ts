import { defineConfig, loadEnv } from "vite";
import tsConfigPaths from "vite-tsconfig-paths";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";

import {
  ACTIVE_SUPABASE_URL,
  ACTIVE_SUPABASE_PUBLISHABLE_KEY,
  ACTIVE_SUPABASE_PROJECT_ID,
} from "./src/lib/supabase-target";

const isSandbox =
  process.env.LOVABLE_SANDBOX === "1" || !!process.env.DEV_SERVER__PROJECT_PATH;

export default defineConfig(async ({ mode, command }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  const envDefine: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    envDefine[`import.meta.env.${key}`] = JSON.stringify(value);
  }

  const { tanstackStart } = await import("@tanstack/react-start/plugin/vite");

  const plugins = [
    tailwindcss(),
    tsConfigPaths({ projects: ["./tsconfig.json"] }),
    tanstackStart({
      importProtection: {
        behavior: "error",
        client: {
          files: ["**/server/**"],
          specifiers: ["server-only"],
        },
      },
    }),
    react(),
  ];

  // DEPLOY_TARGET=node builds a plain Node server for the VPS (Caddy in front,
  // see deploy/). Anything else keeps the Cloudflare Workers build.
  const deployTarget = process.env["DEPLOY_TARGET"] === "node" ? "node" : "cloudflare";

  if (command === "build") {
    plugins.push(
      nitro({
        ...(deployTarget === "node"
          ? { preset: "node-server" }
          : {
              preset: "cloudflare-module",
              cloudflare: {
                nodeCompat: true,
                deployConfig: true,
              },
            }),
        output: {
          dir: "dist",
          serverDir: "dist/server",
          publicDir: "dist/client",
        },
        // Un-hashed static files get a 1-day browser cache (+ stale-while-revalidate)
        // so repeat visits on slow networks don't re-check them with the server.
        // (Hashed /assets/* files already have a 1-year immutable cache.)
        routeRules: {
          "/ad-mockups/**": {
            headers: { "cache-control": "public, max-age=86400, stale-while-revalidate=604800" },
          },
          "/favicon.svg": {
            headers: { "cache-control": "public, max-age=86400, stale-while-revalidate=604800" },
          },
        },
      }),
    );
  }

  const config: ReturnType<typeof defineConfig> = {
    plugins,
    define: {
      ...envDefine,
      // Bake the chosen Supabase target into every bundle (see src/lib/supabase-target.ts).
      __TM_SUPABASE_URL__: JSON.stringify(ACTIVE_SUPABASE_URL),
      __TM_SUPABASE_PUBLISHABLE_KEY__: JSON.stringify(ACTIVE_SUPABASE_PUBLISHABLE_KEY),
      __TM_SUPABASE_PROJECT_ID__: JSON.stringify(ACTIVE_SUPABASE_PROJECT_ID),
      "import.meta.env.VITE_SUPABASE_URL": JSON.stringify(ACTIVE_SUPABASE_URL),
      "import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY": JSON.stringify(
        ACTIVE_SUPABASE_PUBLISHABLE_KEY,
      ),
      "import.meta.env.VITE_SUPABASE_ANON_KEY": JSON.stringify(
        ACTIVE_SUPABASE_PUBLISHABLE_KEY,
      ),
      "import.meta.env.VITE_SUPABASE_PROJECT_ID": JSON.stringify(
        ACTIVE_SUPABASE_PROJECT_ID,
      ),
      ...(command === "build" && mode === "development"
        ? { "process.env.NODE_ENV": JSON.stringify("development") }
        : {}),
    },
    resolve: {
      alias: {
        "@": `${process.cwd()}/src`,
      },
      dedupe: [
        "react",
        "react-dom",
        "react/jsx-runtime",
        "react/jsx-dev-runtime",
        "@tanstack/react-query",
        "@tanstack/query-core",
      ],
    },
    css: {
      transformer: "lightningcss",
    },
    optimizeDeps: {
      include: [
        "react",
        "react-dom",
        "react-dom/client",
        "react/jsx-runtime",
        "react/jsx-dev-runtime",
      ],
      ignoreOutdatedRequests: true,
    },
    server: isSandbox
      ? {
          host: "::",
          port: 8080,
          strictPort: true,
          watch: {
            ignored: [
              "**/.workspace/**",
              "**/.agents/**",
              "**/.claude/**",
              "**/.tanstack/tmp/**",
            ],
          },
          hmr: { overlay: false },
        }
      : {
          host: "::",
          port: 8080,
        },
  };

  return config;
});
