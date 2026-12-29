import { describe, it, expect, beforeEach, vi } from "vitest";

const { mockScoreAnswer } = vi.hoisted(() => ({
  mockScoreAnswer: vi.fn(),
}));

vi.mock("@ai-teacher/shared/services/interview-service", () => ({
  InterviewService: { scoreAnswer: mockScoreAnswer },
}));

import { scoreAnswerTool } from "./score-answer";

const ctx = { sessionId: "s1", userId: "u1", provider: "mock" as const, modelId: "deepseek-v4-flash", prisma: {}, currentUserContent: "候选人当前作答" };

describe("scoreAnswer tool", () => {
  beforeEach(() => {
    mockScoreAnswer.mockReset();
  });

  it("调 InterviewService.scoreAnswer，返回 success + 新难度 + questionCount", async () => {
    mockScoreAnswer.mockResolvedValue({ difficulty: "hard", streak: 0, questionCount: 3, exploratory: false });

    const result = await scoreAnswerTool.execute(
      {
        question: "什么是闭包",
        answer: "函数+词法环境",
        score: 90,
        isCorrect: true,
        difficulty: "medium",
        feedback: "答对核心",
        nodeId: "m1",
        scopeNodeIds: ["m1"],
        exploratory: false,
        rationale: "回答准确覆盖词法环境",
      },
      ctx,
    );

    expect(mockScoreAnswer).toHaveBeenCalledWith(
      "s1",
      expect.objectContaining({
        question: "什么是闭包",
        isCorrect: true,
        score: 90,
        nodeId: "m1",
        scopeNodeIds: ["m1"],
        exploratory: false,
        rationale: "回答准确覆盖词法环境",
      }),
      "候选人当前作答",
    );
    expect(result).toMatchObject({ success: true, difficulty: "hard", questionCount: 3, exploratory: false });
  });

  it("答错：传 isCorrect=false，返回新难度（可能降档）", async () => {
    mockScoreAnswer.mockResolvedValue({ difficulty: "easy", streak: 0, questionCount: 2 });

    const result = await scoreAnswerTool.execute(
      { question: "q", answer: "a", score: 30, isCorrect: false, difficulty: "medium", feedback: "概念混淆" },
      ctx,
    );

    expect(mockScoreAnswer).toHaveBeenCalledWith("s1", expect.objectContaining({ isCorrect: false }), "候选人当前作答");
    expect(result.difficulty).toBe("easy");
    expect(result.feedback).toBe("概念混淆");
  });

  it("scoreAnswer 抛错 → 不吞异常", async () => {
    mockScoreAnswer.mockRejectedValue(new Error("no interview"));
    await expect(
      scoreAnswerTool.execute({ question: "q", answer: "a", score: 50, isCorrect: false, difficulty: "easy", feedback: "" }, ctx),
    ).rejects.toThrow("no interview");
  });

  it("schema 要求每题包含评分 rationale", () => {
    expect(() =>
      scoreAnswerTool.inputSchema.parse({
        question: "q",
        answer: "a",
        score: 50,
        isCorrect: false,
        difficulty: "easy",
        feedback: "weak",
        nodeId: "m1",
        scopeNodeIds: ["m1"],
        exploratory: false,
      }),
    ).toThrow();
  });

  it("schema 接受探索题字段，探索题不混入主评分由 service 执行", () => {
    expect(() =>
      scoreAnswerTool.inputSchema.parse({
        question: "越界题",
        answer: "a",
        score: 20,
        isCorrect: false,
        difficulty: "medium",
        feedback: "范围外",
        nodeId: "future",
        scopeNodeIds: ["m1"],
        exploratory: true,
        rationale: "题目超出已掌握范围",
      }),
    ).not.toThrow();
  });
});
