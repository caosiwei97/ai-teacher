import "@ai-teacher/shared/services/load-env";
import { resolvePorts } from "@ai-teacher/shared/services/port-config";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import { createAdaptorServer } from "@hono/node-server";
import { WebSocket as WsClient, WebSocketServer } from "ws";
import { errorHandler } from "./middleware/error-handler";
import { sessionsRoute } from "./routes/sessions";
import { sessionDetailRoute } from "./routes/session-detail";
import { reviewRoute } from "./routes/review";
import { interviewRoute } from "./routes/interview";
import { diagnosticRoute } from "./routes/diagnostic";
import { suggestedTopicsRoute } from "./routes/suggested-topics";
import { suggestReplyRoute } from "./routes/suggest-reply";
import { quickQuestionRoute } from "./routes/quick-question";
import { chatRoute } from "./routes/chat";
import { sandboxRoute } from "./routes/sandbox";
import { llmConfigRoute } from "./routes/llm-config";
import { sourcesRoute } from "./routes/sources";
import { observabilityRoute } from "./routes/observability";
import { ensureSandbox, registerShutdownHook } from "./services/sandbox";
import { ensureBucket } from "@ai-teacher/shared/services/storage";
import { backfillLlmConfigsFromEnv } from "@ai-teacher/shared/services/llm-backfill";
import { prisma } from "@ai-teacher/db";

const app = new Hono();

app.use("*", logger());
const { WEB_PORT: webPort, SERVER_PORT: port } = resolvePorts({}, process.env);
const origins = [`http://localhost:${webPort}`, `http://127.0.0.1:${webPort}`];
app.use("*", cors({ origin: origins, credentials: true }));
app.get("/health", (c) => c.json({ ok: true }));
app.onError(errorHandler);

// Mount more specific routes before less specific ones
app.route("/api/sessions/:sessionId/diagnostic", diagnosticRoute);
app.route("/api/sessions/:sessionId/review", reviewRoute);
app.route("/api/sessions/:sessionId/interview", interviewRoute);
app.route("/api/sessions/:sessionId", sessionDetailRoute);
app.route("/api/sessions", sessionsRoute);
app.route("/api/suggested-topics", suggestedTopicsRoute);
app.route("/api/suggest-reply", suggestReplyRoute);
app.route("/api/quick-question", quickQuestionRoute);
app.route("/api/chat", chatRoute);
app.route("/api/sandbox", sandboxRoute);
app.route("/api/llm", llmConfigRoute);
app.route("/api/sources", sourcesRoute);
app.route("/api/observability", observabilityRoute);

const server = createAdaptorServer({ fetch: app.fetch, port });

const wss = new WebSocketServer({ noServer: true });

server.on("upgrade", async (req, socket, head) => {
  const match = req.url?.match(/^\/api\/sandbox\/pty\/([^/]+)\/ws/);
  if (!match) {
    socket.destroy();
    return;
  }

  const origin = req.headers.origin;
  if (origin !== undefined && !origins.includes(origin)) {
    socket.destroy();
    return;
  }

  const sessionId = match[1];

  try {
    const execdUrl = await ensureSandbox();
    const upstream = new WsClient(`ws://${execdUrl}/pty/${sessionId}/ws`);

    upstream.on("open", () => {
      wss.handleUpgrade(req, socket, head, (clientWs) => {
        upstream.on("message", (data: Buffer | string, isBinary: boolean) => {
          if (clientWs.readyState === WsClient.OPEN) {
            clientWs.send(data, { binary: isBinary });
          }
        });

        clientWs.on("message", (data: Buffer | string, isBinary: boolean) => {
          if (upstream.readyState === WsClient.OPEN) {
            upstream.send(data, { binary: isBinary });
          }
        });

        clientWs.on("close", () => upstream.close());
        upstream.on("close", () => clientWs.close());
        upstream.on("error", () => clientWs.close());
        clientWs.on("error", () => upstream.close());
      });
    });

    upstream.on("error", () => {
      socket.destroy();
    });
  } catch {
    socket.destroy();
  }
});

if (!(prisma as unknown as Record<string, unknown>).interviewResult) {
  console.error("[startup] prisma.interviewResult 未就绪。请运行 `pnpm db:generate` 后重启。");
  process.exit(1);
}

server.listen(port, async () => {
  registerShutdownHook();
  // MinIO bucket 幂等创建（fire-and-forget：失败仅日志，不阻断 server 启动）
  ensureBucket().catch((err) => console.error(`[storage] ensureBucket failed: ${err.message}`));
  // 启动时回填 .env 的 LLM KEY 到 DB（幂等，失败不阻塞启动）
  backfillLlmConfigsFromEnv(prisma, "seed-user-ai-teacher")
    .then((r) => {
      if (r.inserted > 0) console.log(`[backfill] 从 .env 回填了 ${r.inserted} 条 LLM 配置`);
    })
    .catch((err) => console.error("[backfill] 回填失败（不阻塞）:", err));
  console.log(`[server] Hono API server running on http://localhost:${port}`);
});
