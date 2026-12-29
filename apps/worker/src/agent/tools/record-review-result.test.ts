import { describe, it, expect, beforeEach, vi } from "vitest";

const { mockRecordAnswer, mockSubmitResult } = vi.hoisted(() => ({
  mockRecordAnswer: vi.fn(),
  mockSubmitResult: vi.fn(),
}));

vi.mock("@ai-teacher/shared/services/review-service", () => ({
  ReviewService: { recordAnswer: mockRecordAnswer, submitResult: mockSubmitResult },
}));

import { recordReviewResultTool } from "./record-review-result";

const ctx = { sessionId: "s1", userId: "u1", provider: "mock" as const, modelId: "deepseek-v4-flash", prisma: {} };

describe("recordReviewResult tool", () => {
  beforeEach(() => {
    mockRecordAnswer.mockReset();
    mockSubmitResult.mockReset();
  });

  it("答对：调 ReviewService.recordAnswer(sessionId, nodeId, correct)，返回 success + trend/nextReviewAt", async () => {
    mockRecordAnswer.mockResolvedValue({
      outcome: {
        nodeId: "n1",
        title: "useState",
        memoryStrength: 1.0,
        lastReviewedAt: new Date("2026-06-29T12:00:00.000Z"),
        nextReviewAt: new Date("2026-07-01T12:00:00.000Z"),
        reviewInterval: 2,
        trend: "维持",
      },
      attempt: { id: "ra1", answeredCount: 1, correctCount: 1 },
    });

    const result = await recordReviewResultTool.execute(
      { nodeId: "n1", correct: true },
      ctx,
    );

    expect(mockRecordAnswer).toHaveBeenCalledWith("s1", "n1", true, undefined);
    expect(mockSubmitResult).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      success: true,
      nodeId: "n1",
      title: "useState",
      trend: "维持",
      reviewInterval: 2,
    });
    expect(result.nextReviewAt).toEqual(new Date("2026-07-01T12:00:00.000Z"));
    // Phase 1：同时回传 attempt 进度
    expect(result.attemptProgress).toMatchObject({ answeredCount: 1, correctCount: 1 });
  });

  it("答错：传 correct=false + note，返回趋势衰退 + note 透传", async () => {
    mockRecordAnswer.mockResolvedValue({
      outcome: {
        nodeId: "n1",
        title: "useState",
        memoryStrength: 0.7,
        lastReviewedAt: new Date("2026-06-29T12:00:00.000Z"),
        nextReviewAt: new Date("2026-06-30T12:00:00.000Z"),
        reviewInterval: 1,
        trend: "衰退",
      },
      attempt: null,
    });

    const result = await recordReviewResultTool.execute(
      { nodeId: "n1", correct: false, note: "混淆了 state 更新" },
      ctx,
    );

    expect(mockRecordAnswer).toHaveBeenCalledWith("s1", "n1", false, "混淆了 state 更新");
    expect(result.trend).toBe("衰退");
    expect(result.note).toBe("混淆了 state 更新");
  });

  it("recordAnswer 抛错 → 不吞异常", async () => {
    mockRecordAnswer.mockRejectedValue(new Error("node not found"));
    await expect(
      recordReviewResultTool.execute({ nodeId: "x", correct: true }, ctx),
    ).rejects.toThrow("node not found");
  });
});
