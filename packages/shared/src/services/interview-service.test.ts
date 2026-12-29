import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const { mockFindFirst, mockCreate, mockUpdate, mockSessionFindUnique, interviewResultHolder } = vi.hoisted(() => ({
  mockFindFirst: vi.fn(),
  mockCreate: vi.fn(),
  mockUpdate: vi.fn(),
  mockSessionFindUnique: vi.fn(),
  interviewResultHolder: { value: undefined as unknown },
}));

const interviewResultDelegate = { findFirst: mockFindFirst, create: mockCreate, update: mockUpdate };

vi.mock("@ai-teacher/db", () => ({
  prisma: new Proxy(
    {},
    {
      get: (_t, prop) => {
        if (prop === "session") return { findUnique: mockSessionFindUnique };
        if (prop !== "interviewResult") return undefined;
        const v = interviewResultHolder.value;
        return v === undefined ? interviewResultDelegate : v;
      },
    },
  ),
}));

import { InterviewService } from "./interview-service";

describe("InterviewService", () => {
  beforeEach(() => {
    mockFindFirst.mockReset();
    mockCreate.mockReset();
    mockUpdate.mockReset();
    mockSessionFindUnique.mockReset();
    interviewResultHolder.value = undefined;
  });

  describe("startOrGet", () => {
    it("有 in_progress → 直接返回（幂等）", async () => {
      mockFindFirst.mockResolvedValue({ id: "ir1", sessionId: "s1", status: "in_progress", difficulty: "medium", streak: 0, questionLog: [] });
      const r = await InterviewService.startOrGet("s1");
      expect(r.id).toBe("ir1");
      expect(mockCreate).not.toHaveBeenCalled();
    });

    it("无 in_progress → 创建（default medium，scopeNodeIds=仅 status mastered 的节点快照）", async () => {
      mockFindFirst.mockResolvedValue(null);
      mockSessionFindUnique.mockResolvedValue({
        roadmap: {
          nodes: [
            { id: "m1", index: 0, status: "mastered", masteryScore: 90 },
            { id: "m2", index: 1, status: "mastered", masteryScore: 88 },
            { id: "legacy-high-score", index: 2, status: "in_progress", masteryScore: 95 },
            { id: "ip", index: 3, status: "in_progress", masteryScore: 50 },
          ],
        },
      });
      mockCreate.mockResolvedValue({ id: "ir2", sessionId: "s1", status: "in_progress", difficulty: "medium", streak: 0, questionLog: [], scopeNodeIds: ["m1", "m2"], startedAt: new Date("2026-07-03T00:00:00Z") });
      const r = await InterviewService.startOrGet("s1");
      expect(mockCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ sessionId: "s1", status: "in_progress", difficulty: "medium", streak: 0, scopeNodeIds: ["m1", "m2"] }) });
      expect(r.id).toBe("ir2");
    });
  });

  describe("scoreAnswer", () => {
    it("append questionLog + adjustDifficulty 更新难度/streak，返回新难度", async () => {
      // medium, streak=1, 答对 → 升 hard, streak 0
      mockFindFirst.mockResolvedValue({ id: "ir1", sessionId: "s1", status: "in_progress", difficulty: "medium", streak: 1, questionLog: [{ question: "q1", score: 80 }], scopeNodeIds: ["m1", "m2"] });
      mockUpdate.mockResolvedValue({});

      const r = await InterviewService.scoreAnswer("s1", {
        question: "q2", answer: "a2", score: 90, isCorrect: true, difficulty: "medium", feedback: "good",
        nodeId: "m1", scopeNodeIds: ["m1", "m2"], rationale: "答对核心",
      });

      const call = mockUpdate.mock.calls[0][0];
      expect(call.where).toEqual({ id: "ir1" });
      expect(call.data.difficulty).toBe("hard");
      expect(call.data.streak).toBe(0);
      expect(call.data.questionLog).toHaveLength(2);
      expect(call.data.questionLog[1]).toMatchObject({
        question: "q2",
        score: 90,
        isCorrect: true,
        nodeId: "m1",
        scopeNodeIds: ["m1", "m2"],
        exploratory: false,
        rationale: "答对核心",
      });
      expect(r.difficulty).toBe("hard");
      expect(r.questionCount).toBe(2);
    });

    it("答错：streak 转 -1，不调整（未达 -2）", async () => {
      mockFindFirst.mockResolvedValue({ id: "ir1", sessionId: "s1", status: "in_progress", difficulty: "medium", streak: 0, questionLog: [], scopeNodeIds: ["m1"] });
      mockUpdate.mockResolvedValue({});
      const r = await InterviewService.scoreAnswer("s1", {
        question: "q1", answer: "a1", score: 40, isCorrect: false, difficulty: "medium", feedback: "weak",
        nodeId: "m1", scopeNodeIds: ["m1"], rationale: "核心概念混淆",
      });
      expect(r.difficulty).toBe("medium");
      expect(r.streak).toBe(-1);
    });

    it("nodeId 不在面试范围时标记 exploratory，且不影响难度 streak", async () => {
      mockFindFirst.mockResolvedValue({
        id: "ir1",
        sessionId: "s1",
        status: "in_progress",
        difficulty: "medium",
        streak: 1,
        questionLog: [],
        scopeNodeIds: ["m1"],
      });
      mockUpdate.mockResolvedValue({});

      const r = await InterviewService.scoreAnswer("s1", {
        question: "越界题",
        answer: "a",
        score: 20,
        isCorrect: false,
        difficulty: "medium",
        feedback: "未学内容",
        nodeId: "future-node",
        scopeNodeIds: ["m1"],
        rationale: "题目超出已掌握范围",
      });

      const call = mockUpdate.mock.calls[0][0];
      expect(call.data.questionLog[0]).toMatchObject({
        nodeId: "future-node",
        exploratory: true,
        scopeNodeIds: ["m1"],
      });
      expect(call.data.difficulty).toBe("medium");
      expect(call.data.streak).toBe(1);
      expect(r.exploratory).toBe(true);
    });

    it("无 in_progress 记录 → 抛错", async () => {
      mockFindFirst.mockResolvedValue(null);
      await expect(InterviewService.scoreAnswer("s1", { question: "q", answer: "a", score: 50, isCorrect: false, difficulty: "easy", feedback: "" })).rejects.toThrow();
    });

    // ─── 主题课程化 Phase 1 修复（浏览器验收 P1-2 Q/A 配对 + P1-3 scope 硬门控） ───
    it("P1-2：answer 命中 placeholder 时用 currentUserContent 强制替代（不让占位符进评分）", async () => {
      mockFindFirst.mockResolvedValue({
        id: "ir1", sessionId: "s1", status: "in_progress", difficulty: "medium", streak: 0,
        questionLog: [], scopeNodeIds: ["m1"],
      });
      mockUpdate.mockResolvedValue({});

      await InterviewService.scoreAnswer(
        "s1",
        {
          question: "q1", answer: "暂无回答（待作答）", score: 0, isCorrect: false,
          difficulty: "medium", feedback: "未作答", nodeId: "m1", rationale: "占位",
        },
        "我的真实回答是 32000-48000 元",
      );

      const call = mockUpdate.mock.calls[0][0];
      expect(call.data.questionLog[0].answer).toBe("我的真实回答是 32000-48000 元");
    });

    it("P1-2：placeholder 且无 currentUserContent 时保留原 answer（不伪造内容）", async () => {
      mockFindFirst.mockResolvedValue({
        id: "ir1", sessionId: "s1", status: "in_progress", difficulty: "medium", streak: 0,
        questionLog: [], scopeNodeIds: ["m1"],
      });
      mockUpdate.mockResolvedValue({});

      await InterviewService.scoreAnswer("s1", {
        question: "q1", answer: "暂无回答", score: 0, isCorrect: false,
        difficulty: "medium", feedback: "未作答", nodeId: "m1", rationale: "占位",
      });

      const call = mockUpdate.mock.calls[0][0];
      expect(call.data.questionLog[0].answer).toBe("暂无回答");
    });

    it("P1-2：question 与已存在 questionLog 重复 → 抛错（禁止追问复用上一题 question）", async () => {
      mockFindFirst.mockResolvedValue({
        id: "ir1", sessionId: "s1", status: "in_progress", difficulty: "medium", streak: 0,
        questionLog: [{ question: "应急金金额如何计算？", answer: "a1", score: 80 }],
        scopeNodeIds: ["m1"],
      });
      mockUpdate.mockResolvedValue({});

      await expect(
        InterviewService.scoreAnswer("s1", {
          question: "应急金金额如何计算？", answer: "a2", score: 70, isCorrect: true,
          difficulty: "medium", feedback: "ok", nodeId: "m1", rationale: "x",
        }),
      ).rejects.toThrow(/duplicate question text/);

      expect(mockUpdate).not.toHaveBeenCalled();
    });

    it("P1-3：模型传入扩大的 scopeNodeIds 无效（始终用持久化 scope 判定）", async () => {
      // 持久化 scope 只有 m1；模型传入 scopeNodeIds=["m1","m2","future-node"] 试图扩大
      mockFindFirst.mockResolvedValue({
        id: "ir1", sessionId: "s1", status: "in_progress", difficulty: "medium", streak: 1,
        questionLog: [], scopeNodeIds: ["m1"],
      });
      mockUpdate.mockResolvedValue({});

      const r = await InterviewService.scoreAnswer("s1", {
        question: "越界题",
        answer: "a",
        score: 50,
        isCorrect: true,
        difficulty: "medium",
        feedback: "x",
        nodeId: "future-node", // 不在持久化 scope
        scopeNodeIds: ["m1", "m2", "future-node"], // 模型试图扩大 scope
        rationale: "试图绕过",
      });

      // 越界题仍判 exploratory，不污染主评分/难度/streak
      const call = mockUpdate.mock.calls[0][0];
      expect(call.data.questionLog[0]).toMatchObject({
        nodeId: "future-node",
        exploratory: true,
        scopeNodeIds: ["m1"], // 写回持久化 scope，不接受模型扩大的
      });
      expect(call.data.difficulty).toBe("medium");
      expect(call.data.streak).toBe(1);
      expect(r.exploratory).toBe(true);
    });

    it("P1-3：越界题即使模型传 exploratory=false 仍判 exploratory（外部不能覆盖服务端越界判定）", async () => {
      mockFindFirst.mockResolvedValue({
        id: "ir1", sessionId: "s1", status: "in_progress", difficulty: "medium", streak: 1,
        questionLog: [], scopeNodeIds: ["m1"],
      });
      mockUpdate.mockResolvedValue({});

      const r = await InterviewService.scoreAnswer("s1", {
        question: "越界但伪装主评分",
        answer: "a",
        score: 90,
        isCorrect: true,
        difficulty: "medium",
        feedback: "x",
        nodeId: "future-node",
        exploratory: false, // 模型试图把越界题拉回主评分
        rationale: "试图绕过",
      });

      expect(r.exploratory).toBe(true);
      const call = mockUpdate.mock.calls[0][0];
      expect(call.data.difficulty).toBe("medium"); // 未升档（exploratory 不影响）
      expect(call.data.streak).toBe(1);
    });
  });

  describe("finalize", () => {
    it("并发结束只写一次，冲突方回读同一场的真实结果", async () => {
      const pending = { id: "i", sessionId: "s", status: "in_progress", questionLog: [{ score: 87 }] };
      let completed: object | undefined;
      let writes = 0;
      mockFindFirst.mockImplementation(async () => completed ?? pending);
      mockUpdate.mockImplementation(async ({ data }) => {
        if (completed) throw Object.assign(new Error("冲突"), { code: "P2025" });
        writes++;
        completed = { ...pending, ...data };
        return completed;
      });
      const results = await Promise.all(["甲", "乙"].map(improvement =>
        InterviewService.finalize("s", { improvement, weakPoints: [improvement] }, "i"),
      ));
      expect(writes).toBe(1);
      expect(mockUpdate).toHaveBeenCalledTimes(2);
      expect(mockFindFirst).toHaveBeenLastCalledWith({ where: { id: "i", sessionId: "s", status: "completed" } });
      expect(results[1]).toEqual(results[0]);
      expect(results[0]).toMatchObject({ totalScore: 87, improvement: "甲", weakPoints: ["甲"], questionCount: 1 });
    });

    it.each(["P2025", "P2003"])("找不到完成记录或其他错误时保留原始异常 %s", async code => {
      const error = Object.assign(new Error("写入失败"), { code });
      mockFindFirst.mockResolvedValueOnce({ id: "i", status: "in_progress" }).mockResolvedValue(null);
      mockUpdate.mockRejectedValue(error);
      await expect(InterviewService.finalize("s", { improvement: "建议", weakPoints: [] }, "i")).rejects.toBe(error);
      expect(mockFindFirst).toHaveBeenCalledTimes(code === "P2025" ? 2 : 1);
    });

    it("computeTotalScore + 置 completed + 返回总评", async () => {
      mockFindFirst.mockResolvedValue({
        id: "ir1", sessionId: "s1", status: "in_progress", difficulty: "medium", streak: 0,
        questionLog: [
          { question: "q1", score: 80, exploratory: false },
          { question: "q2", score: 20, exploratory: true },
        ],
      });
      mockUpdate.mockResolvedValue({});

      const r = await InterviewService.finalize("s1", { improvement: "多练基础", weakPoints: ["闭包", "this"] });

      const call = mockUpdate.mock.calls[0][0];
      expect(call.data.totalScore).toBe(80); // exploratory 不混入主评分
      expect(call.data.status).toBe("completed");
      expect(call.data.weakPoints).toEqual(["闭包", "this"]);
      expect(call.data.improvement).toBe("多练基础");
      expect(call.data.endedAt).toBeInstanceOf(Date); // 主题课程化 Phase 1：finalize 写 endedAt
      expect(r.totalScore).toBe(80);
      expect(r.questionCount).toBe(2);
    });

    it("无 in_progress → 抛错", async () => {
      mockFindFirst.mockResolvedValue(null);
      await expect(InterviewService.finalize("s1", { improvement: "x", weakPoints: [] })).rejects.toThrow();
    });
  });

  describe("getResult", () => {
    it("返回最新 InterviewResult（含已完成）", async () => {
      mockFindFirst.mockResolvedValue({ id: "ir1", status: "completed", totalScore: 75 });
      const r = await InterviewService.getResult("s1");
      expect(r?.totalScore).toBe(75);
    });

    it("无记录 → null", async () => {
      mockFindFirst.mockResolvedValue(null);
      expect(await InterviewService.getResult("s1")).toBeNull();
    });
  });
});

describe("InterviewService — delegate undefined 防御", () => {
  beforeEach(() => {
    mockFindFirst.mockReset();
    mockCreate.mockReset();
    mockUpdate.mockReset();
    interviewResultHolder.value = null;
  });
  afterEach(() => {
    interviewResultHolder.value = undefined;
  });

  it("getResult：interviewResult delegate 缺失 → 返回 null 不抛错", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await InterviewService.getResult("s1");
    expect(r).toBeNull();
    expect(mockFindFirst).not.toHaveBeenCalled();
    expect(errSpy).toHaveBeenCalled();
    errSpy.mockRestore();
  });

  it("startOrGet：interviewResult delegate 缺失 → 抛带提示的错误", async () => {
    await expect(InterviewService.startOrGet("s1")).rejects.toThrow(/InterviewResult model 未生成.*pnpm db:generate/);
    expect(mockFindFirst).not.toHaveBeenCalled();
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("scoreAnswer：interviewResult delegate 缺失 → 抛带提示的错误", async () => {
    await expect(
      InterviewService.scoreAnswer("s1", {
        question: "q", answer: "a", score: 50, isCorrect: false, difficulty: "easy", feedback: "",
      }),
    ).rejects.toThrow(/InterviewResult model 未生成.*pnpm db:generate/);
    expect(mockFindFirst).not.toHaveBeenCalled();
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it("finalize：interviewResult delegate 缺失 → 抛带提示的错误", async () => {
    await expect(
      InterviewService.finalize("s1", { improvement: "x", weakPoints: [] }),
    ).rejects.toThrow(/InterviewResult model 未生成.*pnpm db:generate/);
    expect(mockFindFirst).not.toHaveBeenCalled();
    expect(mockUpdate).not.toHaveBeenCalled();
  });
});
