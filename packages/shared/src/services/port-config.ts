type Env = Record<string, string | undefined>;

function port(key: string, value: string) {
  if (!/^[1-9]\d*$/.test(value) || Number(value) > 65535) {
    throw new Error(`${key} 必须是 1 到 65535 之间的整数`);
  }
  return Number(value);
}

export function resolvePorts(external: Env, file: Env = {}) {
  if (
    external.WEB_PORT !== undefined &&
    external.PORT !== undefined &&
    external.WEB_PORT !== external.PORT
  ) {
    throw new Error("WEB_PORT 与 PORT 冲突，请统一使用 WEB_PORT");
  }
  const ports = {
    WEB_PORT: port(
      "WEB_PORT",
      external.WEB_PORT ?? external.PORT ?? file.WEB_PORT ?? "38421",
    ),
    SERVER_PORT: port(
      "SERVER_PORT",
      external.SERVER_PORT ?? file.SERVER_PORT ?? "38422",
    ),
    WORKER_PORT: port(
      "WORKER_PORT",
      external.WORKER_PORT ?? file.WORKER_PORT ?? "38423",
    ),
  };
  if (new Set(Object.values(ports)).size !== 3) {
    throw new Error("WEB_PORT、SERVER_PORT 和 WORKER_PORT 不能重复");
  }
  return ports;
}
