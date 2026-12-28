import { fileURLToPath, URL } from "node:url";

import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import viteReact from "@vitejs/plugin-react";
import alchemy from "alchemy/cloudflare/tanstack-start";
import { defineConfig } from "vite";
import { previewCatalog } from "./preview-catalog";

// Alchemy builds production. `cf` sets CLOUDFLARE_PREVIEW_BUILD for previews.
const cloudflarePlugins = process.env.ALCHEMY_ROOT
  ? [alchemy()]
  : process.env.CLOUDFLARE_PREVIEW_BUILD === "true"
    ? [cloudflare({ viteEnvironment: { name: "ssr" } })]
    : [];

export default defineConfig(({ command }) => {
  const preview = process.env.CLOUDFLARE_PREVIEW_BUILD === "true";
  const localCloudflareAlias =
    command === "serve" && !process.env.ALCHEMY_ROOT
      ? {
          "cloudflare:workers": fileURLToPath(
            new URL("./src/server/local-cloudflare.ts", import.meta.url),
          ),
        }
      : {};

  return {
    define: {
      "import.meta.env.VITE_WORKER_PREVIEW": JSON.stringify(preview),
      "import.meta.env.VITE_PREVIEW_CATALOG": JSON.stringify(preview ? "/engineering-preview.json" : ""),
    },
    resolve: {
      alias: localCloudflareAlias,
      tsconfigPaths: true,
    },
    build: {
      target: "esnext",
      sourcemap: true,
      rollupOptions: {
        external: ["node:async_hooks", "cloudflare:workers"],
        output: {
          // Keep server-side helpers that are shared between the worker entry
          // (scheduled handler) and the API-route chunks out of the entry
          // chunk. Otherwise rolldown re-exports them as named exports on the
          // worker module, which the Workers runtime rejects ("not of type
          // 'function or ExportedHandler'") so the worker fails to start.
          manualChunks(id: string) {
            if (
              id.includes("/src/server/") ||
              id.includes("/packages/shared/")
            ) {
              return "server-lib";
            }
          },
        },
      },
    },
    plugins: [
      ...cloudflarePlugins,
      tanstackStart(),
      viteReact(),
      tailwindcss(),
      preview && previewCatalog(),
    ],
    server: {
      proxy: {
        "/ingest/static": {
          target: "https://us-assets.i.posthog.com",
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/ingest/, ""),
          secure: false,
        },
        "/ingest/array": {
          target: "https://us-assets.i.posthog.com",
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/ingest/, ""),
          secure: false,
        },
        "/ingest": {
          target: "https://us.i.posthog.com",
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/ingest/, ""),
          secure: false,
        },
      },
    },
  };
});
