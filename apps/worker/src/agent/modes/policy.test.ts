import { beforeEach, expect, it, vi } from "vitest";
import { resolveModePolicy } from "./index";
import type { TurnInput } from "./policy";
import type { AgentLoopResult } from "../run-agent-loop";
import { ContextManager } from "../context-manager";
import { generateRoadmapTool } from "../tools/generate-roadmap";

const db = vi.hoisted(() => ({
  message: { findFirst: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
  session: { findUnique: vi.fn(), update: vi.fn() },
  source: { count: vi.fn() },
  interviewResult: {
    findFirst: vi.fn(),
    findUniqueOrThrow: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  },
  reviewAttempt: { findFirst: vi.fn() },
}));
vi.mock("@ai-teacher/db", () => ({ prisma: db }));
beforeEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
});
function request(userContent: string): TurnInput {
  const identity = {
    model: "test",
    provider: "mock" as const,
    modelId: "test",
  };
  return {
    identity,
    topic: "主题",
    teachingMode: "warm",
    sessionId: "s",
    learnerProfile: "",
    roadmapNodes: [],
    send: vi.fn(),
    channel: "c",
    publisher: { publish: vi.fn() },
    toolCtx: {
      prisma: db,
      userId: "u",
      sessionId: "s",
      modelId: "test",
      provider: "mock",
      modelIdentity: identity,
    },
    job: {
      userContent,
      sessionId: "s",
      messageId: "m",
      messages: [{ role: "user", content: "学习历史" }],
    },
  };
}
function result(): AgentLoopResult {
  return {
    assistantText: "正文",
    steps: 1,
    stopReason: "no-tool-call",
    toolResults: [],
  };
}
it.each(["review", "interview"] as const)(
  "%s 超过预算也不加载学习历史、诊断或摘要",
  async (mode) => {
    const input = request("[Quiz Response] " + "问".repeat(5000));
    db.interviewResult.findFirst.mockResolvedValue({
      id: "i",
      questionLog: [],
    });
    const policy = resolveModePolicy(mode, input);
    await policy.loadState();
    expect(await policy.tryShortCircuit()).toBeUndefined();
    const context = await policy.buildContextMessages();
    expect(context.tokenCount).toBeGreaterThan(4800);
    expect(context.messages).toEqual([
      { role: "user", content: input.job.userContent },
    ]);
    expect(context.needsCompaction).toBe(false);
    await policy.postProcessTurn(result());
    expect(db.message.findFirst).not.toHaveBeenCalled();
    expect(db.session.findUnique).not.toHaveBeenCalled();
    expect(db.session.update).not.toHaveBeenCalled();
  },
);
it("重复结束沿用完成记录，独立补真实评分卡", async () => {
  const row = {
    id: "i",
    status: "completed",
    totalScore: 83,
    questionLog: [{ question: "问题", answer: "回答" }],
    difficulty: "hard",
    weakPoints: ["边界"],
    improvement: "复盘",
  };
  db.interviewResult.findFirst
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(row);
  db.interviewResult.findUniqueOrThrow.mockResolvedValue(row);
  const input = request("[Continue] [finalize-interview]");
  const policy = resolveModePolicy("interview", input);
  await policy.loadState();
  const defs = policy.selectTools();
  expect(defs.map((t) => t.name)).toEqual(["renderUI", "finalizeInterview"]);
  const turn = result();
  await policy.postProcessTurn(turn);
  expect(turn.toolResults[0].result).toMatchObject({
    uiBlocks: [{ type: "interviewScore", totalScore: 83, questionCount: 1 }],
  });
  expect(db.interviewResult.create).not.toHaveBeenCalled();
  expect(db.interviewResult.update).not.toHaveBeenCalled();
});
it("诊断保留原有 metadata，续课读取偏好并压缩原始历史", async () => {
  const input = request(
    "[Quiz Response] audience: a (前端) | lang: b (TypeScript) | d1: c | d2: c",
  );
  db.message.findUnique.mockResolvedValue({ metadata: { keep: true } });
  vi.spyOn(generateRoadmapTool, "execute").mockResolvedValue({ success: true });
  const policy = resolveModePolicy("learning", input);
  await policy.loadState();
  expect(await policy.tryShortCircuit()).toMatchObject({
    stopReason: "stop-tool",
  });
  const { data } = db.message.update.mock.calls[0][0];
  expect(data).toEqual({
    hidden: true,
    metadata: {
      keep: true,
      diagnosticCalibration: { audience: "frontend", lang: "TypeScript" },
    },
  });
  db.message.findFirst.mockResolvedValue(data);
  const resumed = request("[Continue]");
  resumed.job.messages = Array.from({ length: 25 }, () => ({
    role: "user",
    content: "学".repeat(500),
  }));
  const compact = vi
    .spyOn(ContextManager.prototype, "compactAfterStream")
    .mockResolvedValue();
  const next = resolveModePolicy("learning", resumed);
  await next.loadState();
  expect(next.buildPrompt()).toContain("TypeScript");
  expect((await next.buildContextMessages()).messages).toHaveLength(20);
  await next.postProcessTurn(result());
  expect(compact.mock.calls[0][1]).toBe(resumed.job.messages);
});
it("每个任务独立创建委派工具，续课不暴露委派", () => {
  const get = (content: string) =>
    resolveModePolicy("learning", request(content))
      .selectTools()
      .find((t) => t.name === "delegateTask");
  expect(get("提问")).not.toBe(get("另一个问题"));
  expect(get("[Continue]")).toBeUndefined();
});

it("自动续课只在正常缺卡时补卡，失败的卡片不替换为兜底练习", async () => {
  const input = request("[Continue]");
  input.currentNode = {
    id: "n", title: "主题", description: "说明", index: 0, status: "in_progress",
    masteryScore: 0, memoryStrength: 0, lastReviewedAt: null, nextReviewAt: null, reviewInterval: 0,
  };
  const policy = resolveModePolicy("learning", input);
  const failed = { ...result(), incompleteUi: true };
  await policy.postProcessTurn(failed);
  expect(failed.toolResults).toHaveLength(0);
  expect(input.send).not.toHaveBeenCalled();
  const normal = result();
  await policy.postProcessTurn(normal);
  expect(normal.toolResults).toMatchObject([{ toolName: "renderUI", result: { fallback: true } }]);
});
