import { prisma } from "@ai-teacher/db";
import { StructuredSummarySchema, SSEEventType } from "@ai-teacher/shared";
import { createSessionTrace } from "@ai-teacher/shared/services/observability";
import { observedGenerateText } from "@ai-teacher/shared/services/observed-llm";
import { ContextManager } from "../context-manager";
import {
  createFallbackInteractiveBlock,
  toolResultsHaveInteractiveBlock,
} from "../fallback-interactive";
import { buildTutorSystemPrompt } from "../prompts/tutor";
import { tutorToolDefinitions } from "../tools/create-tools";
import { createDelegateTaskTool } from "../tools/delegate-task";
import { subagentConfigs } from "../subagents";
import { scopeToolsForTurn } from "./tools";
import { parseDiagnosticHiddenContent, readCalibration } from "./diagnostic";
import type { ModePolicy, TurnInput } from "./policy";
import { publishToolSideEffects } from "../tool-side-effects";

export function dialogue(input: TurnInput): ModePolicy {
  const {
    job,
    sessionId,
    topic,
    roadmapNodes,
    identity,
    currentNode,
    toolCtx,
    send,
  } = input;
  const rawMessages = job.messages;
  const hasNodes = roadmapNodes.length > 0;
  const isDiagnosisPhase =
    !hasNodes || roadmapNodes.every((n) => n.status === "not_started");
  const allTools = [...tutorToolDefinitions];
  allTools.push(
    createDelegateTaskTool(
      subagentConfigs,
      {
        get: (name) => allTools.find((t) => t.name === name),
        getAll: () => allTools,
      },
      () => identity.model,
    ),
  );
  let calibration = readCalibration(null);
  let readySourceCount = 0;
  let needsCompaction = false;
  const contextManager = new ContextManager({
    loadSummary: async (sid) => {
      const s = await prisma.session.findUnique({
        where: { id: sid },
        select: { summary: true },
      });
      if (!s?.summary) return null;
      const parsed = StructuredSummarySchema.safeParse(s.summary);
      return parsed.success ? parsed.data : null;
    },
    saveSummary: async (sid, summary) => {
      await prisma.session.update({
        where: { id: sid },
        data: { summary: JSON.parse(JSON.stringify(summary)) },
      });
    },
    modelIdentity: identity,
  });
  return {
    async loadState() {
      const previous = await prisma.message.findFirst({
        where: {
          sessionId,
          hidden: true,
          role: "learner",
          content: { startsWith: "[Quiz Response]" },
          status: "completed",
        },
        orderBy: { createdAt: "desc" },
        select: { metadata: true },
      });
      calibration = readCalibration(previous?.metadata);
      readySourceCount = await prisma.source.count({
        where: { userId: toolCtx.userId, status: "ready" },
      });
    },
    async tryShortCircuit() {
      const diagnostic =
        !hasNodes && parseDiagnosticHiddenContent(job.userContent);
      if (!diagnostic) return;
      const { diagnosticCalibration, ...answer } = diagnostic;
      const message = await prisma.message.findUnique({
        where: { id: job.messageId },
        select: { metadata: true },
      });
      const previous = message?.metadata;
      await prisma.message.update({
        where: { id: job.messageId },
        data: {
          hidden: true,
          metadata: {
            ...(previous &&
            typeof previous === "object" &&
            !Array.isArray(previous)
              ? previous
              : {}),
            diagnosticCalibration,
          },
        },
      });
      const def = allTools.find((t) => t.name === "generateRoadmap")!;
      const args = { topic, ...answer };
      const t0 = Date.now();
      await send(SSEEventType.StepStart, { step: 0, total: 1, t0 });
      await send(SSEEventType.ToolCall, { toolName: def.name, input: args });
      const handle = await toolCtx.obsCtx?.startTool({ toolName: def.name });
      let result;
      try {
        toolCtx.abortSignal?.throwIfAborted();
        result = await def.execute(args, toolCtx);
        if (handle)
          await toolCtx.obsCtx?.finishTool(handle, { status: "success" });
      } catch (error) {
        if (handle)
          await toolCtx.obsCtx?.finishTool(handle, {
            status: "error",
            errorMessage: String(error),
          });
        throw error;
      }
      const entry = { toolName: def.name, result };
      await send(SSEEventType.ToolResult, entry);
      await publishToolSideEffects(input.publisher, input.channel, {
        toolName: def.name,
        output: result,
      });
      await send(SSEEventType.StepEnd, {
        step: 0,
        durationMs: Date.now() - t0,
      });
      return {
        assistantText: "",
        steps: 1,
        stopReason: "stop-tool",
        toolResults: [entry],
      };
    },
    buildPrompt() {
      return (
        buildTutorSystemPrompt({
          topic,
          currentNode: currentNode ?? {
            id: "pending",
            title: topic,
            description: "等待诊断后生成学习路线",
          },
          allNodes: roadmapNodes,
          masteredNodes:
            roadmapNodes
              .filter((n) => n.status === "mastered")
              .map((n) => n.title)
              .join(", ") || "无",
          learnerProfile: input.learnerProfile,
          teachingMode: input.teachingMode,
          isDiagnosisPhase,
          sandboxModel: identity.modelId,
          sandboxBaseUrl: input.sandboxBaseUrl,
          calibration,
        }) +
        (readySourceCount
          ? `\n学习者有 ${readySourceCount} 份就绪资料，相关问题请使用 retrieveContext 检索。`
          : "")
      );
    },
    selectTools: () => scopeToolsForTurn(allTools, job.userContent),
    async buildContextMessages() {
      const prepared = await contextManager.prepareForStream(
        sessionId,
        rawMessages,
      );
      needsCompaction = prepared.needsCompaction;
      return { ...prepared, compactionBudget: contextManager.compactionBudget };
    },
    async postProcessTurn(turn) {
      if (
        job.userContent.startsWith("[Continue]") &&
        currentNode &&
        !turn.incompleteUi &&
        !toolResultsHaveInteractiveBlock(turn.toolResults)
      ) {
        const entry = {
          toolName: "renderUI",
          result: {
            success: true,
            fallback: true,
            reason: "missing_interactive_lesson",
            uiBlocks: [createFallbackInteractiveBlock(currentNode)],
          },
        };
        turn.toolResults.push(entry);
        await send(SSEEventType.ToolResult, entry);
      }
      if (needsCompaction) {
        void createSessionTrace(sessionId, prisma)
          .then((obs) =>
            contextManager.compactAfterStream(sessionId, rawMessages, obs),
          )
          .catch((error) => console.error("摘要生成失败", error));
      }
      if (
        !hasNodes &&
        topic === "未命名对话" &&
        !job.userContent.startsWith("[Quiz Response]")
      ) {
        try {
          const obsCtx = await createSessionTrace(sessionId, prisma);
          const { text } = await observedGenerateText(
            { identity, obsCtx, phase: "session-title" },
            {
              system:
                "根据用户的学习主题或首条消息，生成一个不超过 10 个汉字的简洁标题。只输出标题本身，不要引号、不要标点、不要解释。",
              prompt: job.userContent,
            },
          );
          const title = text
            .trim()
            .replace(/["'。.!！？?]/g, "")
            .slice(0, 10);
          if (title) {
            await prisma.session.update({
              where: { id: sessionId },
              data: { topic: title },
            });
            await send(SSEEventType.TitleUpdated, { title });
          }
        } catch (error) {
          console.error("标题生成失败", error);
        }
      }
    },
  };
}
