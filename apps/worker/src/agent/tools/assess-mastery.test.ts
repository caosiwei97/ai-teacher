import { describe, it, expect, beforeEach, vi } from "vitest";
import { assessMasteryTool } from "./assess-mastery";

// assessMastery 的 prisma 通过 ctx 依赖注入，直接传 mock 对象（无需 vi.mock 模块）
const mockUpdate = vi.fn();
const mockFindUnique = vi.fn();
const mockFindMany = vi.fn();
const mockSessionUpdate = vi.fn();
const ctx = {
  sessionId: "test-session",
  userId: "test-user",
  provider: "mock" as const,
  modelId: "deepseek-v4-flash",
  prisma: {
    node: { update: mockUpdate, findUnique: mockFindUnique, findMany: mockFindMany },
    session: { update: mockSessionUpdate },
  },
};

const baseParams = {
  conceptId: "n1",
  score: 85,
  evidenceTypes: ["choice", "open_explanation"],
  rationale: "选择题答对，并能用自己的话解释核心概念",
  strengths: ["理解 A"],
  gaps: ["B 不熟"],
  misconceptions: [{ belief: "错认", rootCause: "根因", resolved: false }],
};

describe("assessMastery tool", () => {
  beforeEach(() => {
    mockUpdate.mockReset().mockResolvedValue({});
    mockFindUnique.mockReset();
    mockFindMany.mockReset();
    mockSessionUpdate.mockReset().mockResolvedValue({});
  });

  describe("execute — score<80", () => {
    it("更新为 in_progress，返回 { success, ...p }，无 roadmapUpdate", async () => {
      mockFindUnique.mockResolvedValue({
        id: "n1",
        index: 0,
        roadmapId: "r1",
        title: "Node1",
        status: "in_progress",
        masteryScore: 0,
        roadmap: {
          sessionId: "test-session",
          session: { id: "test-session" },
          nodes: [{ id: "n1", index: 0, status: "in_progress", title: "Node1" }],
        },
      });

      const result = await assessMasteryTool.execute({ ...baseParams, score: 60 }, ctx);

      expect(result).toMatchObject({ success: true, conceptId: "n1", score: 60 });
      expect(result).not.toHaveProperty("roadmapUpdate");
      expect(mockUpdate).toHaveBeenCalledWith({
        where: { id: "n1" },
        data: expect.objectContaining({
          masteryScore: 60,
          status: "in_progress",
          masteredAt: null,
          masteryEvidence: expect.objectContaining({
            evidenceTypes: ["choice", "open_explanation"],
            evidenceCount: 2,
            rationale: baseParams.rationale,
          }),
        }),
      });
    });
  });

  describe("execute — score>=80", () => {
    it("有 nextNode：返回过渡 instruction + roadmapUpdate + activatedNextNode", async () => {
      mockFindUnique.mockResolvedValue({
        id: "n1",
        index: 0,
        roadmapId: "r1",
        title: "Node1",
        status: "in_progress",
        masteryScore: 0,
        roadmap: {
          sessionId: "test-session",
          session: { id: "test-session" },
          nodes: [
            { id: "n1", index: 0, status: "in_progress", title: "Node1" },
            { id: "n2", index: 1, status: "not_started", title: "Node2" },
          ],
        },
      });
      mockFindMany.mockResolvedValue([
        { id: "n1", index: 0, status: "mastered" },
        { id: "n2", index: 1, status: "in_progress" },
      ]);

      const result: any = await assessMasteryTool.execute(baseParams, ctx);

      expect(result.success).toBe(true);
      expect(result.activatedNextNode).toEqual({ id: "n2", title: "Node2" });
      expect(result.instruction).toContain("Node2");
      expect(result.instruction).not.toContain("STOP");
      expect(result.instruction).not.toContain("renderUI");
      expect(result.instruction).toContain("掌握");
      expect(result.roadmapUpdate).toBeDefined();
      expect(result.roadmapUpdate.nodes).toHaveLength(2);
      expect(result.sessionUpdate).toEqual({ masteredNodes: 1, totalNodes: 2 });
    });

    it("无 nextNode（全部掌握）：返回结业 instruction", async () => {
      mockFindUnique.mockResolvedValue({
        id: "n1",
        index: 1,
        roadmapId: "r1",
        title: "Node1",
        status: "in_progress",
        masteryScore: 0,
        roadmap: {
          sessionId: "test-session",
          session: { id: "test-session" },
          nodes: [
            { id: "n0", index: 0, status: "mastered" },
            { id: "n1", index: 1, status: "in_progress" },
          ],
        },
      });
      mockFindMany.mockResolvedValue([
        { id: "n0", index: 0, status: "mastered" },
        { id: "n1", index: 1, status: "mastered" },
      ]);

      const result: any = await assessMasteryTool.execute(baseParams, ctx);

      expect(result.activatedNextNode).toBeUndefined();
      expect(result.instruction).toContain("掌握");
      expect(result.instruction).not.toContain("All nodes have been mastered");
      expect(result.sessionUpdate).toEqual({
        masteredNodes: 2,
        totalNodes: 2,
        learningStatus: "completed",
      });
      expect(mockSessionUpdate).toHaveBeenCalledWith({
        where: { id: "test-session" },
        data: { status: "completed" },
      });
    });

    it("node 不存在（findUnique 返回 null）：返回失败，不更新节点", async () => {
      mockFindUnique.mockResolvedValue(null);

      const result: any = await assessMasteryTool.execute(baseParams, ctx);

      expect(result).toMatchObject({
        success: false,
        error: "Knowledge node not found for current session",
      });
      expect(mockFindMany).not.toHaveBeenCalled();
      expect(mockUpdate).not.toHaveBeenCalled();
    });

    it("score=80 边界：触发 findUnique 查找下一节点", async () => {
      mockFindUnique.mockResolvedValue({
        id: "n1",
        index: 0,
        roadmapId: "r1",
        title: "Node1",
        status: "in_progress",
        masteryScore: 0,
        roadmap: {
          sessionId: "test-session",
          session: { id: "test-session" },
          nodes: [{ id: "n1", index: 0, status: "in_progress", title: "Node1" }],
        },
      });
      mockFindMany.mockResolvedValue([
        { id: "n1", index: 0, status: "mastered" },
      ]);

      await assessMasteryTool.execute({ ...baseParams, score: 80 }, ctx);

      expect(mockFindUnique).toHaveBeenCalledTimes(1);
      expect(mockUpdate).toHaveBeenCalledWith({
        where: { id: "n1" },
        data: expect.objectContaining({
          masteryScore: 80,
          status: "mastered",
          masteryEvidence: expect.objectContaining({
            evidenceTypes: ["choice", "open_explanation"],
            evidenceCount: 2,
            rationale: baseParams.rationale,
          }),
        }),
      });
    });

    it("历史高分但未 mastered 的节点不走幂等跳过，需按证据矩阵重新判定", async () => {
      mockFindUnique.mockResolvedValue({
        id: "n1",
        index: 0,
        roadmapId: "r1",
        title: "Node1",
        status: "in_progress",
        masteryScore: 90,
        roadmap: {
          sessionId: "test-session",
          session: { id: "test-session" },
          nodes: [
            { id: "n1", index: 0, status: "in_progress", title: "Node1" },
            { id: "n2", index: 1, status: "not_started", title: "Node2" },
          ],
        },
      });

      const result: any = await assessMasteryTool.execute(
        {
          ...baseParams,
          score: 90,
          evidenceTypes: ["choice"],
          rationale: "旧数据只有单选题证据",
        },
        ctx,
      );

      expect(result).toMatchObject({
        success: true,
        masteryDecision: "insufficient_evidence",
        evidenceCount: 1,
      });
      expect(mockUpdate).toHaveBeenCalledWith({
        where: { id: "n1" },
        data: expect.objectContaining({
          masteryScore: 79,
          status: "in_progress",
          masteredAt: null,
        }),
      });
      expect(mockFindMany).not.toHaveBeenCalled();
    });

    it("单个 choice 证据不能直接 mastered，即使 score>=80 也保持 in_progress", async () => {
      mockFindUnique.mockResolvedValue({
        id: "n1",
        index: 0,
        roadmapId: "r1",
        title: "Node1",
        status: "in_progress",
        masteryScore: 0,
        roadmap: {
          sessionId: "test-session",
          session: { id: "test-session" },
          nodes: [
            { id: "n1", index: 0, status: "in_progress", title: "Node1" },
            { id: "n2", index: 1, status: "not_started", title: "Node2" },
          ],
        },
      });

      const result: any = await assessMasteryTool.execute(
        {
          ...baseParams,
          score: 90,
          evidenceTypes: ["choice"],
          rationale: "只答对一道单选题",
        },
        ctx,
      );

      expect(result).toMatchObject({
        success: true,
        masteryDecision: "insufficient_evidence",
        evidenceCount: 1,
      });
      expect(result).not.toHaveProperty("activatedNextNode");
      expect(mockUpdate).toHaveBeenCalledWith({
        where: { id: "n1" },
        data: expect.objectContaining({
          masteryScore: 79,
          status: "in_progress",
          masteredAt: null,
          masteryEvidence: expect.objectContaining({
            evidenceTypes: ["choice"],
            evidenceCount: 1,
            rationale: "只答对一道单选题",
          }),
        }),
      });
      expect(mockFindMany).not.toHaveBeenCalled();
    });

    it("拒绝评估非当前节点，避免历史互动卡推进错误节点", async () => {
      mockFindUnique.mockResolvedValue({
        id: "n1",
        index: 0,
        roadmapId: "r1",
        title: "Node1",
        status: "not_started",
        masteryScore: 0,
        roadmap: {
          sessionId: "test-session",
          session: { id: "test-session" },
          nodes: [
            { id: "n1", index: 0, status: "not_started", title: "Node1" },
            { id: "n2", index: 1, status: "in_progress", title: "Node2" },
          ],
        },
      });

      const result = await assessMasteryTool.execute(baseParams, ctx);

      expect(result).toMatchObject({
        success: false,
        currentNode: { id: "n2", title: "Node2" },
      });
      expect(mockUpdate).not.toHaveBeenCalled();
    });

    it("已掌握节点幂等返回，不重复推进", async () => {
      mockFindUnique.mockResolvedValue({
        id: "n1",
        index: 0,
        roadmapId: "r1",
        title: "Node1",
        status: "mastered",
        masteryScore: 90,
        roadmap: {
          sessionId: "test-session",
          session: { id: "test-session" },
          nodes: [
            { id: "n1", index: 0, status: "mastered", title: "Node1" },
            { id: "n2", index: 1, status: "in_progress", title: "Node2" },
          ],
        },
      });
      mockFindMany.mockResolvedValue([
        { id: "n1", index: 0, status: "mastered", masteryScore: 90 },
        { id: "n2", index: 1, status: "in_progress", masteryScore: 0 },
      ]);

      const result = await assessMasteryTool.execute(baseParams, ctx);

      expect(result).toMatchObject({
        success: true,
        skipped: true,
        reason: "already_mastered",
        sessionUpdate: { masteredNodes: 1, totalNodes: 2 },
      });
      expect(mockUpdate).not.toHaveBeenCalled();
    });
  });

  describe("inputSchema", () => {
    it("合法输入通过", () => {
      expect(() => assessMasteryTool.inputSchema.parse(baseParams)).not.toThrow();
    });

    it("score 超出 0-100 被拒", () => {
      expect(() =>
        assessMasteryTool.inputSchema.parse({ ...baseParams, score: 101 }),
      ).toThrow();
      expect(() =>
        assessMasteryTool.inputSchema.parse({ ...baseParams, score: -1 }),
      ).toThrow();
    });

    it("缺必填字段被拒", () => {
      expect(() => {
        const { conceptId: _conceptId, ...rest } = baseParams;
        assessMasteryTool.inputSchema.parse(rest);
      }).toThrow();
    });

    it("misconceptions 结构非法被拒", () => {
      expect(() =>
        assessMasteryTool.inputSchema.parse({
          ...baseParams,
          misconceptions: [{ belief: "错" }], // 缺 rootCause/resolved
        }),
      ).toThrow();
    });
  });
});

it("互动自测只保留选择题证据，不能把未上传的操作算作实践", async () => {
  mockFindUnique.mockResolvedValue({
    id: "n1",
    status: "in_progress",
    roadmap: { sessionId: ctx.sessionId, nodes: [{ id: "n1", status: "in_progress" }] },
  });
  const result = await assessMasteryTool.execute(
    { ...baseParams, evidenceTypes: ["choice", "practice"] },
    { ...ctx, currentUserContent: "[Interactive Response] a" },
  );
  expect(result).toMatchObject({
    score: 79,
    evidenceTypes: ["choice"],
    masteryDecision: "insufficient_evidence",
  });
  expect(mockUpdate).toHaveBeenLastCalledWith(expect.objectContaining({
    data: expect.objectContaining({
      status: "in_progress",
      reviewLog: expect.objectContaining({ evidenceTypes: ["choice"] }),
    }),
  }));
});
