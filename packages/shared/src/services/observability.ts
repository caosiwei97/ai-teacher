// packages/shared/src/services/observability.ts
import { randomUUID } from "node:crypto";
import type { PrismaClient, Prisma } from "@prisma/client";
import type { LanguageModelUsage } from "ai";
import type { PromptContextBreakdown } from "../index"; // 确认路径（Task B2 Step 2）
import {
  calculateCost,
  type CostBreakdown,
  type PricingStatus,
} from "./llm-pricing";

export function clampInt4(value: number) {
  return Number.isNaN(value)
    ? 0
    : Math.min(2_147_483_647, Math.max(0, Math.trunc(value)));
}
export function clampDurationMs(elapsed: number) {
  return clampInt4(elapsed);
}

export type LlmPhase =
  | "agent-loop"
  | "agent-loop-fallback"
  | "delegate-task"
  | "roadmap"
  | "compaction-async"
  | "session-title"
  | "diagnostic-question"
  | "diagnostic-evaluate"
  | "quick-question"
  | "suggest-reply";
export type LlmMode = "stream" | "generate" | "object";
export type LlmCallStatus = "success" | "error" | "aborted";
export type ToolCallStatus = "success" | "error";
export type TurnStatus = "success" | "error" | "aborted";

// ★ handle 携带不可变元数据（解决 start 失败补建丢归属）
export interface GenerationHandle {
  generationId: string;
  t0: number;
  disabled: boolean;
  // 不可变元数据，补建时复用
  sessionId: string;
  messageId?: string;
  turnTraceId?: string;
  phase: LlmPhase;
  provider: string;
  modelId: string;
  mode: LlmMode;
  stepIndex?: number;
}
export interface ToolHandle {
  toolSpanId: string;
  t0: number;
  disabled: boolean;
  sessionId: string;
  messageId?: string;
  turnTraceId?: string;
  generationId?: string;
  toolCallId?: string;
  toolName: string;
  stepIndex?: number;
}

export interface TurnTraceContext {
  traceId: string;
  startGeneration(input: {
    phase: LlmPhase;
    provider: string;
    modelId: string;
    mode: LlmMode;
    stepIndex?: number;
  }): Promise<GenerationHandle>;
  finishGeneration(
    handle: GenerationHandle,
    patch: {
      usage?: LanguageModelUsage;
      estimatedBreakdown?: PromptContextBreakdown;
      status: LlmCallStatus;
      errorMessage?: string;
    },
  ): Promise<void>;
  startTool(input: {
    toolName: string;
    generationId?: string;
    toolCallId?: string;
    stepIndex?: number;
  }): Promise<ToolHandle>;
  finishTool(
    handle: ToolHandle,
    patch: {
      status: ToolCallStatus;
      paramsJson?: unknown;
      resultSummary?: string;
      errorMessage?: string;
    },
  ): Promise<void>;
  finish(
    status: TurnStatus,
    patch?: { errorMessage?: string; stepCount?: number },
  ): Promise<void>;
}

export interface SessionTraceContext {
  startGeneration(input: {
    phase: LlmPhase;
    provider: string;
    modelId: string;
    mode: LlmMode;
  }): Promise<GenerationHandle>;
  finishGeneration(
    handle: GenerationHandle,
    patch: {
      usage?: LanguageModelUsage;
      status: LlmCallStatus;
      errorMessage?: string;
    },
  ): Promise<void>;
}

// ── 熔断 ──
let consecutiveFailures = 0;
let circuitOpenUntil = 0;
const CIRCUIT_THRESHOLD = 5;
const CIRCUIT_COOLDOWN_MS = 30_000;
function isCircuitOpen(): boolean {
  return (
    consecutiveFailures >= CIRCUIT_THRESHOLD && Date.now() < circuitOpenUntil
  );
}
function recordFailure(): void {
  consecutiveFailures++;
  if (consecutiveFailures >= CIRCUIT_THRESHOLD)
    circuitOpenUntil = Date.now() + CIRCUIT_COOLDOWN_MS;
}
function recordSuccess(): void {
  consecutiveFailures = 0;
}

// ── 2s 等待上限（不取消 Prisma 请求，靠 upsert/幂等兜底）──
function withTimeout<T>(p: Promise<T>, ms = 2000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("obs-timeout")), ms);
  });
  return Promise.race([
    p.finally(() => {
      if (timer) clearTimeout(timer);
    }),
    timeout,
  ]);
}

// ── no-op（降级，类型成立）──
export function noopTurnTrace(traceId = "noop"): TurnTraceContext {
  return {
    traceId,
    startGeneration: async (input) => disabledGen(input, ""),
    finishGeneration: async () => {},
    startTool: async (input) => disabledTool(input),
    finishTool: async () => {},
    finish: async () => {},
  };
}
export function noopSessionTrace(): SessionTraceContext {
  return {
    startGeneration: async (input) => disabledGen(input, ""),
    finishGeneration: async () => {},
  };
}
function disabledGen(
  input: {
    phase: LlmPhase;
    provider: string;
    modelId: string;
    mode: LlmMode;
    stepIndex?: number;
  },
  turnTraceId: string,
): GenerationHandle {
  return {
    generationId: randomUUID(),
    t0: Date.now(),
    disabled: true,
    sessionId: "",
    turnTraceId: turnTraceId || undefined,
    phase: input.phase,
    provider: input.provider,
    modelId: input.modelId,
    mode: input.mode,
    stepIndex: input.stepIndex == null ? undefined : clampInt4(input.stepIndex),
  };
}
function disabledTool(input: {
  toolName: string;
  generationId?: string;
  toolCallId?: string;
  stepIndex?: number;
}): ToolHandle {
  return {
    toolSpanId: randomUUID(),
    t0: Date.now(),
    disabled: true,
    sessionId: "",
    generationId: input.generationId,
    toolCallId: input.toolCallId,
    toolName: input.toolName,
    stepIndex: input.stepIndex == null ? undefined : clampInt4(input.stepIndex),
  };
}

// ── 工厂 ──
export async function createTurnTrace(input: {
  sessionId: string;
  messageId: string;
  jobId?: string;
  prisma: PrismaClient;
}): Promise<TurnTraceContext> {
  if (isCircuitOpen()) return noopTurnTrace();
  const traceT0 = Date.now();
  try {
    const created = await withTimeout(
      input.prisma.turnTrace.upsert({
        where: { messageId: input.messageId },
        update: {}, // ★ messageId 唯一：BullMQ 重试/重复处理时复用既有 trace，不覆盖终态
        create: {
          sessionId: input.sessionId,
          messageId: input.messageId,
          jobId: input.jobId,
          status: "running",
        },
      }),
    );
    recordSuccess();
    return makeTurnContext(
      input.prisma,
      input.sessionId,
      input.messageId,
      created.id,
      traceT0,
    );
  } catch (e) {
    recordFailure(); // ★ 失败计入熔断
    console.error("[observability] createTurnTrace failed:", e);
    return noopTurnTrace();
  }
}

export async function createSessionTrace(
  sessionId: string,
  prisma: PrismaClient,
  messageId?: string,
): Promise<SessionTraceContext> {
  if (isCircuitOpen()) return noopSessionTrace();
  return makeSessionContext(prisma, sessionId, messageId);
}
export const createServerSessionTrace = createSessionTrace;

// ── context 实现 ──
function makeTurnContext(
  prisma: PrismaClient,
  sessionId: string,
  messageId: string,
  traceId: string,
  traceT0: number,
): TurnTraceContext {
  return {
    traceId,
    startGeneration: async (input) => {
      if (isCircuitOpen()) return disabledGen(input, traceId);
      const handle: GenerationHandle = {
        generationId: randomUUID(),
        t0: Date.now(),
        disabled: false,
        sessionId,
        messageId,
        turnTraceId: traceId,
        phase: input.phase,
        provider: input.provider,
        modelId: input.modelId,
        mode: input.mode,
        stepIndex:
          input.stepIndex == null ? undefined : clampInt4(input.stepIndex),
      };
      try {
        await withTimeout(
          prisma.llmGeneration.upsert({
            where: { id: handle.generationId },
            create: {
              id: handle.generationId,
              sessionId,
              messageId,
              turnTraceId: traceId,
              jobId: undefined,
              stepIndex:
                input.stepIndex == null
                  ? undefined
                  : clampInt4(input.stepIndex),
              phase: input.phase,
              provider: input.provider,
              modelId: input.modelId,
              mode: input.mode,
              status: "running",
              pricingStatus: "pending",
              aggregatedAt: null,
              startedAt: new Date(handle.t0),
            },
            update: {},
          }),
        );
        recordSuccess();
      } catch (e) {
        recordFailure(); // ★
        console.error("[observability] startGeneration failed:", e);
      }
      return handle;
    },
    finishGeneration: async (handle, patch) => {
      if (handle.disabled) return;
      try {
        await withTimeout(finishGenerationTx(prisma, handle, patch, traceId));
        recordSuccess();
      } catch (e) {
        recordFailure(); // ★ finish 失败也计入熔断
        console.error("[observability] finishGeneration failed:", e);
      }
    },
    startTool: async (input) => {
      if (isCircuitOpen()) return disabledTool(input);
      const handle: ToolHandle = {
        toolSpanId: randomUUID(),
        t0: Date.now(),
        disabled: false,
        sessionId,
        messageId,
        turnTraceId: traceId,
        generationId: input.generationId,
        toolCallId: input.toolCallId,
        toolName: input.toolName,
        stepIndex:
          input.stepIndex == null ? undefined : clampInt4(input.stepIndex),
      };
      try {
        await withTimeout(
          prisma.toolSpan.upsert({
            where: { id: handle.toolSpanId },
            create: {
              id: handle.toolSpanId,
              sessionId,
              messageId,
              turnTraceId: traceId,
              generationId: input.generationId,
              toolCallId: input.toolCallId,
              toolName: input.toolName,
              stepIndex:
                input.stepIndex == null
                  ? undefined
                  : clampInt4(input.stepIndex),
              status: "running",
              aggregatedAt: null,
              startedAt: new Date(handle.t0),
            },
            update: {},
          }),
        );
        recordSuccess();
      } catch (e) {
        recordFailure();
        console.error("[observability] startTool failed:", e);
      }
      return handle;
    },
    finishTool: async (handle, patch) => {
      if (handle.disabled) return;
      try {
        await withTimeout(finishToolTx(prisma, handle, patch, traceId));
        recordSuccess();
      } catch (e) {
        recordFailure();
        console.error("[observability] finishTool failed:", e);
      }
    },
    finish: async (status, patch) => {
      try {
        await withTimeout(
          (async () => {
            await prisma.turnTrace.update({
              where: { id: traceId },
              data: {
                status,
                finishedAt: new Date(),
                durationMs: clampDurationMs(Date.now() - traceT0),
                errorMessage: patch?.errorMessage,
                ...(patch?.stepCount != null
                  ? { stepCount: clampInt4(patch.stepCount) }
                  : {}),
              },
            });
            // turn 结束：连带标 stale running（复用同事务聚合）
            await finalizeStaleForTurn(prisma, traceId);
          })(),
        );
        recordSuccess();
      } catch (e) {
        recordFailure();
        console.error("[observability] turn finish failed:", e);
      }
    },
  };
}

function makeSessionContext(
  prisma: PrismaClient,
  sessionId: string,
  messageId?: string,
): SessionTraceContext {
  return {
    startGeneration: async (input) => {
      if (isCircuitOpen()) return disabledGen(input, "");
      const handle: GenerationHandle = {
        generationId: randomUUID(),
        t0: Date.now(),
        disabled: false,
        sessionId,
        messageId,
        turnTraceId: undefined,
        phase: input.phase,
        provider: input.provider,
        modelId: input.modelId,
        mode: input.mode,
      };
      try {
        await withTimeout(
          prisma.llmGeneration.upsert({
            where: { id: handle.generationId },
            create: {
              id: handle.generationId,
              sessionId,
              messageId,
              turnTraceId: null,
              phase: input.phase,
              provider: input.provider,
              modelId: input.modelId,
              mode: input.mode,
              status: "running",
              pricingStatus: "pending",
              aggregatedAt: null,
              startedAt: new Date(handle.t0),
            },
            update: {},
          }),
        );
        recordSuccess();
      } catch (e) {
        recordFailure();
        console.error("[observability] session startGeneration failed:", e);
      }
      return handle;
    },
    finishGeneration: async (handle, patch) => {
      if (handle.disabled) return;
      try {
        // session 级无 turnTraceId，不聚合 TurnTrace，但仍同事务写终态
        await withTimeout(finishGenerationTx(prisma, handle, patch, undefined));
        recordSuccess();
      } catch (e) {
        recordFailure();
        console.error("[observability] session finishGeneration failed:", e);
      }
    },
  };
}

// ── ★ 固定 3 步核心：步骤 1 upsert（update 空）+ 步骤 2/3 同事务 ──
async function finishGenerationTx(
  prisma: PrismaClient,
  handle: GenerationHandle,
  patch: {
    usage?: LanguageModelUsage;
    status: LlmCallStatus;
    errorMessage?: string;
    estimatedBreakdown?: PromptContextBreakdown;
  },
  turnTraceId: string | undefined,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    // 步骤 1：补建缺失行（start 完全失败时），用 handle 上的真实元数据
    await tx.llmGeneration.upsert({
      where: { id: handle.generationId },
      create: {
        id: handle.generationId,
        sessionId: handle.sessionId,
        messageId: handle.messageId,
        turnTraceId: turnTraceId ?? null,
        phase: handle.phase,
        provider: handle.provider,
        modelId: handle.modelId,
        mode: handle.mode,
        stepIndex:
          handle.stepIndex == null ? undefined : clampInt4(handle.stepIndex),
        status: "running",
        pricingStatus: "pending",
        aggregatedAt: null,
        startedAt: new Date(handle.t0),
      },
      update: {},
    });
    // 算价（用 handle 真实 provider/modelId）
    const { status: pricingStatus, cost } = patch.usage
      ? calculateCost(handle.provider, handle.modelId, patch.usage)
      : { status: "usage-unavailable" as PricingStatus, cost: null };
    // 步骤 2：幂等写终态
    const updated = await tx.llmGeneration.updateMany({
      where: { id: handle.generationId, aggregatedAt: null },
      data: {
        status: patch.status,
        pricingStatus,
        ...(patch.usage
          ? {
              inputTokens: clampInt4(patch.usage.inputTokens ?? 0),
              outputTokens: clampInt4(patch.usage.outputTokens ?? 0),
              // ★ outputTokens 已含 reasoning（不重复计费），单独存 reasoning 只为展示
              reasoningTokens: clampInt4(
                patch.usage.outputTokenDetails?.reasoningTokens ?? 0,
              ),
              cacheReadTokens: clampInt4(
                patch.usage.inputTokenDetails?.cacheReadTokens ?? 0,
              ),
              cacheWriteTokens: clampInt4(
                patch.usage.inputTokenDetails?.cacheWriteTokens ?? 0,
              ),
            }
          : {}),
        ...(cost
          ? {
              inputCostFen: cost.inputCostFen,
              cacheReadCostFen: cost.cacheReadCostFen,
              cacheWriteCostFen: cost.cacheWriteCostFen,
              outputCostFen: cost.outputCostFen,
              totalCostFen: cost.totalCostFen,
            }
          : {}),
        finishedAt: new Date(),
        durationMs: clampDurationMs(Date.now() - handle.t0),
        aggregatedAt: new Date(),
        errorMessage: patch.errorMessage,
      },
    });
    // 步骤 3：仅 count=1 时聚合 TurnTrace
    if (updated.count === 1 && turnTraceId) {
      await incrementTrace(
        tx,
        turnTraceId,
        aggregateTurnTraceData(patch.usage, pricingStatus, cost),
      );
    }
  });
}

async function finishToolTx(
  prisma: PrismaClient,
  handle: ToolHandle,
  patch: {
    status: ToolCallStatus;
    paramsJson?: unknown;
    resultSummary?: string;
    errorMessage?: string;
  },
  turnTraceId: string | undefined,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    // ★ 步骤 1：补建（startTool 失败时），用 handle 真实元数据
    await tx.toolSpan.upsert({
      where: { id: handle.toolSpanId },
      create: {
        id: handle.toolSpanId,
        sessionId: handle.sessionId,
        messageId: handle.messageId,
        turnTraceId: turnTraceId ?? null,
        generationId: handle.generationId,
        toolCallId: handle.toolCallId,
        toolName: handle.toolName,
        stepIndex:
          handle.stepIndex == null ? undefined : clampInt4(handle.stepIndex),
        status: "running",
        aggregatedAt: null,
        startedAt: new Date(handle.t0),
      },
      update: {},
    });
    const updated = await tx.toolSpan.updateMany({
      where: { id: handle.toolSpanId, aggregatedAt: null },
      data: {
        status: patch.status,
        finishedAt: new Date(),
        durationMs: clampDurationMs(Date.now() - handle.t0),
        aggregatedAt: new Date(),
        errorMessage: patch.errorMessage,
        paramsJson: redactParams(patch.paramsJson) as any,
        resultSummary: patch.resultSummary,
      },
    });
    if (updated.count === 1 && turnTraceId) {
      await incrementTrace(tx, turnTraceId, { toolCount: { increment: 1 } });
    }
  });
}

// 先锁住本轮记录，再按剩余容量累加，避免多个工具并发完成时总数溢出。
async function incrementTrace(
  tx: Prisma.TransactionClient,
  id: string,
  changes: Record<string, { increment: number }>,
) {
  const row = await tx.turnTrace.update({
    where: { id },
    data: { generationCount: { increment: 0 } },
  });
  const data: Record<string, { increment: number }> = {};
  for (const [key, change] of Object.entries(changes)) {
    const current = Number(row[key as keyof typeof row] ?? 0);
    data[key] =
      key === "knownCostFen"
        ? change
        : {
            increment: Math.min(
              clampInt4(change.increment),
              2147483647 - current,
            ),
          };
  }
  await tx.turnTrace.update({ where: { id }, data });
}

function aggregateTurnTraceData(
  usage: LanguageModelUsage | undefined,
  pricingStatus: PricingStatus,
  cost: CostBreakdown | null,
) {
  return {
    generationCount: { increment: 1 },
    ...(usage
      ? {
          totalInputTokens: { increment: usage.inputTokens ?? 0 },
          totalOutputTokens: { increment: usage.outputTokens ?? 0 },
          totalCacheReadTokens: {
            increment: usage.inputTokenDetails?.cacheReadTokens ?? 0,
          },
        }
      : {}),
    ...(pricingStatus === "priced" && cost
      ? { knownCostFen: { increment: cost.totalCostFen } }
      : pricingStatus === "unpriced"
        ? { unpricedGenerationCount: { increment: 1 } }
        : { usageMissingCount: { increment: 1 } }),
  };
}

// ── 工具入参脱敏（spec §3.6，修正 JSON.parse 截断 bug）──
function redactParams(params: unknown): unknown {
  if (params == null || typeof params !== "object") return params;
  const SENSITIVE = ["content", "code", "prompt", "messages"];
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(params as Record<string, unknown>)) {
    if (
      SENSITIVE.some((s) => k.toLowerCase().includes(s)) &&
      typeof v === "string"
    ) {
      out[k] = `[redacted, ${v.length} chars]`;
    } else if (typeof v === "string" && v.length > 200) {
      out[k] = v.slice(0, 200) + "…"; // ★ 逐字段限长，不截断 JSON
    } else {
      out[k] = v;
    }
  }
  return out; // 不再 JSON.stringify 截断（避免非法 JSON）
}

// ── turn 结束 stale 修复（复用同事务聚合，不裸 updateMany）──
async function finalizeStaleForTurn(
  prisma: PrismaClient,
  turnTraceId: string,
): Promise<void> {
  const stale = await prisma.llmGeneration.findMany({
    where: { turnTraceId, status: "running", aggregatedAt: null },
    select: {
      id: true,
      provider: true,
      modelId: true,
      phase: true,
      mode: true,
      stepIndex: true,
      startedAt: true,
      sessionId: true,
      messageId: true,
    },
  });
  for (const g of stale) {
    // 复用同事务终态写入（status=error, usage 缺失 → usage-unavailable）
    await prisma.$transaction(async (tx) => {
      const updated = await tx.llmGeneration.updateMany({
        where: { id: g.id, aggregatedAt: null },
        data: {
          status: "error",
          pricingStatus: "usage-unavailable",
          finishedAt: new Date(),
          durationMs: clampDurationMs(Date.now() - g.startedAt.getTime()), // ★ 双时间戳补 durationMs
          errorMessage: "turn finished while generation still running",
          aggregatedAt: new Date(),
        },
      });
      if (updated.count === 1) {
        await incrementTrace(tx, turnTraceId, {
          generationCount: { increment: 1 },
          usageMissingCount: { increment: 1 },
        });
      }
    });
  }
  // tool stale：同事务标 error + toolCount
  const staleTools = await prisma.toolSpan.findMany({
    where: { turnTraceId, status: "running", aggregatedAt: null },
    select: { id: true, startedAt: true },
  });
  for (const t of staleTools) {
    await prisma.$transaction(async (tx) => {
      const updated = await tx.toolSpan.updateMany({
        where: { id: t.id, aggregatedAt: null },
        data: {
          status: "error",
          finishedAt: new Date(),
          durationMs: clampDurationMs(Date.now() - t.startedAt.getTime()),
          errorMessage: "turn finished while tool still running",
          aggregatedAt: new Date(),
        },
      });
      if (updated.count === 1) {
        await incrementTrace(tx, turnTraceId, { toolCount: { increment: 1 } });
      }
    });
  }
}

// ── 启动清理（Task B5 用）── Review P1#5：包 withTimeout/recordFailure + 写 finishedAt/durationMs/errorMessage
export async function cleanupStaleRunning(
  prisma: PrismaClient,
  maxAgeMs = 10 * 60_000,
): Promise<void> {
  const cutoff = new Date(Date.now() - maxAgeMs);
  try {
    const staleGens = await withTimeout(
      prisma.llmGeneration.findMany({
        where: { status: "running", startedAt: { lt: cutoff } },
        select: { id: true, turnTraceId: true, startedAt: true },
      }),
    );
    for (const g of staleGens) {
      await withTimeout(
        prisma.$transaction(async (tx) => {
          const updated = await tx.llmGeneration.updateMany({
            where: { id: g.id, aggregatedAt: null },
            data: {
              status: "error",
              pricingStatus: "usage-unavailable",
              finishedAt: new Date(),
              durationMs: clampDurationMs(Date.now() - g.startedAt.getTime()),
              errorMessage: "stale running (worker restart cleanup)",
              aggregatedAt: new Date(),
            },
          });
          if (updated.count === 1 && g.turnTraceId) {
            await incrementTrace(tx, g.turnTraceId, {
              generationCount: { increment: 1 },
              usageMissingCount: { increment: 1 },
            });
          }
        }),
      );
    }

    const staleTools = await withTimeout(
      prisma.toolSpan.findMany({
        where: { status: "running", startedAt: { lt: cutoff } },
        select: { id: true, turnTraceId: true, startedAt: true },
      }),
    );
    for (const t of staleTools) {
      await withTimeout(
        prisma.$transaction(async (tx) => {
          const updated = await tx.toolSpan.updateMany({
            where: { id: t.id, aggregatedAt: null },
            data: {
              status: "error",
              finishedAt: new Date(),
              durationMs: clampDurationMs(Date.now() - t.startedAt.getTime()),
              errorMessage: "stale running (worker restart cleanup)",
              aggregatedAt: new Date(),
            },
          });
          if (updated.count === 1 && t.turnTraceId) {
            await incrementTrace(tx, t.turnTraceId, {
              toolCount: { increment: 1 },
            });
          }
        }),
      );
    }

    const staleTurns = await withTimeout(
      prisma.turnTrace.findMany({
        where: { status: "running", startedAt: { lt: cutoff } },
        select: { id: true, startedAt: true },
      }),
    );
    for (const turn of staleTurns) {
      await withTimeout(
        prisma.turnTrace.updateMany({
          where: { id: turn.id, status: "running" },
          data: {
            status: "error",
            finishedAt: new Date(),
            durationMs: clampDurationMs(Date.now() - turn.startedAt.getTime()),
            errorMessage: "stale running (worker restart cleanup)",
          },
        }),
      );
    }
    recordSuccess();
  } catch (error) {
    recordFailure();
    console.error("[observability] cleanupStaleRunning failed:", error);
  }
}
