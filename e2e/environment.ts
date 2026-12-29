import { resolvePorts } from "../packages/shared/src/services/port-config";

export const TEST_DATABASE_URL =
  "postgresql://postgres:postgres@localhost:25432/ai_teacher_test";
export const ports = resolvePorts({
  WEB_PORT: process.env.E2E_WEB_PORT ?? "48421",
  SERVER_PORT: process.env.E2E_SERVER_PORT ?? "48422",
  WORKER_PORT: process.env.E2E_WORKER_PORT ?? "48423",
});
export const testApi = `http://localhost:${ports.SERVER_PORT}`;
