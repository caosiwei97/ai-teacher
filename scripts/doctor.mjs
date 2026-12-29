import { execFileSync } from "node:child_process";
import { existsSync, lstatSync } from "node:fs";
import { createRequire } from "node:module";
import { createConnection } from "node:net";
import { resolve } from "node:path";
import {
  localPorts,
  envPath,
  readEnv,
  root,
  warnApiConfig,
} from "./local-env.mjs";
import { listeners } from "./listeners.mjs";

function check(ok, message) {
  console.log(ok ? "✓" : "✗", message);
  if (!ok) process.exitCode = 1;
}

function output(command, args) {
  try {
    return execFileSync(command, args, {
      cwd: root,
      encoding: "utf8",
      timeout: 3000,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}

function quote(value) {
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

function checkWorktree() {
  check(existsSync(envPath), "根目录 .env");
  if (!existsSync(envPath)) {
    const main = output("git", ["worktree", "list", "--porcelain", "-z"]).split(
      "\0",
    )[0];
    const source = resolve(main.slice("worktree ".length), ".env");
    if (
      main.startsWith("worktree ") &&
      source !== envPath &&
      existsSync(source)
    ) {
      console.log(`cp -n ${quote(source)} ${quote(envPath)}`);
    }
  }
  console.log(
    "Worker 启动会将库内 processing 消息置为 failed。并行整栈必须使用独立 DATABASE_URL 并单独迁移，REDIS_URL 也要选独立 DB。复用主库只能单开 Web 或串行运行。",
  );
  for (const app of ["web", "server", "worker"]) {
    const path = `apps/${app}/.env`;
    if (
      lstatSync(resolve(root, path), {
        throwIfNoEntry: false,
      })?.isSymbolicLink()
    ) {
      check(false, `${path} 存在旧软链，请检查后运行 pnpm setup:env`);
    }
  }
}

function tcp(host, port) {
  return new Promise((done) => {
    const socket = createConnection({ host, port });
    const timer = setTimeout(() => finish(false), 1500);
    function finish(ok) {
      clearTimeout(timer);
      socket.destroy();
      done(ok);
    }
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
  });
}

async function probe(
  name,
  value,
  fallback,
  protocols,
  defaultPort,
  configured = true,
) {
  try {
    const url = new URL(value || fallback);
    if (!protocols.includes(url.protocol) || !url.hostname) {
      check(false, `${name} 地址无效`);
      return;
    }
    const complete =
      !!value &&
      configured &&
      (name !== "PostgreSQL" || url.pathname.length > 1);
    check(complete, `${name} 配置${complete ? "完整" : "缺失或无效"}`);
    const port = Number(
      url.port || (url.protocol === "https:" ? 443 : defaultPort),
    );
    const ok = await tcp(url.hostname.replace(/^\[|\]$/g, ""), port);
    check(
      ok,
      `${name} TCP ${ok ? "可达" : "不可达"}（未验证鉴权或服务就绪状态）`,
    );
  } catch {
    check(false, `${name} 地址无效`);
  }
}

const [major, minor, patch] = process.versions.node.split(".").map(Number);
check(
  major > 22 || (major === 22 && (minor > 22 || (minor === 22 && patch >= 1))),
  `Node ${process.version}（要求 >=22.22.1）`,
);
const pnpm = output("pnpm", ["--version"]);
check(
  Number(pnpm.split(".")[0]) >= 10,
  `pnpm ${pnpm || "不可用"}（要求 >=10）`,
);
checkWorktree();
const file = readEnv();
warnApiConfig(file);
const env = { ...file, ...process.env };
check(
  /^[0-9a-f]{64}$/i.test(env.LLM_ENCRYPTION_KEY || ""),
  "LLM_ENCRYPTION_KEY 应为 64 位 hex",
);
try {
  const requireDb = createRequire(resolve(root, "packages/db/package.json"));
  const { Prisma } = requireDb("@prisma/client");
  const ready = !!Prisma?.dmmf?.datamodel?.models?.length;
  check(
    ready,
    ready
      ? "Prisma Client 已生成"
      : "Prisma Client 未就绪，请运行 pnpm db:generate",
  );
} catch {
  check(false, "Prisma Client 未就绪，请运行 pnpm db:generate");
}
try {
  for (const [name, port] of Object.entries(localPorts(file))) {
    const busy = listeners(port).length;
    check(!busy, `${name} ${port} ${busy ? "已占用" : "可用"}`);
  }
} catch (error) {
  check(false, error.message);
}
const minio = `http://${env.MINIO_ENDPOINT || "localhost"}:${env.MINIO_PORT || 29000}`;
await Promise.all([
  probe(
    "PostgreSQL",
    env.DATABASE_URL,
    "postgresql://localhost:25432",
    ["postgres:", "postgresql:"],
    5432,
  ),
  probe(
    "Redis",
    env.REDIS_URL,
    "redis://localhost:26379",
    ["redis:", "rediss:"],
    6379,
  ),
  probe(
    "MinIO",
    minio,
    "",
    ["http:"],
    80,
    !!(env.MINIO_ACCESS_KEY && env.MINIO_SECRET_KEY),
  ),
  probe(
    "OpenSandbox",
    env.OPENSANDBOX_URL,
    "http://localhost:2358",
    ["http:", "https:"],
    80,
  ),
]);
