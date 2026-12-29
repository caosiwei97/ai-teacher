import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { loadRootEnv } from "./load-env";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "root-env-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

it("从指定根目录加载 .env", () => {
  writeFileSync(join(root, ".env"), "SERVER_PORT=38422");
  const env = {};
  loadRootEnv(root, env);
  expect(env).toEqual({ SERVER_PORT: "38422" });
});

it("保留外部注入的值", () => {
  writeFileSync(join(root, ".env"), "SERVER_PORT=38422");
  const env = { SERVER_PORT: "40000" };
  loadRootEnv(root, env);
  expect(env.SERVER_PORT).toBe("40000");
});

it("缺少 .env 时跳过加载", () => {
  const env = {};
  loadRootEnv(root, env);
  expect(env).toEqual({});
});
