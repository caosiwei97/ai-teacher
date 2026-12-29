// packages/shared/src/services/observability.test.ts
import { describe, it, expect } from "vitest";
import {
  createTurnTrace,
  noopTurnTrace,
  cleanupStaleRunning,
} from "./observability";

// ★ 完整 mock：支持 upsert/updateMany/findMany/$transaction，模拟 aggregatedAt 守卫
function makeFullMockPrisma() {
  const gens = new Map<string, any>();
  const tools = new Map<string, any>();
  const traces = new Map<string, any>();
  const txLog: string[] = [];

  function genTxClient() {
    return {
      llmGeneration: {
        upsert: async ({ where, create }: any) => {
          if (!gens.has(where.id)) gens.set(where.id, { ...create });
          return gens.get(where.id);
        },
        findUnique: async ({ where }: any) => gens.get(where.id) ?? null,
        findMany: async ({ where }: any) =>
          [...gens.values()].filter(
            (g) =>
              (!where.id || g.id === where.id) &&
              (!where.turnTraceId || g.turnTraceId === where.turnTraceId) &&
              (!where.status || g.status === where.status) &&
              (!where.aggregatedAt || g.aggregatedAt === where.aggregatedAt),
          ),
        updateMany: async ({ where, data }: any) => {
          const g = gens.get(where.id);
          if (!g || g.aggregatedAt !== null) return { count: 0 };
          Object.assign(g, data);
          return { count: 1 };
        },
      },
      toolSpan: {
        upsert: async ({ where, create }: any) => {
          if (!tools.has(where.id)) tools.set(where.id, { ...create });
          return tools.get(where.id);
        },
        findMany: async ({ where }: any) =>
          [...tools.values()].filter(
            (t) =>
              (!where.turnTraceId || t.turnTraceId === where.turnTraceId) &&
              (!where.status || t.status === where.status),
          ),
        updateMany: async ({ where, data }: any) => {
          const t = tools.get(where.id);
          if (!t || t.aggregatedAt !== null) return { count: 0 };
          Object.assign(t, data);
          return { count: 1 };
        },
      },
      turnTrace: {
        upsert: async ({ where, create }: any) => {
          const existing = [...traces.values()].find(
            (t) => t.messageId === where.messageId,
          );
          if (existing) return existing;
          const t = {
            id: create.id ?? "trace1",
            generationCount: 0,
            toolCount: 0,
            totalInputTokens: 0,
            totalOutputTokens: 0,
            totalCacheReadTokens: 0,
            knownCostFen: 0,
            unpricedGenerationCount: 0,
            usageMissingCount: 0,
            ...create,
          };
          traces.set(t.id, t);
          return t;
        },
        update: async ({ where, data }: any) => {
          if (turnUpdateFaults.length > 0) {
            throw turnUpdateFaults.shift()!;
          }
          const t = traces.get(where.id);
          if (t) {
            for (const [k, v] of Object.entries(data as any)) {
              if (v && typeof v === "object" && "increment" in v)
                t[k] = (t[k] ?? 0) + v.increment;
              else t[k] = v;
            }
          }
          return t;
        },
        updateMany: async ({ where, data }: any) => {
          for (const t of traces.values())
            if (!where.status || t.status === where.status)
              Object.assign(t, data);
          return { count: 1 };
        },
        findMany: async ({ where }: any) =>
          [...traces.values()].filter(
            (t) => !where.status || t.status === where.status,
          ),
      },
    };
  }

  // ★ 故障注入点位于 TurnTrace 聚合更新：此时 LlmGeneration.updateMany
  // 已把 aggregatedAt 写入事务工作区，随后抛错才能真正验证事务回滚。
  const turnUpdateFaults: Error[] = [];

  return {
    gens,
    tools,
    traces,
    txLog,
    turnUpdateFaults,
    prisma: {
      turnTrace: {
        upsert: async (args: any) => genTxClient().turnTrace.upsert(args),
        update: async (args: any) => genTxClient().turnTrace.update(args),
        updateMany: async (args: any) =>
          genTxClient().turnTrace.updateMany(args),
        findMany: async (args: any) => genTxClient().turnTrace.findMany(args),
      },
      llmGeneration: {
        upsert: async (args: any) => genTxClient().llmGeneration.upsert(args),
        updateMany: async (args: any) =>
          genTxClient().llmGeneration.updateMany(args),
        findMany: async (args: any) =>
          genTxClient().llmGeneration.findMany(args),
      },
      toolSpan: {
        upsert: async (args: any) => genTxClient().toolSpan.upsert(args),
        updateMany: async (args: any) =>
          genTxClient().toolSpan.updateMany(args),
        findMany: async (args: any) => genTxClient().toolSpan.findMany(args),
      },
      // ★ 快照回滚模拟真实 DB 事务；聚合阶段的故障由
      // turnUpdateFaults 在 tx.turnTrace.update 内触发。
      $transaction: async (fn: any) => {
        txLog.push("tx");
        const snapshot = {
          gens: new Map([...gens.entries()].map(([k, v]) => [k, { ...v }])),
          tools: new Map([...tools.entries()].map(([k, v]) => [k, { ...v }])),
          traces: new Map([...traces.entries()].map(([k, v]) => [k, { ...v }])),
        };
        const restore = () => {
          gens.clear();
          tools.clear();
          traces.clear();
          for (const [k, v] of snapshot.gens) gens.set(k, v);
          for (const [k, v] of snapshot.tools) tools.set(k, v);
          for (const [k, v] of snapshot.traces) traces.set(k, v);
        };
        try {
          return await fn(genTxClient());
        } catch (e) {
          restore(); // ★ 回滚到事务前
          throw e;
        }
      },
    } as any,
  };
}

describe("observability 固定 3 步算法", () => {
  it("startGeneration 预生成 id + upsert(pending)，handle 携带元数据", async () => {
    const m = makeFullMockPrisma();
    const ctx = await createTurnTrace({
      sessionId: "s1",
      messageId: "m1",
      prisma: m.prisma,
    });
    const h = await ctx.startGeneration({
      phase: "agent-loop",
      provider: "deepseek",
      modelId: "deepseek-v4-flash",
      mode: "stream",
    });
    expect(h.disabled).toBe(false);
    expect(h.provider).toBe("deepseek");
    const g = m.gens.get(h.generationId);
    expect(g.status).toBe("running");
    expect(g.pricingStatus).toBe("pending");
    expect(g.aggregatedAt).toBeNull();
  });

  it("finishGeneration 同事务写终态 + 聚合（count=1）", async () => {
    const m = makeFullMockPrisma();
    const ctx = await createTurnTrace({
      sessionId: "s1",
      messageId: "m1",
      prisma: m.prisma,
    });
    const h = await ctx.startGeneration({
      phase: "agent-loop",
      provider: "deepseek",
      modelId: "deepseek-v4-flash",
      mode: "stream",
    });
    await ctx.finishGeneration(h, {
      status: "success",
      usage: {
        inputTokens: 100,
        outputTokens: 50,
        inputTokenDetails: {},
        outputTokenDetails: {},
        totalTokens: 150,
      } as any,
    });
    expect(m.gens.get(h.generationId).status).toBe("success");
    expect(m.gens.get(h.generationId).pricingStatus).toBe("priced");
    expect(m.traces.get("trace1").generationCount).toBe(1);
    expect(m.traces.get("trace1").totalInputTokens).toBe(100);
  });

  it("多路径只首次聚合（count=0 不重复）", async () => {
    const m = makeFullMockPrisma();
    const ctx = await createTurnTrace({
      sessionId: "s1",
      messageId: "m1",
      prisma: m.prisma,
    });
    const h = await ctx.startGeneration({
      phase: "agent-loop",
      provider: "deepseek",
      modelId: "deepseek-v4-flash",
      mode: "stream",
    });
    await ctx.finishGeneration(h, {
      status: "success",
      usage: { inputTokens: 100 } as any,
    });
    await ctx.finishGeneration(h, { status: "error" });
    expect(m.traces.get("trace1").generationCount).toBe(1);
  });

  it("start 完全失败时 finish 补建行（用 handle 元数据，不丢归属）", async () => {
    const m = makeFullMockPrisma();
    const ctx = await createTurnTrace({
      sessionId: "s1",
      messageId: "m1",
      prisma: m.prisma,
    });
    const h = await ctx.startGeneration({
      phase: "delegate-task",
      provider: "anthropic",
      modelId: "claude-x",
      mode: "stream",
    });
    m.gens.delete(h.generationId); // 模拟 start 失败
    await ctx.finishGeneration(h, {
      status: "success",
      usage: { inputTokens: 100 } as any,
    });
    const g = m.gens.get(h.generationId);
    expect(g).toBeTruthy();
    expect(g.provider).toBe("anthropic"); // ★ 用 handle 元数据，非 unknown
    expect(g.modelId).toBe("claude-x");
    expect(g.status).toBe("success");
  });

  it("finishTool 同事务补建 + toolCount 首次", async () => {
    const m = makeFullMockPrisma();
    const ctx = await createTurnTrace({
      sessionId: "s1",
      messageId: "m1",
      prisma: m.prisma,
    });
    const th = await ctx.startTool({ toolName: "executeCode" });
    m.tools.delete(th.toolSpanId); // 模拟 startTool 失败
    await ctx.finishTool(th, { status: "success" });
    expect(m.tools.get(th.toolSpanId)).toBeTruthy(); // ★ 补建
    expect(m.traces.get("trace1").toolCount).toBe(1);
  });

  it("no-op context 所有方法空操作且 handle.disabled=true", async () => {
    const ctx = noopTurnTrace();
    const h = await ctx.startGeneration({
      phase: "agent-loop",
      provider: "deepseek",
      modelId: "m",
      mode: "stream",
    });
    expect(h.disabled).toBe(true);
    await expect(
      ctx.finishGeneration(h, { status: "success" }),
    ).resolves.toBeUndefined();
  });

  it("stale 清理复用终态聚合（计数不失真）", async () => {
    const m = makeFullMockPrisma();
    // 预置 stale generation（关联 trace）
    m.gens.set("g1", {
      id: "g1",
      status: "running",
      aggregatedAt: null,
      startedAt: new Date(0),
      turnTraceId: "trace1",
      provider: "deepseek",
      modelId: "m",
    });
    m.traces.set("trace1", {
      id: "trace1",
      generationCount: 0,
      usageMissingCount: 0,
    });
    await cleanupStaleRunning(m.prisma);
    expect(m.gens.get("g1").status).toBe("error");
    expect(m.gens.get("g1").durationMs).toBe(2147483647);
    expect(m.gens.get("g1").pricingStatus).toBe("usage-unavailable");
    expect(m.traces.get("trace1").generationCount).toBe(1); // ★ 复用聚合
    expect(m.traces.get("trace1").usageMissingCount).toBe(1);
  });

  // ★ Review P0#4：事务回滚可重试——核心不变量
  it("聚合抛错时 aggregatedAt 回滚，重试成功且只聚合一次", async () => {
    const m = makeFullMockPrisma();
    const ctx = await createTurnTrace({
      sessionId: "s1",
      messageId: "m1",
      prisma: m.prisma,
    });
    const h = await ctx.startGeneration({
      phase: "agent-loop",
      provider: "deepseek",
      modelId: "deepseek-v4-flash",
      mode: "stream",
    });
    // 第 1 次 finishGeneration：LlmGeneration 先写 aggregatedAt，
    // 随后的 TurnTrace 聚合抛错，整个事务必须回滚。
    m.turnUpdateFaults.push(new Error("simulated aggregation failure"));
    await ctx.finishGeneration(h, {
      status: "success",
      usage: { inputTokens: 100 } as any,
    });
    // ★ 第 1 次失败：generation 未被标终态（aggregatedAt 仍 null），TurnTrace 未聚合
    expect(m.gens.get(h.generationId).aggregatedAt).toBeNull();
    expect(m.traces.get("trace1").generationCount).toBe(0);

    // 第 2 次（重试，无故障）：成功聚合一次
    await ctx.finishGeneration(h, {
      status: "success",
      usage: { inputTokens: 100 } as any,
    });
    expect(m.gens.get(h.generationId).status).toBe("success");
    expect(m.gens.get(h.generationId).aggregatedAt).not.toBeNull();
    expect(m.traces.get("trace1").generationCount).toBe(1); // ★ 只聚合一次
  });

  it("stale 清理覆盖 tool（toolCount 失真）+ turn 自身", async () => {
    const m = makeFullMockPrisma();
    m.tools.set("t1", {
      id: "t1",
      status: "running",
      aggregatedAt: null,
      startedAt: new Date(0),
      turnTraceId: "trace1",
    });
    m.traces.set("trace1", {
      id: "trace1",
      status: "running",
      startedAt: new Date(0),
      toolCount: 0,
    });
    await cleanupStaleRunning(m.prisma);
    expect(m.tools.get("t1").status).toBe("error");
    expect(m.tools.get("t1").durationMs).toBe(2147483647);
    expect(m.traces.get("trace1").toolCount).toBe(1); // ★ 复用聚合
    expect(m.traces.get("trace1").status).toBe("error");
    expect(m.traces.get("trace1").durationMs).toBe(2147483647);
  });
});

it("耗时和计数限制在非负 INT4 范围", async () => {
  const { clampInt4, clampDurationMs } = await import("./observability");
  expect(clampDurationMs(26 * 86400000)).toBe(2147483647);
  expect(clampDurationMs(-2)).toBe(0);
  expect([NaN, Infinity, -1, 1.9].map(clampInt4)).toEqual([
    0, 2147483647, 0, 1,
  ]);
});

it("计数和 token 累计饱和，重复完成不会重复聚合", async () => {
  const m = makeFullMockPrisma();
  const trace = await createTurnTrace({
    sessionId: "s",
    messageId: "m",
    prisma: m.prisma,
  });
  const row = m.traces.get("trace1");
  row.generationCount = 2147483647;
  row.totalInputTokens = 100;
  const handle = await trace.startGeneration({
    phase: "agent-loop",
    provider: "mock",
    modelId: "m",
    mode: "stream",
  });
  handle.t0 = Date.now() + 100000;
  for (let i = 0; i < 2; i++)
    await trace.finishGeneration(handle, {
      status: "success",
      usage: { inputTokens: 3e9, outputTokens: 4 } as NonNullable<
        Parameters<typeof trace.finishGeneration>[1]["usage"]
      >,
    });
  expect(m.gens.get(handle.generationId)).toMatchObject({
    durationMs: 0,
    inputTokens: 2147483647,
  });
  expect(row).toMatchObject({
    generationCount: 2147483647,
    totalInputTokens: 2147483647,
    totalOutputTokens: 4,
  });
});
