import { defineConfig } from "vite";

export default defineConfig({
  base: "/42-lp-manager/",
  server: { host: "127.0.0.1", port: 5173 },
  preview: { host: "127.0.0.1", port: 4173 },
  build: { sourcemap: true, target: "es2022" },
});
