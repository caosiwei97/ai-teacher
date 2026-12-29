import { describe, expect, it } from "vitest";
import type { ReviewAttemptOutput } from "@ai-teacher/shared";
import {
  type AttemptScopeRoadmapNode,
  mapInterviewScopeNodeTitles,
  mapReviewAttemptScopeNodes,
} from "./attempt-scope";

const roadmapNodes: AttemptScopeRoadmapNode[] = [
  {
    id: "snap-1",
    index: 0,
    title: "快照节点",
    description: "attempt 开始时的范围",
    memoryStrength: 0.8,
  },
  {
    id: "current-only",
    index: 1,
    title: "当前新到期节点",
    description: "不应进入本轮 attempt prompt",
    memoryStrength: 0.5,
  },
];

describe("attempt prompt scope", () => {
  it("review prompt scope 只来自 ReviewAttempt.scopeNodeIds 快照", () => {
    const attempt: ReviewAttemptOutput = {
      id: "ra1",
      sessionId: "s1",
      status: "in_progress",
      scopeNodeIds: ["snap-1"],
      scopeNodes: [
        {
          id: "snap-1",
          index: 0,
          title: "快照节点",
          memoryStrength: 0.8,
        },
      ],
      answeredCount: 0,
      correctCount: 0,
      startedAt: new Date("2026-07-03T00:00:00.000Z"),
      completedAt: null,
      summary: null,
      items: [],
    };

    const scope = mapReviewAttemptScopeNodes(attempt, roadmapNodes);

    expect(scope.map((node) => node.id)).toEqual(["snap-1"]);
    expect(scope.map((node) => node.id)).not.toContain("current-only");
  });

  it("interview prompt scope 只来自 InterviewResult.scopeNodeIds 快照", () => {
    const titles = mapInterviewScopeNodeTitles(["snap-1"], roadmapNodes);

    expect(titles).toEqual(["快照节点"]);
    expect(titles).not.toContain("当前新到期节点");
  });
});
