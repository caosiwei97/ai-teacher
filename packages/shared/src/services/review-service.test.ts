import { describe, it, expect, beforeEach, vi } from "vitest";

const {
  mockSessionFindUnique,
  mockNodeFindUnique,
  mockNodeUpdate,
  mockReviewAttemptFindFirst,
  mockReviewAttemptCreate,
  mockReviewAttemptFindUnique,
  mockReviewAttemptUpdate,
  mockReviewAttemptItemUpdate,
  mockTransaction,
} = vi.hoisted(() => ({
  mockSessionFindUnique: vi.fn(),
  mockNodeFindUnique: vi.fn(),
  mockNodeUpdate: vi.fn(),
  mockReviewAttemptFindFirst: vi.fn(),
  mockReviewAttemptCreate: vi.fn(),
  mockReviewAttemptFindUnique: vi.fn(),
  mockReviewAttemptUpdate: vi.fn(),
  mockReviewAttemptItemUpdate: vi.fn(),
  mockTransaction: vi.fn(),
}));

vi.mock("@ai-teacher/db", () => ({
  prisma: {
    session: { findUnique: mockSessionFindUnique },
    node: { findUnique: mockNodeFindUnique, update: mockNodeUpdate },
    reviewAttempt: {
      findFirst: mockReviewAttemptFindFirst,
      create: mockReviewAttemptCreate,
      findUnique: mockReviewAttemptFindUnique,
      update: mockReviewAttemptUpdate,
    },
    reviewAttemptItem: { update: mockReviewAttemptItemUpdate },
    $transaction: mockTransaction,
  },
}));

import { ReviewAttemptConflictError, ReviewService } from "./review-service";

const NOW = new Date("2026-06-29T12:00:00.000Z");

describe("ReviewService", () => {
  beforeEach(() => {
    mockSessionFindUnique.mockReset();
    mockNodeFindUnique.mockReset();
    mockNodeUpdate.mockReset();
    mockReviewAttemptFindFirst.mockReset();
    mockReviewAttemptCreate.mockReset();
    mockReviewAttemptFindUnique.mockReset();
    mockReviewAttemptUpdate.mockReset();
    mockReviewAttemptItemUpdate.mockReset();
    mockTransaction.mockReset();
    mockTransaction.mockImplementation(async (callback) =>
      callback({
        node: { findUnique: mockNodeFindUnique, update: mockNodeUpdate },
        reviewAttempt: {
          findFirst: mockReviewAttemptFindFirst,
          findUnique: mockReviewAttemptFindUnique,
          update: mockReviewAttemptUpdate,
        },
        reviewAttemptItem: { update: mockReviewAttemptItemUpdate },
      }),
    );
  });

  describe("getDueNodes", () => {
    it("只返回 mastered 且到期的节点，带 isOverdue", async () => {
      mockSessionFindUnique.mockResolvedValue({
        roadmap: {
          nodes: [
            { id: "n1", index: 0, title: "A", description: "d", status: "mastered", masteryScore: 90, memoryStrength: 1.0, lastReviewedAt: null, nextReviewAt: null, reviewInterval: 1 },
            { id: "n2", index: 1, title: "B", description: "d", status: "mastered", masteryScore: 88, memoryStrength: 0.7, lastReviewedAt: NOW, nextReviewAt: new Date("2026-07-02T12:00:00.000Z"), reviewInterval: 2 },
            { id: "n3", index: 2, title: "C", description: "d", status: "in_progress", masteryScore: 50, memoryStrength: 1.0, lastReviewedAt: null, nextReviewAt: null, reviewInterval: 1 },
          ],
        },
      });

      const due = await ReviewService.getDueNodes("s1", NOW);

      expect(due).toHaveLength(1);
      expect(due[0].id).toBe("n1");
      expect(due[0].isOverdue).toBe(true);
    });

    it("session 无 roadmap → 空列表", async () => {
      mockSessionFindUnique.mockResolvedValue({ roadmap: null });
      expect(await ReviewService.getDueNodes("s1", NOW)).toEqual([]);
    });

    it("session 不存在 → 空列表", async () => {
      mockSessionFindUnique.mockResolvedValue(null);
      expect(await ReviewService.getDueNodes("s1", NOW)).toEqual([]);
    });
  });

  describe("submitResult", () => {
    it("答对：调 applyReviewResult + update 正确字段，返回 trend/nextReviewAt", async () => {
      mockNodeFindUnique.mockResolvedValue({
        id: "n1", title: "A", memoryStrength: 1.0, reviewInterval: 1,
      });

      const r = await ReviewService.submitResult("n1", true, NOW);

      expect(mockNodeUpdate).toHaveBeenCalledWith({
        where: { id: "n1" },
        data: expect.objectContaining({
          memoryStrength: 1.0,
          reviewInterval: 2,
          lastReviewedAt: NOW,
          nextReviewAt: new Date("2026-07-01T12:00:00.000Z"),
        }),
      });
      expect(r.nodeId).toBe("n1");
      expect(r.title).toBe("A");
      expect(r.trend).toBe("维持");
      expect(r.reviewInterval).toBe(2);
    });

    it("答错：重置 1d + 强度下降 + 趋势衰退", async () => {
      mockNodeFindUnique.mockResolvedValue({
        id: "n1", title: "A", memoryStrength: 1.0, reviewInterval: 8,
      });

      const r = await ReviewService.submitResult("n1", false, NOW);

      expect(mockNodeUpdate).toHaveBeenCalledWith({
        where: { id: "n1" },
        data: expect.objectContaining({
          memoryStrength: 0.7,
          reviewInterval: 1,
          nextReviewAt: new Date("2026-06-30T12:00:00.000Z"),
        }),
      });
      expect(r.trend).toBe("衰退");
    });

    it("节点不存在 → 抛错", async () => {
      mockNodeFindUnique.mockResolvedValue(null);
      await expect(ReviewService.submitResult("missing", true, NOW)).rejects.toThrow();
      expect(mockNodeUpdate).not.toHaveBeenCalled();
    });
  });

  describe("getSummary", () => {
    it("返回低强度 mastered 节点为薄弱点，按强度升序", async () => {
      mockSessionFindUnique.mockResolvedValue({
        roadmap: {
          nodes: [
            { id: "n1", index: 0, title: "A", description: "d", status: "mastered", masteryScore: 90, memoryStrength: 0.4, lastReviewedAt: NOW, nextReviewAt: NOW, reviewInterval: 1 },
            { id: "n2", index: 1, title: "B", description: "d", status: "mastered", masteryScore: 88, memoryStrength: 0.9, lastReviewedAt: NOW, nextReviewAt: NOW, reviewInterval: 16 },
            { id: "n3", index: 2, title: "C", description: "d", status: "mastered", masteryScore: 90, memoryStrength: 0.2, lastReviewedAt: NOW, nextReviewAt: NOW, reviewInterval: 1 },
            { id: "n4", index: 3, title: "D", description: "d", status: "in_progress", masteryScore: 50, memoryStrength: 1.0, lastReviewedAt: null, nextReviewAt: null, reviewInterval: 1 },
          ],
        },
      });

      const summary = await ReviewService.getSummary("s1");

      expect(summary.totalMastered).toBe(3);
      expect(summary.weakNodes.map((n: { id: string }) => n.id)).toEqual(["n3", "n1"]); // 0.2, 0.4 升序
    });

    it("无 mastered → 空 weakNodes，totalMastered=0", async () => {
      mockSessionFindUnique.mockResolvedValue({ roadmap: { nodes: [] } });
      const summary = await ReviewService.getSummary("s1");
      expect(summary.weakNodes).toEqual([]);
      expect(summary.totalMastered).toBe(0);
    });
  });

  // ─── 主题课程化 Phase 1：复习 attempt 生命周期 ───
  describe("ReviewAttempt 生命周期", () => {
    const dueNodes = [
      { id: "n1", index: 0, title: "A", description: "d", status: "mastered", masteryScore: 90, memoryStrength: 1.0, lastReviewedAt: null, nextReviewAt: null, reviewInterval: 1 },
      { id: "n2", index: 1, title: "B", description: "d", status: "mastered", masteryScore: 88, memoryStrength: 0.7, lastReviewedAt: null, nextReviewAt: null, reviewInterval: 2 },
    ];

    function fakeAttempt(overrides: Partial<{ scopeNodeIds: string[]; answeredCount: number; correctCount: number; status: string; items: unknown[] }> = {}) {
      return {
        id: "ra1",
        sessionId: "s1",
        status: overrides.status ?? "in_progress",
        scopeNodeIds: overrides.scopeNodeIds ?? ["n1", "n2"],
        answeredCount: overrides.answeredCount ?? 0,
        correctCount: overrides.correctCount ?? 0,
        startedAt: NOW,
        completedAt: null,
        summary: null,
        items: overrides.items ?? [
          { id: "it1", nodeId: "n1", state: "new", correct: null, note: null },
          { id: "it2", nodeId: "n2", state: "new", correct: null, note: null },
        ],
      };
    }

    it("startAttempt：无在进行的 attempt → 按 due 节点建 attempt + new items", async () => {
      mockSessionFindUnique.mockResolvedValue({ roadmap: { nodes: dueNodes } });
      mockReviewAttemptFindFirst.mockResolvedValue(null);
      mockReviewAttemptCreate.mockResolvedValue(fakeAttempt());

      const attempt = await ReviewService.startAttempt("s1", NOW);

      expect(attempt).not.toBeNull();
      expect(mockReviewAttemptCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            sessionId: "s1",
            status: "in_progress",
            scopeNodeIds: ["n1", "n2"],
            items: {
              create: [
                { nodeId: "n1", state: "new" },
                { nodeId: "n2", state: "new" },
              ],
            },
          }),
        }),
      );
      expect(attempt?.status).toBe("in_progress");
      expect(attempt?.scopeNodeIds).toEqual(["n1", "n2"]);
      expect(attempt?.scopeNodes).toHaveLength(2);
      expect(attempt?.items).toHaveLength(2);
    });

    it("startAttempt：已有 in_progress → 幂等返回，不新建", async () => {
      mockSessionFindUnique.mockResolvedValue({ roadmap: { nodes: dueNodes } });
      mockReviewAttemptFindFirst.mockResolvedValue(fakeAttempt());

      const attempt = await ReviewService.startAttempt("s1", NOW);

      expect(mockReviewAttemptCreate).not.toHaveBeenCalled();
      expect(attempt?.id).toBe("ra1");
    });

    it("startAttempt：无到期节点且无 in_progress → 不创建空 scope attempt", async () => {
      mockSessionFindUnique.mockResolvedValue({
        roadmap: {
          nodes: [
            {
              ...dueNodes[0],
              nextReviewAt: new Date("2026-07-10T12:00:00.000Z"),
            },
          ],
        },
      });
      mockReviewAttemptFindFirst.mockResolvedValue(null);

      const attempt = await ReviewService.startAttempt("s1", NOW);

      expect(attempt).toBeNull();
      expect(mockReviewAttemptCreate).not.toHaveBeenCalled();
    });

    it("recordAnswer：更新 Node 间隔重复 + item→submitted + 计数", async () => {
      mockNodeFindUnique.mockResolvedValue({ id: "n1", title: "A", memoryStrength: 1.0, reviewInterval: 1 });
      mockReviewAttemptFindFirst.mockResolvedValue(fakeAttempt());
      // 刷新后的 attempt：n1 已 submitted
      const refreshed = fakeAttempt({
        answeredCount: 1,
        correctCount: 1,
        items: [
          { id: "it1", nodeId: "n1", state: "submitted", correct: true, note: null },
          { id: "it2", nodeId: "n2", state: "new", correct: null, note: null },
        ],
      });
      mockReviewAttemptFindUnique.mockResolvedValue(refreshed);

      const { outcome, attempt } = await ReviewService.recordAnswer("s1", "n1", true, undefined, NOW);

      expect(mockNodeUpdate).toHaveBeenCalled(); // 间隔重复更新
      expect(mockReviewAttemptItemUpdate).toHaveBeenCalledWith({
        where: { id: "it1" },
        data: { state: "submitted", correct: true, note: null },
      });
      expect(mockReviewAttemptUpdate).toHaveBeenCalledWith({
        where: { id: "ra1" },
        data: { answeredCount: 1, correctCount: 1 },
      });
      expect(outcome.trend).toBe("维持"); // 1.0 答对 → 维持（已封顶）
      expect(attempt?.answeredCount).toBe(1);
      expect(attempt?.correctCount).toBe(1);
      expect(attempt?.items.find((i) => i.nodeId === "n1")?.state).toBe("submitted");
    });

    it("revealItem：new → revealed，不更新进度计数", async () => {
      const revealed = fakeAttempt({
        items: [
          { id: "it1", nodeId: "n1", state: "revealed", correct: null, note: null },
          { id: "it2", nodeId: "n2", state: "new", correct: null, note: null },
        ],
      });
      mockReviewAttemptFindFirst.mockResolvedValue(fakeAttempt());
      mockReviewAttemptFindUnique.mockResolvedValue(revealed);

      const attempt = await ReviewService.revealItem("s1", "n1");

      expect(mockReviewAttemptItemUpdate).toHaveBeenCalledWith({
        where: { id: "it1" },
        data: { state: "revealed" },
      });
      expect(mockReviewAttemptUpdate).not.toHaveBeenCalled();
      expect(attempt?.items.find((i) => i.nodeId === "n1")?.state).toBe("revealed");
    });

    it("revealItem：无 active attempt → 抛冲突错误", async () => {
      mockReviewAttemptFindFirst.mockResolvedValue(null);

      await expect(ReviewService.revealItem("s1", "n1")).rejects.toBeInstanceOf(
        ReviewAttemptConflictError,
      );

      expect(mockReviewAttemptItemUpdate).not.toHaveBeenCalled();
      expect(mockReviewAttemptFindUnique).not.toHaveBeenCalled();
    });

    it("revealItem：node 不在当前 attempt scope → 抛冲突错误", async () => {
      mockReviewAttemptFindFirst.mockResolvedValue(fakeAttempt());

      await expect(
        ReviewService.revealItem("s1", "n-outside"),
      ).rejects.toBeInstanceOf(ReviewAttemptConflictError);

      expect(mockReviewAttemptItemUpdate).not.toHaveBeenCalled();
      expect(mockReviewAttemptFindUnique).not.toHaveBeenCalled();
    });

    it("markItemAnswered：revealed → answered，记录自评但不更新 Node", async () => {
      const revealedAttempt = fakeAttempt({
        items: [
          { id: "it1", nodeId: "n1", state: "revealed", correct: null, note: null },
          { id: "it2", nodeId: "n2", state: "new", correct: null, note: null },
        ],
      });
      const answered = fakeAttempt({
        items: [
          { id: "it1", nodeId: "n1", state: "answered", correct: false, note: "混淆概念", },
          { id: "it2", nodeId: "n2", state: "new", correct: null, note: null },
        ],
      });
      mockReviewAttemptFindFirst.mockResolvedValue(revealedAttempt);
      mockReviewAttemptFindUnique.mockResolvedValue(answered);

      const attempt = await ReviewService.markItemAnswered(
        "s1",
        "n1",
        false,
        "混淆概念",
      );

      expect(mockNodeUpdate).not.toHaveBeenCalled();
      expect(mockReviewAttemptItemUpdate).toHaveBeenCalledWith({
        where: { id: "it1" },
        data: { state: "answered", correct: false, note: "混淆概念" },
      });
      expect(attempt?.items.find((i) => i.nodeId === "n1")?.state).toBe("answered");
    });

    it("markItemAnswered：无 active attempt → 抛冲突错误", async () => {
      mockReviewAttemptFindFirst.mockResolvedValue(null);

      await expect(
        ReviewService.markItemAnswered("s1", "n1", false),
      ).rejects.toBeInstanceOf(ReviewAttemptConflictError);

      expect(mockReviewAttemptItemUpdate).not.toHaveBeenCalled();
      expect(mockReviewAttemptFindUnique).not.toHaveBeenCalled();
    });

    it("markItemAnswered：node 不在当前 attempt scope → 抛冲突错误", async () => {
      mockReviewAttemptFindFirst.mockResolvedValue(fakeAttempt());

      await expect(
        ReviewService.markItemAnswered("s1", "n-outside", false),
      ).rejects.toBeInstanceOf(ReviewAttemptConflictError);

      expect(mockReviewAttemptItemUpdate).not.toHaveBeenCalled();
      expect(mockReviewAttemptFindUnique).not.toHaveBeenCalled();
    });

    it("recordAnswer：无进行中 attempt → 拒绝且不更新 Node", async () => {
      mockReviewAttemptFindFirst.mockResolvedValue(null);

      await expect(
        ReviewService.recordAnswer("s1", "n1", true, undefined, NOW),
      ).rejects.toThrow("No active review attempt");

      expect(mockNodeFindUnique).not.toHaveBeenCalled();
      expect(mockNodeUpdate).not.toHaveBeenCalled();
      expect(mockReviewAttemptItemUpdate).not.toHaveBeenCalled();
    });

    it("recordAnswer：node 不在当前 attempt scope → 拒绝且不更新 Node", async () => {
      mockReviewAttemptFindFirst.mockResolvedValue(fakeAttempt());

      await expect(
        ReviewService.recordAnswer("s1", "n-outside", false, undefined, NOW),
      ).rejects.toThrow("Review node is outside current attempt scope");

      expect(mockNodeFindUnique).not.toHaveBeenCalled();
      expect(mockNodeUpdate).not.toHaveBeenCalled();
      expect(mockReviewAttemptItemUpdate).not.toHaveBeenCalled();
    });

    it("recordAnswer：已 submitted item 拒绝重复提交，避免重复更新记忆强度", async () => {
      mockReviewAttemptFindFirst.mockResolvedValue(
        fakeAttempt({
          answeredCount: 1,
          correctCount: 0,
          items: [
            { id: "it1", nodeId: "n1", state: "submitted", correct: false, note: null },
            { id: "it2", nodeId: "n2", state: "new", correct: null, note: null },
          ],
        }),
      );

      await expect(
        ReviewService.recordAnswer("s1", "n1", false, undefined, NOW),
      ).rejects.toThrow("Review item has already been submitted");

      expect(mockNodeFindUnique).not.toHaveBeenCalled();
      expect(mockNodeUpdate).not.toHaveBeenCalled();
      expect(mockReviewAttemptItemUpdate).not.toHaveBeenCalled();
      expect(mockReviewAttemptUpdate).not.toHaveBeenCalled();
    });

    it("revealItem：无进行中 attempt → 拒绝", async () => {
      mockReviewAttemptFindFirst.mockResolvedValue(null);

      await expect(ReviewService.revealItem("s1", "n1")).rejects.toThrow(
        "No active review attempt",
      );

      expect(mockReviewAttemptItemUpdate).not.toHaveBeenCalled();
    });

    it("markItemAnswered：node 不在当前 attempt scope → 拒绝", async () => {
      mockReviewAttemptFindFirst.mockResolvedValue(fakeAttempt());

      await expect(
        ReviewService.markItemAnswered("s1", "n-outside", false),
      ).rejects.toThrow("Review node is outside current attempt scope");

      expect(mockReviewAttemptItemUpdate).not.toHaveBeenCalled();
    });

    it("completeAttempt：置 completed + completedAt + summary", async () => {
      mockReviewAttemptFindFirst.mockResolvedValue(fakeAttempt());
      mockReviewAttemptFindUnique.mockResolvedValue(fakeAttempt({ status: "completed", answeredCount: 2, correctCount: 1 }));

      const attempt = await ReviewService.completeAttempt("s1", "本次复习：强化为主", NOW);

      expect(mockReviewAttemptUpdate).toHaveBeenCalledWith({
        where: { id: "ra1" },
        data: expect.objectContaining({ status: "completed", completedAt: NOW, summary: "本次复习：强化为主" }),
      });
      expect(attempt?.status).toBe("completed");
    });

    // 主题课程化 Phase 1 修复（spec 验收：复习答完最后一题后 attempt 必定 completed）
    it("recordAnswer：提交最后一张卡后原子置 completed + completedAt + summary（不依赖 mode 切回 learning）", async () => {
      // n1 已 submitted，本轮 scope = [n1, n2]，本次提交 n2 → 全部 submitted
      mockNodeFindUnique.mockResolvedValue({ id: "n2", title: "B", memoryStrength: 0.7, reviewInterval: 2 });
      mockReviewAttemptFindFirst.mockResolvedValue(
        fakeAttempt({
          scopeNodeIds: ["n1", "n2"],
          answeredCount: 1,
          correctCount: 1,
          items: [
            { id: "it1", nodeId: "n1", state: "submitted", correct: true, note: null },
            { id: "it2", nodeId: "n2", state: "revealed", correct: null, note: null },
          ],
        }),
      );
      // 刷新后的 attempt：n2 也 submitted → 全部完成（status/completedAt/summary 反映 update 后重查结果）
      const refreshedAll = fakeAttempt({
        status: "completed",
        scopeNodeIds: ["n1", "n2"],
        answeredCount: 2,
        correctCount: 2,
        items: [
          { id: "it1", nodeId: "n1", state: "submitted", correct: true, note: null },
          { id: "it2", nodeId: "n2", state: "submitted", correct: true, note: null },
        ],
      });
      // fakeAttempt 默认 completedAt:null / summary:null，override 为 update 后重查的真实结果
      Object.assign(refreshedAll, { completedAt: NOW, summary: "本轮复习完成：答对 2/2（正确率 100%），记忆稳固。可返回学习或再开一轮。" });
      mockReviewAttemptFindUnique.mockResolvedValue(refreshedAll);

      const { attempt } = await ReviewService.recordAnswer("s1", "n2", true, undefined, NOW);

      // completed 分支：update 一次带 status/completedAt/summary
      expect(mockReviewAttemptUpdate).toHaveBeenCalledWith({
        where: { id: "ra1" },
        data: expect.objectContaining({
          answeredCount: 2,
          correctCount: 2,
          status: "completed",
          completedAt: NOW,
          summary: expect.stringContaining("答对 2/2"),
        }),
      });
      expect(attempt?.status).toBe("completed");
      expect(attempt?.completedAt).toBe(NOW);
      expect(attempt?.summary).toBeTruthy();
    });

    it("recordAnswer：未到最后一题时不提前 completed（仍 in_progress）", async () => {
      // scope = [n1, n2]，本次提交 n1（第一张）→ 不应 completed
      mockNodeFindUnique.mockResolvedValue({ id: "n1", title: "A", memoryStrength: 1.0, reviewInterval: 1 });
      mockReviewAttemptFindFirst.mockResolvedValue(fakeAttempt({ scopeNodeIds: ["n1", "n2"] }));
      mockReviewAttemptFindUnique.mockResolvedValue(
        fakeAttempt({
          scopeNodeIds: ["n1", "n2"],
          answeredCount: 1,
          correctCount: 1,
          items: [
            { id: "it1", nodeId: "n1", state: "submitted", correct: true, note: null },
            { id: "it2", nodeId: "n2", state: "new", correct: null, note: null },
          ],
        }),
      );

      const { attempt } = await ReviewService.recordAnswer("s1", "n1", true, undefined, NOW);

      // 非 completed 分支：update 只带 answeredCount/correctCount，不带 status/completedAt
      const updateCall = mockReviewAttemptUpdate.mock.calls[0][0];
      expect(updateCall.data).not.toHaveProperty("status");
      expect(updateCall.data).not.toHaveProperty("completedAt");
      expect(attempt?.status).toBe("in_progress");
    });

    // 主题课程化 Phase 1 修复（spec 验收：右栏 completed 态有稳定数据源）
    it("getCurrentAttempt：无 in_progress 时回退最近 completed 作复盘态数据源", async () => {
      const completedAttempt = fakeAttempt({ status: "completed", answeredCount: 2, correctCount: 1 });
      // 第一次 findFirst（in_progress）→ null；第二次 findFirst（completed）→ completedAttempt
      mockReviewAttemptFindFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(completedAttempt);

      const attempt = await ReviewService.getCurrentAttempt("s1");

      expect(attempt).not.toBeNull();
      expect(attempt?.status).toBe("completed");
    });

    it("getCurrentAttempt：既无 in_progress 也无 completed → null", async () => {
      mockReviewAttemptFindFirst.mockResolvedValue(null);

      expect(await ReviewService.getCurrentAttempt("s1")).toBeNull();
    });

    it("getCurrentAttempt：无进行中 → null", async () => {
      mockReviewAttemptFindFirst.mockResolvedValue(null);
      expect(await ReviewService.getCurrentAttempt("s1")).toBeNull();
    });
  });
});
