import { afterEach, expect, it, vi } from "vitest";
import config from "../apps/web/vite.config.ts";

vi.mock("vite", () => ({
  defineConfig: (fn) => fn,
  loadEnv: () => ({
    WEB_PORT: "39421",
    SERVER_PORT: "39422",
    API_SERVER_URL: "http://localhost:39425",
    VITE_API_URL: "http://localhost:39426",
  }),
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

it("E2E 仅在端口未指定时使用测试默认值", async () => {
  for (const key of ["WEB_PORT", "SERVER_PORT", "WORKER_PORT"])
    vi.stubEnv("E2E_" + key, undefined);
  expect((await import("../e2e/environment.ts")).ports).toEqual({
    WEB_PORT: 48421,
    SERVER_PORT: 48422,
    WORKER_PORT: 48423,
  });
  vi.resetModules();
  vi.stubEnv("E2E_WEB_PORT", "");
  await expect(import("../e2e/environment.ts")).rejects.toThrow("WEB_PORT");
});

it("开发和预览的代理均优先使用外部配置", () => {
  for (const key of [
    "WEB_PORT",
    "PORT",
    "SERVER_PORT",
    "WORKER_PORT",
    "API_SERVER_URL",
    "VITE_API_URL",
  ])
    vi.stubEnv(key, undefined);
  for (const [key, port] of [
    ["", 39425],
    ["SERVER_PORT", 39522],
    ["VITE_API_URL", 39523],
    ["API_SERVER_URL", 39524],
  ]) {
    const target = "http://localhost:" + port;
    if (key) vi.stubEnv(key, key === "SERVER_PORT" ? String(port) : target);
    for (const mode of ["development", "production"]) {
      const options = config({ mode });
      for (const service of [options.server, options.preview]) {
        expect(service).toMatchObject({
          port: 39421,
          strictPort: true,
          proxy: { "/api": { target, ws: true } },
        });
      }
    }
  }
});
