import { Hono } from "hono";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockSessionFindUnique,
  mockSessionUpdate,
  mockNodeUpdate,
  mockTransaction,
  mockCreateServerSessionTrace,
  mockEvaluateDiagnosticAnswers,
  mockGenerateDiagnosticQuestions,
} = vi.hoisted(() => ({
  mockSessionFindUnique: vi.fn(),
  mockSessionUpdate: vi.fn(),
  mockNodeUpdate: vi.fn(),
  mockTransaction: vi.fn(),
  mockCreateServerSessionTrace: vi.fn(),
  mockEvaluateDiagnosticAnswers: vi.fn(),
  mockGenerateDiagnosticQuestions: vi.fn(),
}));

vi.mock("@ai-teacher/db", () => ({
  prisma: {
    session: {
      findUnique: mockSessionFindUnique,
      update: mockSessionUpdate,
    },
    node: { update: mockNodeUpdate },
    $transaction: mockTransaction,
  },
}));

vi.mock("@ai-teacher/shared/services/diagnostic", () => ({
  evaluateDiagnosticAnswers: mockEvaluateDiagnosticAnswers,
  generateDiagnosticQuestions: mockGenerateDiagnosticQuestions,
}));

vi.mock("@ai-teacher/shared/services/observability", () => ({
  createServerSessionTrace: mockCreateServerSessionTrace,
}));

import { diagnosticRoute } from "./diagnostic";

const app = new Hono().route(
  "/api/sessions/:sessionId/diagnostic",
  diagnosticRoute,
);

describe("diagnosticRoute", () => {
  beforeEach(() => {
    mockSessionFindUnique.mockReset();
    mockSessionUpdate.mockReset();
    mockNodeUpdate.mockReset();
    mockTransaction.mockReset();
    mockCreateServerSessionTrace.mockReset();
    mockEvaluateDiagnosticAnswers.mockReset();
    mockGenerateDiagnosticQuestions.mockReset();
    mockCreateServerSessionTrace.mockResolvedValue(undefined);
    mockTransaction.mockImplementation(async (callback) =>
      callback({
        session: { update: mockSessionUpdate },
        node: { update: mockNodeUpdate },
      }),
    );
  });

  it("evaluate：placement skipped nodes 不写 mastered/100，且不计入 mastered scope", async () => {
    const nodes = [
      {
        id: "n0",
        index: 0,
        title: "基础预算",
        description: "理解收支记录。",
        status: "not_started",
        masteryScore: 0,
        masteredAt: null,
      },
      {
        id: "n1",
        index: 1,
        title: "风险收益",
        description: "理解风险与收益关系。",
        status: "not_started",
        masteryScore: 0,
        masteredAt: null,
      },
    ];
    mockSessionFindUnique.mockResolvedValue({
      id: "s1",
      topic: "个人投资理财入门",
      roadmap: { nodes },
    });
    mockEvaluateDiagnosticAnswers.mockResolvedValue({
      level: "intermediate",
      startingNodeIndex: 1,
      summary: "已具备预算基础，从风险收益开始。",
      feedback: [],
    });

    const res = await app.request(
      "/api/sessions/s1/diagnostic/evaluate",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          questions: [
            {
              id: "q1",
              question: "什么是预算？",
              type: "single_choice",
              correctAnswer: "b",
              nodeIndex: 0,
            },
          ],
          answers: [{ questionId: "q1", answer: "b" }],
        }),
      },
    );

    expect(res.status).toBe(200);
    expect(mockNodeUpdate).toHaveBeenCalledWith({
      where: { id: "n1" },
      data: { status: "in_progress" },
    });
    const skippedUpdate = mockNodeUpdate.mock.calls.find(
      ([arg]) => arg.where.id === "n0",
    )?.[0];
    expect(["not_started", "placement_skipped"]).toContain(
      skippedUpdate.data.status,
    );
    expect(skippedUpdate.data.status).not.toBe("mastered");
    expect(skippedUpdate.data.masteryScore).toBe(0);
    expect(skippedUpdate.data.masteredAt).toBeNull();
    expect(mockSessionUpdate).toHaveBeenCalledWith({
      where: { id: "s1" },
      data: { status: "active" },
    });
  });
});
