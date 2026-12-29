import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";

export const root = resolve(import.meta.dirname, "..");
export const envPath = resolve(root, ".env");
export function readEnv() {
  return existsSync(envPath) ? parseEnv(readFileSync(envPath, "utf8")) : {};
}

export function localPorts(file = readEnv()) {
  const { resolvePorts } = createRequire(import.meta.url)(
    "../packages/shared/src/services/port-config.ts",
  );
  return resolvePorts(process.env, file);
}

export function warnApiConfig(file) {
  if ("NEXT_PUBLIC_API_URL" in file || "NEXT_PUBLIC_API_URL" in process.env) {
    console.warn("NEXT_PUBLIC_API_URL 已停用，请移除旧配置。");
  }
  if (file.VITE_API_URL?.trim() || process.env.VITE_API_URL?.trim()) {
    console.warn(
      "VITE_API_URL 非空时沙箱会直连，可能绕过 SERVER_PORT。使用代理请清空 VITE_API_URL 并重启 Web，预览前重新构建。",
    );
  }
}
