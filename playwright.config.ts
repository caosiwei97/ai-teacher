import { defineConfig } from "@playwright/test";
import { ports, testApi, TEST_DATABASE_URL } from "./e2e/environment";

// 仅支持一套 E2E，端口可换，测试库和队列固定。
const env = {
  MOCK_LLM: "true",
  WEB_PORT: String(ports.WEB_PORT),
  PORT: String(ports.WEB_PORT),
  SERVER_PORT: String(ports.SERVER_PORT),
  WORKER_PORT: String(ports.WORKER_PORT),
  DATABASE_URL: TEST_DATABASE_URL,
  REDIS_URL: "redis://localhost:26379/1",
  REDIS_CHANNEL_PREFIX: "db1",
  API_SERVER_URL: testApi,
  VITE_API_URL: "",
  LLM_ENCRYPTION_KEY: "0123456789abcdef".repeat(4),
};

export default defineConfig({
  testDir: "./e2e",
  timeout: 30000,
  expect: { timeout: 10000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${ports.WEB_PORT}`,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { browserName: "chromium" },
    },
  ],
  globalSetup: require.resolve("./e2e/global-setup"),
  globalTeardown: require.resolve("./e2e/global-teardown"),
  webServer: [
    { command: "pnpm --filter @ai-teacher/server dev", port: ports.SERVER_PORT },
    { command: "pnpm --filter @ai-teacher/worker dev", port: ports.WORKER_PORT },
    { command: "pnpm --filter @ai-teacher/web dev:test", port: ports.WEB_PORT },
  ].map((service) => ({ ...service, env, reuseExistingServer: false, timeout: 60000 })),
});
