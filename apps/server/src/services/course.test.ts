import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma } = vi.hoisted(() => ({
  mockPrisma: {
    course: {
      upsert: vi.fn(),
    },
    lessonArtifact: {
      findUnique: vi.fn(),
      create: vi.fn(),
    },
    node: {
      findUnique: vi.fn(),
    },
  },
}));

vi.mock("@ai-teacher/db", () => ({
  prisma: mockPrisma,
}));

import { buildLessonSkeleton, CourseService, extractCourseTitle } from "./course";

describe("CourseService", () => {
  beforeEach(() => {
    mockPrisma.course.upsert.mockReset();
    mockPrisma.lessonArtifact.findUnique.mockReset();
    mockPrisma.lessonArtifact.create.mockReset();
    mockPrisma.node.findUnique.mockReset();
  });

  describe("findOrCreateCourse", () => {
    it("按 user/normalizedTitle/sourceKey 并发幂等复用 course", async () => {
      const upsertedCourse = {
        id: "course_1",
        userId: "user_1",
        title: "JavaScript 闭包",
        sourceId: null,
      };
      mockPrisma.course.upsert.mockResolvedValue(upsertedCourse);

      const course = await CourseService.findOrCreateCourse({
        userId: "user_1",
        title: " JavaScript 闭包 ",
      });

      expect(course).toBe(upsertedCourse);
      expect(mockPrisma.course.upsert).toHaveBeenCalledWith({
        where: {
          userId_normalizedTitle_sourceKey: {
            userId: "user_1",
            normalizedTitle: "javascript 闭包",
            sourceKey: "",
          },
        },
        update: {
          title: "JavaScript 闭包",
          sourceId: null,
        },
        create: {
          userId: "user_1",
          title: "JavaScript 闭包",
          normalizedTitle: "javascript 闭包",
          sourceId: null,
          sourceKey: "",
        },
      });
    });

    it("没有可复用 course 时创建轻量聚合 course", async () => {
      const createdCourse = {
        id: "course_2",
        userId: "user_1",
        title: "个人投资理财入门",
        sourceId: "source_1",
      };
      mockPrisma.course.upsert.mockResolvedValue(createdCourse);

      const course = await CourseService.findOrCreateCourse({
        userId: "user_1",
        title: "个人投资理财入门",
        sourceId: "source_1",
      });

      expect(course).toBe(createdCourse);
      expect(mockPrisma.course.upsert).toHaveBeenCalledWith({
        where: {
          userId_normalizedTitle_sourceKey: {
            userId: "user_1",
            normalizedTitle: "个人投资理财入门",
            sourceKey: "source_1",
          },
        },
        update: {
          title: "个人投资理财入门",
          sourceId: "source_1",
        },
        create: {
          userId: "user_1",
          title: "个人投资理财入门",
          normalizedTitle: "个人投资理财入门",
          sourceId: "source_1",
          sourceKey: "source_1",
        },
      });
    });
  });

  describe("ensureLessonForNode", () => {
    it("已有 LessonArtifact 时直接返回持久化记录，不重复创建", async () => {
      const existingLesson = {
        id: "lesson_1",
        courseId: "course_1",
        sessionId: "session_1",
        nodeId: "node_1",
        status: "ready",
        version: 1,
        blocks: [{ id: "b1", section: "goal", title: "本节目标" }],
      };
      mockPrisma.lessonArtifact.findUnique.mockResolvedValue(existingLesson);

      const lesson = await CourseService.ensureLessonForNode("node_1");

      expect(lesson).toBe(existingLesson);
      expect(mockPrisma.lessonArtifact.findUnique).toHaveBeenCalledWith({
        where: { nodeId: "node_1" },
      });
      expect(mockPrisma.node.findUnique).not.toHaveBeenCalled();
      expect(mockPrisma.lessonArtifact.create).not.toHaveBeenCalled();
    });

    it("没有 LessonArtifact 时按 RoadmapNode 创建七段 lesson skeleton", async () => {
      mockPrisma.lessonArtifact.findUnique.mockResolvedValue(null);
      mockPrisma.node.findUnique.mockResolvedValue({
        id: "node_1",
        title: "闭包保存环境",
        description: "理解闭包如何保存词法环境。",
        index: 0,
        roadmap: {
          session: {
            id: "session_1",
            courseId: "course_1",
          },
        },
      });
      mockPrisma.lessonArtifact.create.mockResolvedValue({
        id: "lesson_1",
        courseId: "course_1",
        sessionId: "session_1",
        nodeId: "node_1",
        status: "ready",
        version: 1,
        blocks: [],
      });

      await CourseService.ensureLessonForNode("node_1");

      expect(mockPrisma.lessonArtifact.create).toHaveBeenCalledWith({
        data: {
          nodeId: "node_1",
          courseId: "course_1",
          sessionId: "session_1",
          status: "ready",
          version: 1,
          blocks: expect.arrayContaining([
            expect.objectContaining({ section: "goal" }),
            expect.objectContaining({ section: "minimal_concept" }),
            expect.objectContaining({ section: "example" }),
            expect.objectContaining({ section: "interactive" }),
            expect.objectContaining({ section: "active_recall" }),
            expect.objectContaining({ section: "summary" }),
            expect.objectContaining({ section: "reference" }),
          ]),
        },
      });
    });
  });

  it("buildLessonSkeleton 保持七段课程结构顺序", () => {
    const blocks = buildLessonSkeleton({
      id: "node_1",
      title: "风险与收益",
      description: "理解风险和收益如何一起变化。",
      index: 0,
    });

    expect(blocks.map((block) => block.section)).toEqual([
      "goal",
      "minimal_concept",
      "example",
      "interactive",
      "active_recall",
      "summary",
      "reference",
    ]);
  });

  // 2.3.1 浏览器验收 P2：Course 标题归一化
  describe("extractCourseTitle", () => {
    it("剥离「我想学习…请先按…教我」教学指令，取主标题", () => {
      expect(
        extractCourseTitle(
          "我想学习积蓄规划入门：如何建立应急金和自动储蓄。请先按一小节一小节教我，不要讲太多。",
        ),
      ).toBe("积蓄规划入门");
    });

    it("无前缀的简洁主题保持不变", () => {
      expect(extractCourseTitle("JavaScript 闭包")).toBe("JavaScript 闭包");
      expect(extractCourseTitle("个人投资理财入门")).toBe("个人投资理财入门");
    });

    it("剥离「请教我学习」前缀", () => {
      expect(extractCourseTitle("请教我学习《个人投资理财入门》。")).toBe(
        "《个人投资理财入门》",
      );
    });

    it("过长标题截断到 ≤24 字", () => {
      const long = "这是一个非常非常非常非常非常非常非常非常非常长的课程主题标题需要被截断";
      const result = extractCourseTitle(long);
      expect(result.length).toBeLessThanOrEqual(24);
    });

    it("空字符串兜底返回原始输入", () => {
      expect(extractCourseTitle("")).toBe("");
    });
  });

  it("P2：findOrCreateCourse 用归一化标题（带教学指令的 prompt 取简洁主题）", async () => {
    mockPrisma.course.upsert.mockResolvedValue({ id: "c1", title: "积蓄规划入门" });
    await CourseService.findOrCreateCourse({
      userId: "u1",
      title: "我想学习积蓄规划入门：如何建立应急金和自动储蓄。请先按一小节一小节教我，不要讲太多。",
    });
    const call = mockPrisma.course.upsert.mock.calls[0][0];
    expect(call.create.title).toBe("积蓄规划入门");
    expect(call.create.normalizedTitle).toBe("积蓄规划入门");
  });
});
