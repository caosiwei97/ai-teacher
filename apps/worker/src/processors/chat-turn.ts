import { chatChannels } from "@ai-teacher/shared/services/chat-channels";
import { Worker as BullWorker } from "bullmq";
import Redis from "ioredis";
import { prisma } from "@ai-teacher/db";
import {
  StructuredSummarySchema,
  createSSEEvent,
  SSEEventType,
} from "@ai-teacher/shared";
import { tool as aiTool, generateText, type Tool, type LanguageModelUsage } from "ai";
import { z } from "zod";
import { runAgentLoop } from "../agent/run-agent-loop";
import {
  createFallbackInteractiveBlock,
  toolResultsHaveInteractiveBlock,
} from "../agent/fallback-interactive";
import type { PromptToolDescriptor } from "../agent/context-breakdown";
import {
  tutorToolDefinitions,
  reviewToolDefinitions,
  interviewToolDefinitions,
} from "../agent/tools/create-tools";
import { createDelegateTaskTool } from "../agent/tools/delegate-task";
import { finalizeInterviewTool } from "../agent/tools/finalize-interview";
import { renderUITool } from "../agent/tools/render-ui";
import { subagentConfigs } from "../agent/subagents";
import { MessageService } from "../agent/services/message-service";
import { buildLearnerProfile } from "../lib/learner-profile";
import { ContextManager } from "../agent/context-manager";
import { buildTutorSystemPrompt } from "../agent/prompts/tutor";
import { buildReviewSystemPrompt } from "../agent/prompts/review";
import { buildInterviewSystemPrompt } from "../agent/prompts/interview";
import { InterviewService } from "@ai-teacher/shared/services/interview-service";
import type { QuestionLogEntry } from "@ai-teacher/shared/services/interview-service";
import { ReviewService } from "@ai-teacher/shared/services/review-service";
import type { ReviewAttemptOutput } from "@ai-teacher/shared";
import type { InterviewResult } from "@prisma/client";
import {
  buildInterviewAttemptMessages,
  buildReviewAttemptMessages,
} from "../agent/attempt-context";
import {
  mapInterviewScopeNodeTitles,
  mapReviewAttemptScopeNodes,
} from "../agent/attempt-scope";
import {
  createProviderForConfig,
  getFallbackProviderIdentity,
  toLogicalProvider,
  type LogicalProvider,
} from "@ai-teacher/shared/services/provider-registry";
import { decrypt } from "@ai-teacher/shared/services/crypto";
import { resolveProviderConfig, resolveFallbackConfigs } from "@ai-teacher/shared/services/provider-select";
import {
  createTurnTrace,
  createSessionTrace,
  type TurnTraceContext,
} from "@ai-teacher/shared/services/observability";
import type { ToolDefinition, ToolExecutionContext } from "../agent/types";

const REDIS_URL = process.env.REDIS_URL || "redis://localhost:26379";
const STREAM_TIMEOUT_MS = 120_000;

export interface RoadmapNodePayload {
  id: string;
  index: number;
  title: string;
  description: string;
  status: string;
  masteryScore: number;
  memoryStrength: number;
  lastReviewedAt: Date | null;
  nextReviewAt: Date | null;
  reviewInterval: number;
}

export interface ChatTurnJobData {
  messageId: string;
  sessionId: string;
  userContent: string;
  messages: Array<{ role: "user" | "assistant"; content: string }>;
  hidden?: boolean;
  topic?: string;
  teachingMode?: string;
  activeMode?: string;
  userId?: string;
  roadmapNodes?: RoadmapNodePayload[];
  llmConfigId?: string;
}

function createPublisher(): Redis {
  return new Redis(REDIS_URL, { maxRetriesPerRequest: null });
}

interface LlmJobConfig {
  providerFn: (
    modelId: string,
  ) => ReturnType<ReturnType<typeof createProviderForConfig>>;
  sandboxModel?: string;
  sandboxBaseUrl?: string;
  fallbackModelId?: string;
  fallbackProviderFn?: (modelId: string) => ReturnType<ReturnType<typeof createProviderForConfig>>;
  fallbackModel?: string;
  // 可观测逻辑身份（provider 取配置层值，禁止用 SDK model.provider）
  provider: LogicalProvider;
  modelId: string;
  fallbackProvider?: LogicalProvider;
}

const FALLBACK_MODEL_ID = "deepseek-v4-flash";

async function getProviderForJob(llmConfigId?: string): Promise<LlmJobConfig> {
  // MOCK_LLM 模式（E2E）直接用 mock provider，不解密 seed key
  // （seed LlmConfig 用 dev LLM_ENCRYPTION_KEY 加密，与 E2E TEST_ENCRYPTION_KEY 不一致，
  //  解密会抛 "Unsupported state or unable to authenticate data" 导致 chat-turn job 失败）
  if (process.env.MOCK_LLM === "true") {
    const mockIdentity = getFallbackProviderIdentity();
    return {
      providerFn: mockIdentity.providerFn,
      provider: mockIdentity.provider,
      modelId: FALLBACK_MODEL_ID,
    };
  }

  const resolved = await resolveProviderConfig(prisma, {
    userId: "seed-user-ai-teacher",
    llmConfigId,
  });

  if (resolved.config) {
    const apiKey = decrypt(resolved.config.encryptedKey);
    const providerFn = createProviderForConfig({
      provider: resolved.config.provider,
      apiKey,
      baseUrl: resolved.config.baseUrl ?? undefined,
    });
    const { fallbackModelId, fallbackConfig } = await resolveFallbackConfigs(prisma, resolved.config, "seed-user-ai-teacher");
    const job: LlmJobConfig = {
      providerFn,
      sandboxModel: resolved.config.defaultModel,
      sandboxBaseUrl: resolved.config.baseUrl ?? undefined,
      fallbackModelId: fallbackModelId ?? undefined,
      provider: toLogicalProvider(resolved.config.provider),
      modelId: resolved.config.defaultModel,
    };
    if (fallbackModelId) {
      // 同 provider 换模型降级
      job.fallbackProvider = toLogicalProvider(resolved.config.provider);
      job.fallbackModel = fallbackModelId;
    }
    if (fallbackConfig) {
      const fbApiKey = decrypt(fallbackConfig.encryptedKey);
      job.fallbackProviderFn = createProviderForConfig({
        provider: fallbackConfig.provider,
        apiKey: fbApiKey,
        baseUrl: fallbackConfig.baseUrl ?? undefined,
      });
      // 跨 provider 降级覆盖（degradeStep 优先 fallbackModel ?? fallbackProviderModel）
      job.fallbackProvider = toLogicalProvider(fallbackConfig.provider);
      job.fallbackModel = fallbackConfig.defaultModel;
    }
    return job;
  }

  const envIdentity = getFallbackProviderIdentity();
  return {
    providerFn: envIdentity.providerFn,
    provider: envIdentity.provider,
    modelId: FALLBACK_MODEL_ID,
  };
}

// 首条消息后异步生成 ≤10 字标题：调一次轻量模型，失败保留「未命名对话」不阻断主流程
// 内部不再吞错误，由调用方 try/catch + finishGeneration 处理
async function generateSessionTitle(
  providerFn: LlmJobConfig["providerFn"],
  modelId: string,
  firstMessage: string,
): Promise<{ title: string | null; usage?: LanguageModelUsage }> {
  const model = providerFn(modelId);
  const { text, usage } = await generateText({
    model,
    system:
      "根据用户的学习主题或首条消息，生成一个不超过 10 个汉字的简洁标题。只输出标题本身，不要引号、不要标点、不要解释。",
    prompt: firstMessage,
  });
  const title = text
    .trim()
    .replace(/["""''。.!！？?]/g, "")
    .slice(0, 10);
  return { title: title || null, usage };
}

function buildToolsRecord(
  toolDefs: ToolDefinition[],
  ctx: ToolExecutionContext,
): Record<string, Tool> {
  const result: Record<string, Tool> = {};
  for (const def of toolDefs) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    result[def.name] = aiTool({
      description: def.description,
      inputSchema: def.inputSchema as any,
      execute: async (
        params: Record<string, unknown>,
        options?: { toolCallId?: string },
      ) => {
        const toolHandle = ctx.obsCtx
          ? await ctx.obsCtx.startTool({
              toolName: def.name,
              generationId: ctx.currentGenerationId,
              toolCallId: options?.toolCallId,
            })
          : undefined;
        try {
          const toolResult = await def.execute(params, ctx);
          if (toolHandle && ctx.obsCtx) {
            await ctx.obsCtx.finishTool(toolHandle, {
              status: "success",
              paramsJson: params,
            });
          }
          return toolResult;
        } catch (err) {
          if (toolHandle && ctx.obsCtx) {
            await ctx.obsCtx.finishTool(toolHandle, {
              status: "error",
              paramsJson: params,
              errorMessage: err instanceof Error ? err.message : String(err),
            });
          }
          throw err;
        }
      },
    });
  }
  return result;
}

function collectPromptSection(toolDefs: ToolDefinition[]): string {
  const sections: string[] = [];
  for (const def of toolDefs) {
    if (def.promptSnippet) sections.push(def.promptSnippet);
    if (def.promptGuidelines && def.promptGuidelines.length > 0) {
      sections.push(def.promptGuidelines.map((g) => `- ${g}`).join("\n"));
    }
  }
  return sections.join("\n\n");
}

function describePromptTools(
  toolDefs: ToolDefinition[],
): PromptToolDescriptor[] {
  return toolDefs.map((def) => {
    let inputSchema: unknown;
    try {
      inputSchema = z.toJSONSchema(def.inputSchema);
    } catch {
      inputSchema = { type: "object" };
    }
    return {
      name: def.name,
      description: def.description,
      inputSchema,
    };
  });
}

export function scopeToolsForTurn(
  toolDefs: ToolDefinition[],
  userContent: string,
): ToolDefinition[] {
  if (!userContent.startsWith("[Continue]")) return toolDefs;

  const allowedOnAutoContinue = new Set([
    "renderUI",
    "pushCode",
    "executeCode",
    "retrieveContext",
  ]);
  return toolDefs.filter((def) => allowedOnAutoContinue.has(def.name));
}

function parseDiagnosticHiddenContent(content: string): {
  learnerLevel: "beginner" | "intermediate" | "advanced";
  diagnosticSummary: string;
  startHint: string;
} | null {
  if (!content.startsWith("[Quiz Response]")) return null;

  const lower = content.toLowerCase();
  const advancedMatches = (lower.match(/\b(d|advanced|高级|很熟悉|深入|系统)\b/g) ?? [])
    .length;
  const intermediateMatches = (lower.match(/\b(c|intermediate|中级|基本理解|了解)\b/g) ?? [])
    .length;
  const beginnerMatches = (lower.match(/\b(a|beginner|初学|完全|不了解|没有|没听说)\b/g) ?? [])
    .length;

  let learnerLevel: "beginner" | "intermediate" | "advanced" = "beginner";
  if (
    beginnerMatches >= advancedMatches &&
    beginnerMatches >= intermediateMatches
  ) {
    learnerLevel = "beginner";
  } else if (advancedMatches >= 2 && advancedMatches >= intermediateMatches) {
    learnerLevel = "advanced";
  } else if (intermediateMatches >= 2 || advancedMatches === 1) {
    learnerLevel = "intermediate";
  }

  return {
    learnerLevel,
    diagnosticSummary: `系统根据诊断作答自动判定为${learnerLevel === "beginner" ? "初学者" : learnerLevel === "intermediate" ? "中级学习者" : "高级学习者"}。原始作答：${content.replace("[Quiz Response]", "").trim()}`,
    startHint:
      learnerLevel === "beginner"
        ? "从最基础概念、风险收益关系和常见工具开始"
        : learnerLevel === "intermediate"
          ? "从核心机制、工具对比和配置思路开始"
          : "从高级应用、误区辨析和综合实践开始",
  };
}

// Phase 1：面试兜底复盘——从 questionLog 推导薄弱点（答错或低分题的 feedback）
function deriveInterviewWeakPoints(log: QuestionLogEntry[]): string[] {
  const weak = log
    .filter((q) => !q.isCorrect || q.score < 60)
    .map((q) => q.feedback)
    .filter((f) => f && f.trim().length > 0);
  return weak.length > 0 ? weak : ["核心概念需进一步巩固"];
}

export function createChatTurnWorker(
  connection?: Redis,
): BullWorker<ChatTurnJobData> {
  const publisher = createPublisher();

  const worker = new BullWorker<ChatTurnJobData>(
    "chat-turn",
    async (job) => {
      const { messageId, sessionId, messages } = job.data;
      const { stream: channel, control: controlChannel } = chatChannels(sessionId, REDIS_URL);

      const abortController = new AbortController();
      const controlSubscriber = new Redis(REDIS_URL, {
        maxRetriesPerRequest: null,
        enableReadyCheck: false,
      });
      controlSubscriber.on("message", (_ch, payload) => {
        try {
          const msg = JSON.parse(payload);
          if (msg.type === "abort") {
            console.log(
              `[chat-turn] abort signal for session ${sessionId}`,
            );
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

      try {
        await controlSubscriber.subscribe(controlChannel);
        const hasPayloadData =
          job.data.topic !== undefined && job.data.userId !== undefined;

        let topic: string;
        let teachingMode: string;
        let activeMode: string;
        let userId: string;
        let roadmapNodes: RoadmapNodePayload[];
        let userProfile: Parameters<typeof buildLearnerProfile>[0] = null;

        if (hasPayloadData) {
          topic = job.data.topic!;
          teachingMode = job.data.teachingMode ?? "warm";
          activeMode = job.data.activeMode ?? "learning";
          userId = job.data.userId!;
          roadmapNodes = job.data.roadmapNodes ?? [];

          const user = await prisma.user.findUnique({
            where: { id: userId },
            include: { profile: true },
          });
          if (!user) throw new Error(`User ${userId} not found`);
          userProfile = user.profile;
        } else {
          console.log(
            `[chat-turn] job ${job.id} missing payload data, falling back to DB query`,
          );
          const session = await prisma.session.findUnique({
            where: { id: sessionId },
            include: {
              messages: { orderBy: { createdAt: "asc" } },
              roadmap: {
                include: { nodes: { orderBy: { index: "asc" } } },
              },
              user: { include: { profile: true } },
            },
          });

          if (!session) throw new Error(`Session ${sessionId} not found`);
          if (!session.roadmap) {
            throw new Error(`Session ${sessionId} has no roadmap`);
          }

          topic = session.topic;
          teachingMode = session.teachingMode ?? "warm";
          activeMode = session.activeMode;
          userId = session.userId;
          userProfile = session.user.profile;
          roadmapNodes = session.roadmap.nodes.map((n) => ({
            id: n.id,
            index: n.index,
            title: n.title,
            description: n.description,
            status: n.status,
            masteryScore: n.masteryScore,
            memoryStrength: n.memoryStrength,
            lastReviewedAt: n.lastReviewedAt,
            nextReviewAt: n.nextReviewAt,
            reviewInterval: n.reviewInterval,
          }));
        }

        const hasNodes = roadmapNodes.length > 0;

        const currentNode = hasNodes
          ? (roadmapNodes.find((node) => node.status === "in_progress") ??
            roadmapNodes.find((node) => node.status === "not_started") ??
            roadmapNodes.find((node) => node.status !== "mastered") ??
            roadmapNodes.at(-1))
          : null;

        const masteredNodes = hasNodes
          ? roadmapNodes
              .filter((node) => node.status === "mastered")
              .map((node) => node.title)
          : [];

        const llmJobConfig = await getProviderForJob(job.data.llmConfigId);
        const providerFn = llmJobConfig.providerFn;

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
          modelIdentity: {
            model: providerFn(llmJobConfig.modelId),
            provider: llmJobConfig.provider,
            modelId: llmJobConfig.modelId,
          },
        });

        const isDiagnosisPhase = hasNodes
          ? roadmapNodes.every((n) => n.status === "not_started")
          : true;

        // 迭代 051/052：按 session.activeMode 分流——review → 考官；interview → 面试官；learning → 既有 tutor
        const isReviewMode = activeMode === "review";
        const isInterviewMode = activeMode === "interview";

        let systemPrompt: string;
        let allToolDefs: ToolDefinition[];
        // Phase 1：attempt-scoped 上下文所需状态（review/interview 不携带学习聊天全量历史）
        let interview: InterviewResult | null = null;
        let reviewAttempt: ReviewAttemptOutput | null = null;
        // Phase 1：显式结束面试事件——点击「结束并复盘」发送的 sentinel 或等价自然语言
        const isFinalizeSignal =
          isInterviewMode &&
          /\[finalize-interview\]|结束面试|给我复盘/.test(job.data.userContent);

        if (isInterviewMode) {
          // 迭代 052：取/建 in_progress 面试记录，注入当前难度/streak/题数
          interview = await InterviewService.startOrGet(sessionId);
          const questionLog =
            (interview.questionLog as QuestionLogEntry[] | null) ?? [];
          const interviewScopeTitles = mapInterviewScopeNodeTitles(
            interview.scopeNodeIds,
            roadmapNodes,
          );
          systemPrompt = buildInterviewSystemPrompt({
            topic,
            difficulty: interview.difficulty as "easy" | "medium" | "hard",
            streak: interview.streak,
            questionCount: questionLog.length,
            masteredNodes: interviewScopeTitles,
          });
          // Phase 1：显式结束事件——立即收尾，不再出题/追问
          if (isFinalizeSignal) {
            systemPrompt +=
              "\n\n# 立即结束面试\n\n候选人已点击「结束并复盘」。立即调用 finalizeInterview（传 improvement + weakPoints）并用 renderUI 产 interviewScore 评分卡，不要再出题或追问。";
            // P1-4（浏览器验收竞态修复）：finalize 是高优先级事件，物理移除 scoreAnswer 工具，
            // 让 LLM 无法在结束请求这一轮继续生成追问/评分下一题，从根上消除
            // 「先继续生成追问，再过一会儿才出现评分卡」的竞态。只剩 finalizeInterview + renderUI。
            allToolDefs = [finalizeInterviewTool, renderUITool];
          } else {
            allToolDefs = [...interviewToolDefinitions];
          }
        } else if (isReviewMode) {
          // Phase 1：取当前复习 attempt（由 POST /review/start 创建），供 attempt-scoped transcript
          reviewAttempt = await ReviewService.getCurrentAttempt(sessionId).catch(
            () => null,
          );
          const scopeNodes = mapReviewAttemptScopeNodes(
            reviewAttempt,
            roadmapNodes,
          );
          systemPrompt = buildReviewSystemPrompt({
            topic,
            dueNodes: scopeNodes.map((n) => ({
              id: n.id,
              index: n.index,
              title: n.title,
              description: n.description,
              memoryStrength: n.memoryStrength,
              isOverdue: n.isOverdue,
            })),
            learnerProfile: buildLearnerProfile(userProfile) || "首次学习",
          });
          allToolDefs = [...reviewToolDefinitions];
        } else {
          systemPrompt = buildTutorSystemPrompt({
            topic,
            currentNode: currentNode
              ? {
                  id: currentNode.id,
                  title: currentNode.title,
                  description: currentNode.description,
                }
              : {
                  id: "pending",
                  title: topic,
                  description: "等待诊断后生成学习路线",
                },
            allNodes: hasNodes
              ? roadmapNodes.map((n) => ({
                  id: n.id,
                  index: n.index,
                  title: n.title,
                  status: n.status,
                }))
              : [],
            masteredNodes: masteredNodes.join(", ") || "无",
            learnerProfile: buildLearnerProfile(userProfile) || "首次学习",
            teachingMode: (teachingMode as "warm" | "strict") ?? "warm",
            isDiagnosisPhase,
            sandboxModel: llmJobConfig.sandboxModel,
            sandboxBaseUrl: llmJobConfig.sandboxBaseUrl,
          });
          const delegateTaskDef = createDelegateTaskTool(
            subagentConfigs,
            {
              get: (name: string) => allToolDefs.find((t) => t.name === name),
              getAll: () => allToolDefs,
            },
            providerFn,
          );
          allToolDefs = [...tutorToolDefinitions, delegateTaskDef];
        }

        // Build tools
        const toolCtx: ToolExecutionContext = {
          prisma,
          sessionId,
          userId,
          obsCtx,
          provider: llmJobConfig.provider,
          modelId: llmJobConfig.modelId,
          // 面试 scoreAnswer placeholder 防御：answer 命中「暂无回答」时用当前用户作答消息替代
          currentUserContent: job.data.userContent,
        };

        const deterministicDiagnostic = parseDiagnosticHiddenContent(
          job.data.userContent,
        );
        if (
          deterministicDiagnostic &&
          !hasNodes &&
          !isReviewMode &&
          !isInterviewMode
        ) {
          const generateRoadmapDef = allToolDefs.find(
            (def) => def.name === "generateRoadmap",
          );
          if (!generateRoadmapDef) {
            throw new Error("generateRoadmap tool not available");
          }

          await publisher.publish(
            channel,
            createSSEEvent(SSEEventType.StepStart, {
              step: 0,
              total: 1,
              t0: Date.now(),
            }),
          );
          await publisher.publish(
            channel,
            createSSEEvent(SSEEventType.ToolCall, {
              data: {
                toolName: "generateRoadmap",
                input: {
                  topic,
                  ...deterministicDiagnostic,
                },
              },
            }),
          );

          const detToolHandle = await obsCtx.startTool({
            toolName: "generateRoadmap",
            generationId: toolCtx.currentGenerationId,
          });
          let roadmapResult;
          try {
            roadmapResult = await generateRoadmapDef.execute(
              {
                topic,
                ...deterministicDiagnostic,
              },
              toolCtx,
            );
            await obsCtx.finishTool(detToolHandle, {
              status: "success",
            });
          } catch (err) {
            await obsCtx.finishTool(detToolHandle, {
              status: "error",
              errorMessage: err instanceof Error ? err.message : String(err),
            });
            throw err;
          }

          await publisher.publish(
            channel,
            createSSEEvent(SSEEventType.ToolResult, {
              data: { toolName: "generateRoadmap", result: roadmapResult },
            }),
          );
          if (roadmapResult.roadmapUpdate) {
            await publisher.publish(
              channel,
              createSSEEvent(SSEEventType.RoadmapUpdated, {
                data: {
                  nodes: (roadmapResult.roadmapUpdate as { nodes: unknown[] })
                    .nodes,
                },
              }),
            );
          }
          if (roadmapResult.sessionUpdate) {
            await publisher.publish(
              channel,
              createSSEEvent(SSEEventType.SessionUpdated, {
                data: roadmapResult.sessionUpdate,
              }),
            );
          }
          await MessageService.persistTurn(
            sessionId,
            "",
            [{ toolName: "generateRoadmap", result: roadmapResult }],
            { hidden: true },
          );
          await prisma.message.update({
            where: { id: messageId },
            data: { status: "completed" },
          });
          await obsCtx.finish("success", { stepCount: 1 });
          await publisher.publish(
            channel,
            createSSEEvent(SSEEventType.StepEnd, {
              step: 0,
              durationMs: 0,
            }),
          );
          await publisher.publish(channel, createSSEEvent(SSEEventType.Done));
          return;
        }

        const turnToolDefs = scopeToolsForTurn(allToolDefs, job.data.userContent);

        const toolPromptSection = collectPromptSection(turnToolDefs);
        const fullSystemPrompt = toolPromptSection
          ? `${systemPrompt}\n\n# 工具使用说明\n\n${toolPromptSection}`
          : systemPrompt;

        // 迭代 009：学习模式下若用户有已就绪的学习资料，提示 Agent 可用 retrieveContext 检索
        let ragHint = "";
        if (!isReviewMode && !isInterviewMode) {
          const readySourceCount = await prisma.source.count({
            where: { userId, status: "ready" },
          });
          ragHint =
            readySourceCount > 0
              ? `\n\n# 学习资料\n\n学习者已上传 ${readySourceCount} 份学习资料（已就绪可检索）。当问题涉及资料内容时，使用 retrieveContext 工具检索相关片段，基于资料内容教学。`
              : "";
        }
        const finalSystemPrompt = `${fullSystemPrompt}${ragHint}`;

        const tools = buildToolsRecord(turnToolDefs, toolCtx);
        const promptTools = describePromptTools(turnToolDefs);
        const currentNodeIdForUi = currentNode?.id ?? undefined;

        // Prepare context (compaction check)
        // Phase 1（硬门禁）：review/interview 只发 attempt-scoped transcript，禁止默认携带学习聊天全量历史
        const attemptScopedMessages = isInterviewMode
          ? buildInterviewAttemptMessages(
              (interview?.questionLog as QuestionLogEntry[] | null) ?? [],
              job.data.userContent,
            )
          : isReviewMode
            ? buildReviewAttemptMessages(
                (reviewAttempt?.items ?? []).map((it) => ({
                  nodeId: it.nodeId,
                  title: it.title,
                  state: it.state,
                  correct: it.correct,
                })),
                job.data.userContent,
              )
            : null;
        const prepared = await contextManager.prepareForStream(
          sessionId,
          attemptScopedMessages ??
            messages.map((m) => ({ role: m.role, content: m.content })),
        );

        await publisher.publish(
          channel,
          createSSEEvent(SSEEventType.ContextInfo, {
            data: {
              estimatedHistoryTokens: prepared.tokenCount,
              compactionBudget: contextManager.compactionBudget,
              needsCompaction: prepared.needsCompaction,
            },
          }),
        );

        const modelName = llmJobConfig.sandboxModel ?? "deepseek-v4-flash";
        const model = providerFn(modelName);

        const loopResult = await runAgentLoop({
          model,
          system: finalSystemPrompt,
          messages: prepared.messages,
          tools,
          promptTools,
          currentNodeId: currentNodeIdForUi,
          publisher,
          channel,
          maxSteps: 7,
          timeoutMs: STREAM_TIMEOUT_MS,
          abortSignal: abortController.signal,
          obsCtx,
          toolCtx,
          provider: llmJobConfig.provider,
          modelId: llmJobConfig.modelId,
          fallbackProvider: llmJobConfig.fallbackProvider,
          fallbackModelId: llmJobConfig.fallbackModel ?? llmJobConfig.fallbackModelId,
          fallbackModel: llmJobConfig.fallbackModelId
            ? providerFn(llmJobConfig.fallbackModelId)
            : undefined,
          fallbackProviderModel: llmJobConfig.fallbackProviderFn
            ? {
                model: llmJobConfig.fallbackProviderFn(
                  llmJobConfig.fallbackModel ?? "deepseek-v4-flash",
                ),
              }
            : undefined,
        });

        if (
          !isReviewMode &&
          !isInterviewMode &&
          job.data.userContent.startsWith("[Continue]") &&
          currentNode &&
          !toolResultsHaveInteractiveBlock(loopResult.toolResults)
        ) {
          const fallbackBlock = createFallbackInteractiveBlock(currentNode);
          const fallbackResult = {
            success: true,
            fallback: true,
            reason: "missing_interactive_lesson",
            uiBlocks: [fallbackBlock],
          };

          loopResult.toolResults.push({
            toolName: "renderUI",
            result: fallbackResult,
          });

          await publisher.publish(
            channel,
            createSSEEvent(SSEEventType.ToolResult, {
              data: { toolName: "renderUI", result: fallbackResult },
            }),
          );
          await publisher.publish(
            channel,
            createSSEEvent(SSEEventType.UiBlocks, {
              data: { uiBlocks: [fallbackBlock] },
            }),
          );
        }

        // Phase 1：面试「结束并复盘」安全网——LLM 未调用 finalizeInterview 时兜底 finalize，
        // 保证 status 必定 completed（spec §7 Phase 1 验收：点击结束并复盘必定生成 completed 结果）
        if (isInterviewMode && isFinalizeSignal) {
          const latest = await InterviewService.getResult(sessionId);
          if (latest && latest.status === "in_progress") {
            const log = (latest.questionLog as QuestionLogEntry[] | null) ?? [];
            const weakPoints = deriveInterviewWeakPoints(log);
            const improvement =
              "建议针对上述薄弱点回归复习核心概念，巩固后再做一次面试检验。";
            const finalized = await InterviewService.finalize(sessionId, {
              improvement,
              weakPoints,
            });
            const hasScoreCard = loopResult.toolResults.some(
              (tr) =>
                tr.toolName === "renderUI" &&
                JSON.stringify(tr.result).includes("interviewScore"),
            );
            if (!hasScoreCard) {
              const scoreCard = {
                type: "interviewScore" as const,
                totalScore: finalized.totalScore,
                difficulty: latest.difficulty as "easy" | "medium" | "hard",
                weakPoints,
                improvement,
                questionCount: finalized.questionCount,
              };
              const fallbackResult = { success: true, uiBlocks: [scoreCard] };
              await publisher.publish(
                channel,
                createSSEEvent(SSEEventType.ToolResult, {
                  data: { toolName: "renderUI", result: fallbackResult },
                }),
              );
              await publisher.publish(
                channel,
                createSSEEvent(SSEEventType.UiBlocks, {
                  data: { uiBlocks: [scoreCard] },
                }),
              );
              loopResult.toolResults.push({
                toolName: "renderUI",
                result: fallbackResult,
              });
            }
          }
        }

        // Post-process: async compaction if needed
        if (prepared.needsCompaction) {
          const compactionObs = await createSessionTrace(sessionId, prisma);
          contextManager
            .compactAfterStream(sessionId, prepared.messages, compactionObs)
            .catch((err) => {
              console.error("[chat-turn] async compaction failed:", err);
            });
        }

        await MessageService.persistTurn(
          sessionId,
          loopResult.assistantText,
          loopResult.toolResults,
          {
            hidden:
              (job.data.hidden ?? false) &&
              loopResult.toolResults.some(
                (tr) => tr.toolName === "generateRoadmap",
              ),
          },
        );

        await prisma.message.update({
          where: { id: messageId },
          data: { status: "completed" },
        });

        await obsCtx.finish(
          loopResult.stopReason === "aborted" ? "aborted" : "success",
          { stepCount: loopResult.steps },
        );

        // 首条消息后异步生成标题：新会话首轮（isDiagnosisPhase && 无节点 && topic 仍为未命名）
        // 调一次轻量模型生成 ≤10 字标题 → 更新 session.topic → 推 title-updated 事件让前端左栏更新
        if (isDiagnosisPhase && !hasNodes && topic === "未命名对话") {
          try {
            const titleObs = await createSessionTrace(sessionId, prisma);
            const titleGen = titleObs
              ? await titleObs.startGeneration({
                  phase: "session-title",
                  provider: llmJobConfig.provider,
                  modelId: llmJobConfig.modelId,
                  mode: "generate",
                })
              : undefined;
            try {
              const { title, usage } = await generateSessionTitle(
                providerFn,
                llmJobConfig.modelId,
                job.data.userContent,
              );
              if (titleGen && titleObs) {
                await titleObs.finishGeneration(titleGen, { usage, status: "success" });
              }
              if (title) {
                await prisma.session.update({
                  where: { id: sessionId },
                  data: { topic: title },
                });
                await publisher.publish(
                  channel,
                  createSSEEvent(SSEEventType.TitleUpdated, { data: { title } }),
                );
              }
            } catch (titleErr) {
              if (titleGen && titleObs) {
                await titleObs.finishGeneration(titleGen, {
                  status: "error",
                  errorMessage: titleErr instanceof Error ? titleErr.message : String(titleErr),
                });
              }
              console.error("[chat-turn] title generation failed:", titleErr);
            }
          } catch (traceErr) {
            console.error("[chat-turn] title trace failed:", traceErr);
          }
        }

        if (loopResult.stopReason === "aborted") {
          await publisher.publish(
            channel,
            createSSEEvent(SSEEventType.Done, { reason: "aborted" }),
          );
        } else {
          await publisher.publish(channel, createSSEEvent(SSEEventType.Done));
        }

        console.log(
          `[chat-turn] completed job ${job.id} for session ${sessionId} (${loopResult.steps} steps, stop: ${loopResult.stopReason})`,
        );
      } catch (error) {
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
          createSSEEvent(SSEEventType.Error, { data: { message: userMessage } }),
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
