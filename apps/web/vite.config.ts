import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";
import { resolvePorts } from "../../packages/shared/src/services/port-config";

export default defineConfig(({ mode }) => {
  const envDir = path.resolve(__dirname, "../..");
  const env = loadEnv(mode, envDir, "");
  const { WEB_PORT: port, SERVER_PORT } = resolvePorts(process.env, env);
  const local = `http://localhost:${SERVER_PORT}`;
  const target =
    process.env.API_SERVER_URL?.trim() ||
    process.env.VITE_API_URL?.trim() ||
    (process.env.SERVER_PORT && local) ||
    env.API_SERVER_URL?.trim() ||
    env.VITE_API_URL?.trim() ||
    local;
  const proxy = { "/api": { target, changeOrigin: true, ws: true } };

  return {
    envDir,
    plugins: [react()],
    resolve: { alias: { "@": path.resolve(__dirname, "src") } },
    server: { port, strictPort: true, proxy },
    preview: { port, strictPort: true, proxy },
    css: { postcss: "./postcss.config.js" },
    build: { outDir: "dist" },
  };
});
