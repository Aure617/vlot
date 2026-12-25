import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  root: import.meta.dirname,
  plugins: [react()],
  build: { outDir: path.join(import.meta.dirname, "dist"), emptyOutDir: true, target: "safari16" },
  server: { port: 5173, proxy: { "/api": { target: "http://localhost:4400", ws: true } } },
});
