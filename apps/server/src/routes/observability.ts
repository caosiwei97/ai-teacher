// apps/server/src/routes/observability.ts
import { Hono } from "hono";
import { prisma } from "@ai-teacher/db";
import { USD_TO_CNY } from "@ai-teacher/shared/services/llm-pricing";

// ★ Decimal → number（Prisma Decimal 不能直接 JSON 序列化为 number）
const num = (d: { toNumber: () => number } | null | undefined): number =>
  d == null ? 0 : d.toNumber();
const iso = (d: Date | null | undefined): string | null =>
  d ? d.toISOString() : null;

// ★ costStatus 完整推导（应用层，按 pricingStatus 分布）
function deriveCostStatus(opts: {
  generationCount: number;
  pendingCount: number;
  unpricedCount: number;
  usageMissingCount: number;
}): "no-data" | "in-progress" | "complete" | "partial" | "unknown" {
  if (opts.generationCount === 0) return "no-data";
  if (opts.pendingCount > 0) return "in-progress";
  const bad = opts.unpricedCount + opts.usageMissingCount;
  if (bad === 0) return "complete";
  if (bad < opts.generationCount) return "partial";
  return "unknown";
}

export const observabilityRoute = new Hono()

  // 列表（大盘）—— 补 activeMode/turns/tools/failed
  .get("/sessions", async (c) => {
    const page = Number(c.req.query("page") ?? "1");
    const pageSize = 20;
    const sessions = await prisma.session.findMany({
      orderBy: { updatedAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true,
        topic: true,
        teachingMode: true,
        activeMode: true,
        updatedAt: true,
      },
    });
    const ids = sessions.map((s) => s.id);

    const [
      genAgg,
      statusAgg,
      turnAgg,
      toolAgg,
      failedGenAgg,
      failedToolAgg,
      failedTurnAgg,
    ] = await Promise.all([
      prisma.llmGeneration.groupBy({
        by: ["sessionId"],
        where: { sessionId: { in: ids } },
        _sum: {
          totalCostFen: true,
          inputTokens: true,
          outputTokens: true,
          cacheReadTokens: true,
        },
        _count: true,
      }),
      // 按 pricingStatus 分组（用于 costStatus）
      prisma.llmGeneration.groupBy({
        by: ["sessionId", "pricingStatus"],
        where: { sessionId: { in: ids } },
        _count: true,
      }),
      prisma.turnTrace.groupBy({
        by: ["sessionId"],
        where: { sessionId: { in: ids } },
        _count: true,
      }),
      prisma.toolSpan.groupBy({
        by: ["sessionId"],
        where: { sessionId: { in: ids } },
        _count: true,
      }),
      prisma.llmGeneration.groupBy({
        by: ["sessionId"],
        where: { sessionId: { in: ids }, status: "error" },
        _count: true,
      }),
      prisma.toolSpan.groupBy({
        by: ["sessionId"],
        where: { sessionId: { in: ids }, status: "error" },
        _count: true,
      }),
      prisma.turnTrace.groupBy({
        by: ["sessionId"],
        where: { sessionId: { in: ids }, status: "error" },
        _count: true,
      }),
    ]);

    const rows = sessions.map((s) => {
      const a = genAgg.find((x) => x.sessionId === s.id);
      const genCount = a?._count ?? 0;
      const pendingCount =
        statusAgg.find(
          (x) => x.sessionId === s.id && x.pricingStatus === "pending",
        )?._count ?? 0;
      const unpricedCount =
        statusAgg.find(
          (x) => x.sessionId === s.id && x.pricingStatus === "unpriced",
        )?._count ?? 0;
      const usageMissingCount =
        statusAgg.find(
          (x) =>
            x.sessionId === s.id && x.pricingStatus === "usage-unavailable",
        )?._count ?? 0;
      return {
        sessionId: s.id,
        topic: s.topic,
        teachingMode: s.teachingMode,
        activeMode: s.activeMode,
        updatedAt: s.updatedAt.toISOString(),
        knownCostFen: num(a?._sum.totalCostFen),
        totalInputTokens: a?._sum.inputTokens ?? 0,
        totalOutputTokens: a?._sum.outputTokens ?? 0,
        totalCacheReadTokens: a?._sum.cacheReadTokens ?? 0,
        generationCount: genCount,
        pendingCount,
        turnCount: turnAgg.find((x) => x.sessionId === s.id)?._count ?? 0,
        toolCount: toolAgg.find((x) => x.sessionId === s.id)?._count ?? 0,
        hasFailed:
          (failedGenAgg.find((x) => x.sessionId === s.id)?._count ?? 0) > 0 ||
          (failedToolAgg.find((x) => x.sessionId === s.id)?._count ?? 0) > 0 ||
          (failedTurnAgg.find((x) => x.sessionId === s.id)?._count ?? 0) > 0,
        costStatus: deriveCostStatus({
          generationCount: genCount,
          pendingCount,
          unpricedCount,
          usageMissingCount,
        }),
      };
    });
    return c.json({ sessions: rows, page, pageSize });
  })

  // 详情（全链路）—— 按 TurnTrace 倒序分组 + session-level 组
  .get("/sessions/:sessionId", async (c) => {
    const { sessionId } = c.req.param();
    const [turns, gens, tools] = await Promise.all([
      prisma.turnTrace.findMany({
        where: { sessionId },
        orderBy: { startedAt: "desc" },
      }),
      prisma.llmGeneration.findMany({
        where: { sessionId },
        orderBy: { startedAt: "asc" },
      }),
      prisma.toolSpan.findMany({
        where: { sessionId },
        orderBy: { startedAt: "asc" },
      }),
    ]);
    const serializeGeneration = (g: (typeof gens)[number]) => ({
      type: "generation" as const,
      id: g.id,
      startedAt: g.startedAt.toISOString(),
      finishedAt: iso(g.finishedAt),
      status: g.status,
      phase: g.phase,
      provider: g.provider,
      modelId: g.modelId,
      mode: g.mode,
      stepIndex: g.stepIndex,
      durationMs: g.durationMs,
      inputTokens: g.inputTokens,
      outputTokens: g.outputTokens,
      reasoningTokens: g.reasoningTokens,
      cacheReadTokens: g.cacheReadTokens,
      cacheWriteTokens: g.cacheWriteTokens,
      totalCostFen: num(g.totalCostFen as any),
      pricingStatus: g.pricingStatus,
      generationId: g.id,
      turnTraceId: g.turnTraceId,
      errorMessage: g.errorMessage,
    });
    const serializeTool = (tl: (typeof tools)[number]) => ({
      type: "tool" as const,
      id: tl.id,
      startedAt: tl.startedAt.toISOString(),
      finishedAt: iso(tl.finishedAt),
      status: tl.status,
      toolName: tl.toolName,
      generationId: tl.generationId,
      toolCallId: tl.toolCallId,
      stepIndex: tl.stepIndex,
      durationMs: tl.durationMs,
      turnTraceId: tl.turnTraceId,
      errorMessage: tl.errorMessage,
      resultSummary: tl.resultSummary,
    });

    // generation/tool 按 turnTraceId 分组；turnTraceId=null 的归入 "session-level" 组
    const turnGroups = turns.map((t) => {
      const items = [
        ...gens.filter((g) => g.turnTraceId === t.id).map(serializeGeneration),
        ...tools.filter((tl) => tl.turnTraceId === t.id).map(serializeTool),
      ].sort((a, b) => a.startedAt.localeCompare(b.startedAt));
      return {
        type: "turn" as const,
        turnTraceId: t.id,
        messageId: t.messageId,
        status: t.status,
        startedAt: t.startedAt.toISOString(),
        finishedAt: iso(t.finishedAt),
        durationMs: t.durationMs,
        knownCostFen: num(t.knownCostFen as any),
        stepCount: t.stepCount,
        items,
      };
    });
    const sessionLevelItems = [
      ...gens.filter((g) => g.turnTraceId === null).map(serializeGeneration),
      ...tools.filter((tl) => tl.turnTraceId === null).map(serializeTool),
    ].sort((a, b) => a.startedAt.localeCompare(b.startedAt));
    return c.json({
      turns: turnGroups,
      sessionLevel: { type: "session" as const, items: sessionLevelItems },
    });
  })

  // 汇总卡 —— 补 costStatus + 总耗时
  .get("/sessions/:sessionId/summary", async (c) => {
    const { sessionId } = c.req.param();
    const [gens, toolCount, turns, phaseCost] = await Promise.all([
      prisma.llmGeneration.findMany({
        where: { sessionId },
        select: {
          totalCostFen: true,
          inputTokens: true,
          outputTokens: true,
          cacheReadTokens: true,
          pricingStatus: true,
        },
      }),
      prisma.toolSpan.count({ where: { sessionId } }),
      prisma.turnTrace.findMany({
        where: { sessionId },
        select: { durationMs: true },
      }),
      prisma.llmGeneration.groupBy({
        by: ["phase"],
        where: { sessionId },
        _sum: { totalCostFen: true },
        _count: true,
      }),
    ]);
    const generationCount = gens.length;
    const pendingCount = gens.filter(
      (g) => g.pricingStatus === "pending",
    ).length;
    const unpricedCount = gens.filter(
      (g) => g.pricingStatus === "unpriced",
    ).length;
    const usageMissingCount = gens.filter(
      (g) => g.pricingStatus === "usage-unavailable",
    ).length;
    const knownCostFen = gens.reduce(
      (sum, generation) => sum + num(generation.totalCostFen as any),
      0,
    );
    return c.json({
      knownCostFen,
      approxUsd: knownCostFen / 100 / USD_TO_CNY,
      totalInputTokens: gens.reduce((s, g) => s + g.inputTokens, 0),
      totalOutputTokens: gens.reduce((s, g) => s + g.outputTokens, 0),
      totalCacheReadTokens: gens.reduce((s, g) => s + g.cacheReadTokens, 0),
      toolCount,
      totalDurationMs: turns.reduce((s, t) => s + (t.durationMs ?? 0), 0),
      costStatus: deriveCostStatus({
        generationCount,
        pendingCount,
        unpricedCount,
        usageMissingCount,
      }),
      phaseCost: phaseCost.map((p) => ({
        phase: p.phase,
        cost: num(p._sum.totalCostFen),
        count: p._count,
      })),
    });
  });
