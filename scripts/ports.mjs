import { spawnSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { localPorts } from "./local-env.mjs";
import { listeners } from "./listeners.mjs";

function signal(pid, sig) {
  try {
    process.kill(pid, sig);
    return true;
  } catch (error) {
    if (error.code === "ESRCH") return false;
    throw new Error(`无法向 PID ${pid} 发送信号（${error.code}），请检查权限`);
  }
}

function alive(pid) {
  if (!signal(pid, 0)) return false;
  // 父进程尚未回收的僵尸进程仍能通过 kill(pid, 0)，但已退出。
  const result = spawnSync("ps", ["-o", "stat=", "-p", String(pid)], {
    encoding: "utf8",
    timeout: 1000,
  });
  if (result.error || result.stderr)
    throw new Error("无法用 ps 复核进程，请检查安装和权限");
  return result.status === 0 && !result.stdout.trim().startsWith("Z");
}

async function main() {
  const ports = localPorts();
  const targets = new Map();
  for (const [key, port] of Object.entries(ports)) {
    for (const { pid, command } of listeners(port)) {
      console.log(`${key}=${port} 已被占用，PID ${pid}（${command}）`);
      targets.set(pid, { port, command });
    }
  }
  if (!targets.size) return;
  if (!process.argv.includes("--kill")) {
    throw new Error(
      "请修改 WEB_PORT、SERVER_PORT 或 WORKER_PORT。确认所有监听进程均可停止后，才可执行 pnpm ports:kill。",
    );
  }
  for (const [pid, { port, command }] of targets) {
    if (
      listeners(port).some((row) => row.pid === pid && row.command === command)
    ) {
      console.log(`向 PID ${pid} 发送 SIGTERM`);
      signal(pid, "SIGTERM");
    }
  }
  for (let i = 0; i < 20; i++) {
    await delay(100);
    if (![...targets.keys()].some(alive)) break;
  }
  const remaining = [...targets.keys()].filter(alive);
  if (remaining.length)
    throw new Error(`仍在运行的 PID：${remaining.join(", ")}，请手动检查`);
  for (const port of Object.values(ports)) {
    if (listeners(port).length) throw new Error(`端口 ${port} 仍有监听进程`);
  }
  console.log("监听进程已退出，端口已释放。");
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
