import path from "node:path";
import preact from "@preact/preset-vite";
import { defineConfig } from "vitest/config";

export default defineConfig({
  root: "client",
  plugins: [preact()],
  resolve: { alias: { "@config": path.resolve(import.meta.dirname, "config") } },
  worker: { format: "es" },
  build: { outDir: "../dist/client", emptyOutDir: true, target: ["es2022", "safari16"], chunkSizeWarningLimit: 1200 },
  test: { root: ".", include: ["test/**/*.test.ts"] },
});
