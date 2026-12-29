import { describe, expect, it } from "vitest";
import {
  CourseRecord,
  EnsureLessonResponse,
  LessonArtifactRecord,
  LessonSection,
} from "./course";

describe("course schema", () => {
  it("接受 Phase 2 lesson 的七类语义 section", () => {
    expect(LessonSection.options).toEqual([
      "goal",
      "minimal_concept",
      "example",
      "interactive",
      "active_recall",
      "summary",
      "reference",
    ]);
  });

  it("解析 Course 轻量聚合记录", () => {
    const parsed = CourseRecord.parse({
      id: "course_1",
      userId: "user_1",
      title: "JavaScript 闭包",
      normalizedTitle: "javascript 闭包",
      sourceId: null,
      sourceKey: "",
      createdAt: "2026-07-03T00:00:00.000Z",
      updatedAt: "2026-07-03T00:00:00.000Z",
    });

    expect(parsed.title).toBe("JavaScript 闭包");
    expect(parsed.sourceId).toBeNull();
  });

  it("解析包含 interactive uiBlock 的 LessonArtifact", () => {
    const lesson = LessonArtifactRecord.parse({
      id: "lesson_1",
      courseId: "course_1",
      sessionId: "session_1",
      nodeId: "node_1",
      status: "ready",
      version: 1,
      createdAt: "2026-07-03T00:00:00.000Z",
      updatedAt: "2026-07-03T00:00:00.000Z",
      blocks: [
        {
          id: "goal",
          section: "goal",
          title: "本节目标",
          content: "说清楚闭包保存了什么。",
        },
        {
          id: "interactive",
          section: "interactive",
          title: "互动练习",
          uiBlock: {
            type: "quiz",
            questions: [
              {
                question: "闭包最核心保存的是？",
                options: ["词法环境", "CSS 样式"],
                correctIndex: 0,
              },
            ],
          },
        },
      ],
    });

    expect(lesson.blocks.map((block) => block.section)).toEqual([
      "goal",
      "interactive",
    ]);
  });

  it("解析 ensure lesson API 响应", () => {
    const response = EnsureLessonResponse.parse({
      lesson: {
        id: "lesson_1",
        courseId: "course_1",
        sessionId: "session_1",
        nodeId: "node_1",
        status: "ready",
        version: 1,
        createdAt: new Date("2026-07-03T00:00:00.000Z"),
        updatedAt: new Date("2026-07-03T00:00:00.000Z"),
        blocks: [
          {
            id: "summary",
            section: "summary",
            title: "今天的 win",
            content: "闭包让函数记住创建时的环境。",
          },
        ],
      },
    });

    expect(response.lesson.nodeId).toBe("node_1");
  });
});
