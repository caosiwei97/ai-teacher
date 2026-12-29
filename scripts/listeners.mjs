import { spawnSync } from "node:child_process";

export function listeners(port) {
  const { status, error, stdout, stderr } = spawnSync(
    "lsof",
    ["-nP", "-a", `-iTCP:${port}`, "-sTCP:LISTEN", "-Fpc"],
    { encoding: "utf8", timeout: 3000 },
  );
  if (error)
    throw new Error(`无法调用 lsof（${error.code}），请检查安装和权限`);
  if (status === 1 && !stdout && !stderr) return [];
  if (status !== 0 || stderr)
    throw new Error(`lsof 检查端口 ${port} 失败，请检查权限`);
  const rows = [...stdout.matchAll(/^p(\d+)\nc(.+)$/gm)];
  if (!rows.length) throw new Error("无法识别 lsof 输出");
  return rows.map(([, pid, command]) => ({ pid: Number(pid), command }));
}
