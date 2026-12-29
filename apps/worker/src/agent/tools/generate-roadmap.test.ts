import { expect, it, vi } from "vitest";
import { generateRoadmapTool } from "./generate-roadmap";
import { noopTurnTrace } from "@ai-teacher/shared/services/observability";
const generateObject = vi.hoisted(() => vi.fn());
vi.mock("ai", () => ({ generateObject }));
it("路线调用和埋点采用同一会话模型，节点按输出顺序从零编号", async () => {
  vi.stubEnv("MOCK_LLM", "false");
  try {
    const identity = {
      provider: "custom" as const,
      modelId: "session",
      model: "session",
    };
    const obsCtx = noopTurnTrace();
    const start = vi.spyOn(obsCtx, "startGeneration");
    const nodes = [4, 2, 2, 8, 1].map((index) => ({
      index,
      title: "标题",
      description: "说明",
    }));
    generateObject.mockResolvedValue({ object: { title: "路线", nodes } });
    const createMany = vi.fn();
    const prisma = {
      session: {
        findUnique: async () => ({ roadmap: { id: "r", nodes: [] } }),
      },
      node: { createMany, findMany: async () => [] },
    };
    await generateRoadmapTool.execute(
      { topic: "主题", learnerLevel: "advanced", diagnosticSummary: "摘要" },
      {
        prisma,
        sessionId: "s",
        userId: "u",
        ...identity,
        modelIdentity: identity,
        obsCtx,
      },
    );
    expect(start.mock.calls[0][0]).toMatchObject({
      phase: "roadmap",
      provider: "custom",
      modelId: "session",
    });
    expect(generateObject.mock.calls[0][0]).toMatchObject({
      model: "session",
      prompt: expect.stringContaining("设计学习路线"),
    });
    expect(
      createMany.mock.calls[0][0].data.map((n: { index: number }) => n.index),
    ).toEqual([0, 1, 2, 3, 4]);
  } finally {
    vi.unstubAllEnvs();
  }
});
