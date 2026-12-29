import type { ChatTurnJobData } from "../agent/modes/policy";
export type {
  ChatTurnJobData,
  RoadmapNodePayload,
} from "../agent/modes/policy";
import { chatChannels } from "@ai-teacher/shared/services/chat-channels";
import { Worker as BullWorker } from "bullmq";
import Redis from "ioredis";
import { prisma } from "@ai-teacher/db";
import { createSSEEvent, SSEEventType } from "@ai-teacher/shared";
import { runAgentLoop } from "../agent/run-agent-loop";
import { finishTurnUi, createTurnUiPublisher } from "../agent/turn-ui";
import {
  createTurnTrace,
  type TurnTraceContext,
} from "@ai-teacher/shared/services/observability";
import { buildLearnerProfile } from "../lib/learner-profile";
import { MessageService } from "../agent/services/message-service";
import { getProviderForJob } from "../agent/modes/provider";
import { resolveModePolicy } from "../agent/modes";
import {
  buildToolsRecord,
  describePromptTools,
  collectPromptSection,
} from "../agent/modes/tools";
export { scopeToolsForTurn } from "../agent/modes/tools";
const REDIS_URL = process.env.REDIS_URL || "redis://localhost:26379";
const STREAM_TIMEOUT_MS = 120_000;

function createPublisher(): Redis {
  return new Redis(REDIS_URL, { maxRetriesPerRequest: null });
}

export function createChatTurnWorker(
  connection?: Redis,
): BullWorker<ChatTurnJobData> {
  const publisher = createPublisher();

  const worker = new BullWorker<ChatTurnJobData>(
    "chat-turn",
    async (job) => {
      const { messageId, sessionId } = job.data;
      const { stream: channel, control: controlChannel } = chatChannels(
        sessionId,
        REDIS_URL,
      );

      const abortController = new AbortController();
      const controlSubscriber = new Redis(REDIS_URL, {
        maxRetriesPerRequest: null,
        enableReadyCheck: false,
      });
      controlSubscriber.on("message", (_ch, payload) => {
        try {
          const msg = JSON.parse(payload);
          if (msg.type === "abort") {
            console.log(`[chat-turn] abort signal for session ${sessionId}`);
            abortController.abort();
          }
        } catch {
          /* ignore malformed control messages */
        }
      });
      console.log(
        `[chat-turn] processing job ${job.id} for session ${sessionId}`,
      );

      await prisma.message.update({
        where: { id: messageId },
        data: { status: "processing" },
      });

      const obsCtx: TurnTraceContext = await createTurnTrace({
        sessionId,
        messageId,
        jobId: job.id ?? undefined,
        prisma,
      });

      const send = (type: SSEEventType, data: unknown) =>
        publisher.publish(channel, createSSEEvent(type, { data }));
      const ui = createTurnUiPublisher(send);
      let terminalAttempted = false;
      try {
        await controlSubscriber.subscribe(controlChannel);

        const session = await prisma.session.findUniqueOrThrow({
          where: { id: sessionId },
          select: {
            topic: true,
            teachingMode: true,
            activeMode: true,
            userId: true,
            llmConfigId: true,
            user: { select: { profile: true } },
            roadmap: { select: { nodes: { orderBy: { index: "asc" } } } },
          },
        });
        const { topic, teachingMode, userId, activeMode } = session;
        const roadmapNodes = session.roadmap?.nodes ?? [];
        const hasNodes = roadmapNodes.length > 0;

        const currentNode = hasNodes
          ? (roadmapNodes.find((node) => node.status === "in_progress") ??
            roadmapNodes.find((node) => node.status === "not_started") ??
            roadmapNodes.find((node) => node.status !== "mastered") ??
            roadmapNodes.at(-1))
          : null;

        const { identity, fallback, sandboxBaseUrl } = await getProviderForJob(
          userId,
          job.data.llmConfigId ?? session.llmConfigId ?? undefined,
        );
        const toolCtx = {
          prisma,
          userId,
          sessionId,
          provider: identity.provider,
          modelId: identity.modelId,
          modelIdentity: identity,
          currentUserContent: job.data.userContent,
          obsCtx,
          abortSignal: abortController.signal,
        };
        const policy = resolveModePolicy(activeMode, {
          job: job.data,
          sessionId,
          topic,
          teachingMode: teachingMode === "strict" ? "strict" : "warm",
          identity,
          sandboxBaseUrl,
          roadmapNodes,
          currentNode,
          learnerProfile:
            buildLearnerProfile(session.user.profile) || "首次学习",
          toolCtx,
          send,
          publisher,
          channel,
        });
        await policy.loadState();
        const shortcut = await policy.tryShortCircuit();
        async function run() {
          const defs = policy.selectTools();
          const prepared = await policy.buildContextMessages();
          await send(SSEEventType.ContextInfo, {
            estimatedHistoryTokens: prepared.tokenCount,
            compactionBudget: prepared.compactionBudget,
            needsCompaction: prepared.needsCompaction,
          });
          const section = collectPromptSection(defs);
          return runAgentLoop({
            sendUi: ui.send,
            identity,
            fallback,
            system:
              policy.buildPrompt() +
              (section ? "\n\n# 工具使用说明\n\n" + section : ""),
            messages: prepared.messages,
            tools: buildToolsRecord(defs, toolCtx),
            promptTools: describePromptTools(defs),
            currentNodeId: currentNode?.id,
            publisher,
            channel,
            timeoutMs: STREAM_TIMEOUT_MS,
            abortSignal: abortController.signal,
            obsCtx,
            toolCtx,
          });
        }
        const loopResult = shortcut ?? (await run());
        const { stopReason, assistantText, toolResults, steps } = loopResult;
        if (stopReason === "circuit-broken")
          throw new Error("检测到循环调用，已停止。请换个方式提问。");
        if (stopReason === "timeout")
          throw new Error("模型响应超时，请稍后重试。");
        if (!shortcut && stopReason !== "aborted")
          await policy.postProcessTurn(loopResult);
        await finishTurnUi(loopResult, currentNode?.id, ui.send);
        await MessageService.persistTurn(
          sessionId,
          assistantText,
          toolResults,
          { hidden: !!shortcut },
        );
        await prisma.message.update({
          where: { id: messageId },
          data: { status: "completed" },
        });
        await obsCtx.finish(stopReason === "aborted" ? "aborted" : "success", {
          stepCount: steps,
        });
        terminalAttempted = true;
        await publisher.publish(
          channel,
          createSSEEvent(
            SSEEventType.Done,
            stopReason === "aborted" ? { reason: "aborted" } : undefined,
          ),
        );

        console.log(
          `[chat-turn] completed job ${job.id} for session ${sessionId} (${loopResult.steps} steps, stop: ${loopResult.stopReason})`,
        );
      } catch (error) {
        // 发布响应丢失时无法确定 Done 是否已送达，不能再发布相反的终态。
        if (terminalAttempted) throw error;
        await ui.clear().catch((err) => console.error("清理临时卡片失败", err));
        console.error(
          `[chat-turn] error in job ${job.id} for session ${sessionId}:`,
          error,
        );

        await prisma.message.update({
          where: { id: messageId },
          data: { status: "failed" },
        });

        const errorMessage =
          error instanceof Error ? error.message : String(error);
        await obsCtx.finish("error", { errorMessage });

        const userMessage = errorMessage.includes("ModelMessage[] schema")
          ? "AI 服务内部错误，请重新发送消息"
          : errorMessage;
        await publisher.publish(
          channel,
          createSSEEvent(SSEEventType.Error, {
            data: { message: userMessage },
          }),
        );

        throw error;
      } finally {
        controlSubscriber.unsubscribe(controlChannel);
        controlSubscriber.quit();
      }
    },
    {
      connection: connection ?? {
        host: new URL(REDIS_URL).hostname,
        port: Number(new URL(REDIS_URL).port),
      },
      concurrency: 5,
    },
  );

  worker.on("failed", (job, err) => {
    console.error(`[chat-turn] job ${job?.id} failed:`, err.message);
  });

  worker.on("completed", (job) => {
    console.log(`[chat-turn] job ${job.id} completed`);
  });

  worker.on("closing", () => {
    publisher.quit().catch(() => {});
  });

  return worker;
}
