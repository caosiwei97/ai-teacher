import { once } from "node:events";
import { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocket, WebSocketServer } from "ws";
import { expect, it, vi } from "vitest";
import { ensureSandbox } from "./services/sandbox";

vi.mock("@ai-teacher/shared/services/load-env", () => ({}));
vi.mock("@ai-teacher/db", () => ({ prisma: { interviewResult: {} } }));
vi.mock("./services/queue", () => ({ chatQueue: {}, sourceQueue: {} }));
vi.mock("./services/sandbox", () => ({
  ensureSandbox: vi.fn(),
  registerShutdownHook: vi.fn(),
}));
vi.mock("@ai-teacher/shared/services/storage", () => ({
  ensureBucket: async () => {},
}));
vi.mock("@ai-teacher/shared/services/llm-backfill", () => ({
  backfillLlmConfigsFromEnv: async () => ({ inserted: 0 }),
}));

it("存活检查和 PTY 升级只允许当前 Web 的两个 Origin 或无 Origin", async () => {
  const upstream = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await once(upstream, "listening");
  upstream.on("connection", (socket) =>
    socket.on("message", (data) => socket.send(data)),
  );
  vi.mocked(ensureSandbox).mockResolvedValue(
    "127.0.0.1:" + (upstream.address() as AddressInfo).port,
  );
  vi.stubEnv("WEB_PORT", "39421");
  vi.stubEnv("PORT", "38421");
  vi.stubEnv("SERVER_PORT", "39422");
  vi.stubEnv("WORKER_PORT", "39423");
  // 使用真实 HTTP 服务器，交给系统分配回环端口。
  const listen = Server.prototype.listen;
  let server: Server | undefined;
  vi.spyOn(Server.prototype, "listen").mockImplementationOnce(function (
    this: Server,
  ) {
    server = Reflect.apply(listen, this, [0, "127.0.0.1"]);
    return this;
  });
  try {
    await import("./index");
    if (!server) throw Error("Server 未启动");
    if (!server.listening) await once(server, "listening");
    const host = "127.0.0.1:" + (server.address() as AddressInfo).port;
    for (const [origin, allowed] of [
      ["http://localhost:39421", true],
      ["http://127.0.0.1:39421", true],
      [undefined, true],
      ["http://localhost:38421", false],
      ["http://localhost:39421.example", false],
    ] as const) {
      const res = await fetch("http://" + host + "/health", {
        headers: origin ? { origin } : {},
      });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true });
      expect(res.headers.get("access-control-allow-origin")).toBe(
        allowed && origin ? origin : null,
      );
      const client = new WebSocket("ws://" + host + "/api/sandbox/pty/id/ws", {
        origin,
        handshakeTimeout: 1500,
      });
      try {
        if (!allowed) {
          await expect(once(client, "open")).rejects.toThrow(
            /socket hang up|ECONNRESET/,
          );
          continue;
        }
        await once(client, "open");
        client.send("ping");
        const [reply] = await once(client, "message");
        expect(String(reply)).toBe("ping");
      } finally {
        client.terminate();
      }
    }
    expect(ensureSandbox).toHaveBeenCalledTimes(3);
  } finally {
    server?.close();
    for (const client of upstream.clients) client.terminate();
    upstream.close();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  }
});
