import { spawnSync } from "node:child_process";
import {
  realpathSync,
  mkdtempSync,
  mkdirSync,
  copyFileSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { expect, it } from "vitest";

function workspace(onTestFinished) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "teacher test-"));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  for (const file of [
    "scripts/doctor.mjs",
    "scripts/ports.mjs",
    "scripts/local-env.mjs",
    "scripts/listeners.mjs",
    "packages/shared/src/services/port-config.ts",
  ]) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    copyFileSync(file, join(root, file));
  }
  const bin = (name, body) =>
    writeFileSync(join(root, name), "#!/bin/sh\n" + body, { mode: 0o755 });
  bin("pnpm", "echo 10.0.0");
  bin("git", 'printf "worktree %s/main\\0" "$PWD"');
  bin("lsof", "exit 1");
  const run = (script, env = {}) =>
    spawnSync(
      process.execPath,
      ["--import", "./network.mjs", "scripts/" + script + ".mjs"],
      {
        cwd: root,
        env: { PATH: root, ...env },
        encoding: "utf8",
        timeout: 4000,
      },
    );
  // 记录连接尝试，禁止测试进程连接任何真实服务。
  writeFileSync(
    join(root, "network.mjs"),
    `
    import net from "node:net";
    import { syncBuiltinESMExports } from "node:module";
    net.createConnection = ({port}) => { console.log("probe", port); throw Error("blocked") };
    syncBuiltinESMExports();
  `,
  );
  return { root, bin, run };
}

it("自检不探测非法地址，不写配置或泄露密钥，提示安全复制与分库", ({
  onTestFinished,
}) => {
  const { root, run } = workspace(onTestFinished);
  const key = "ab".repeat(32);
  const source = join(root, "main", ".env");
  mkdirSync(dirname(source));
  writeFileSync(source, "original");
  const before = readdirSync(root, { recursive: true });
  const { status, stdout, stderr } = run("doctor", {
    LLM_ENCRYPTION_KEY: key,
    DATABASE_URL: "foo:bar",
    REDIS_URL: "redis:///1",
    OPENSANDBOX_URL: "ftp://localhost:5001",
    MINIO_PORT: "5002",
  });
  expect(status).toBe(1);
  expect(stdout.match(/probe \d+/g)).toEqual(["probe 5002"]);
  for (const name of ["PostgreSQL", "Redis", "OpenSandbox"])
    expect(stdout).toContain(name + " 地址无效");
  expect(stdout).toContain(`cp -n '${source}' '${join(root, ".env")}'`);
  expect(stdout).toMatch(
    /processing.*failed.*DATABASE_URL.*迁移.*REDIS_URL.*单开 Web.*串行/,
  );
  expect(stdout).toContain("✓ LLM_ENCRYPTION_KEY");
  expect(stdout + stderr).not.toContain(key);
  expect(readdirSync(root, { recursive: true })).toEqual(before);
  expect(readFileSync(source, "utf8")).toBe("original");

  const file = join(root, ".env");
  const contents = "LLM_ENCRYPTION_KEY=invalid-canary\n";
  writeFileSync(file, contents);
  const invalid = run("doctor");
  expect(invalid.stdout).toContain("✗ LLM_ENCRYPTION_KEY");
  expect(invalid.stdout + invalid.stderr).not.toContain("invalid-canary");
  expect(invalid.stdout).not.toContain("cp -n");
  expect(readFileSync(file, "utf8")).toBe(contents);
});

it("端口冲突阻止启动，lsof 权限错误不能当作空闲", ({ onTestFinished }) => {
  const { run, bin } = workspace(onTestFinished);
  bin(
    "lsof",
    'case "$*" in *-iTCP:38421*-sTCP:LISTEN*) printf "p99999999\\ncprobe\\n";; *) exit 1;; esac',
  );
  const busy = run("ports");
  expect(busy.status).toBe(1);
  expect(busy.stdout).toContain("38421 已被占用");
  expect(busy.stderr).toContain("pnpm ports:kill");
  bin("lsof", "echo denied >&2; exit 1");
  const denied = run("ports");
  expect(denied.status).toBe(1);
  expect(denied.stderr).toContain("检查权限");
});
