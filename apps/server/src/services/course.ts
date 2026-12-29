import type { Prisma } from "@prisma/client";
import { prisma } from "@ai-teacher/db";
import type { LessonBlock } from "@ai-teacher/shared";

interface CourseClient {
  course: {
    upsert: (args: Prisma.CourseUpsertArgs) => Promise<unknown>;
  };
  lessonArtifact: {
    findUnique: (args: Prisma.LessonArtifactFindUniqueArgs) => Promise<unknown>;
    create: (args: Prisma.LessonArtifactCreateArgs) => Promise<unknown>;
  };
  node: {
    findUnique: (args: Prisma.NodeFindUniqueArgs) => Promise<unknown>;
  };
}

type RoadmapNodeForLesson = {
  id: string;
  title: string;
  description: string;
  index: number;
};

type RoadmapNodeWithCourse = RoadmapNodeForLesson & {
  roadmap: {
    session: {
      id: string;
      courseId: string;
    };
  };
};

function stableLessonBlockId(nodeId: string, section: string) {
  return `${nodeId}:${section}`;
}

function normalizeCourseTitle(title: string) {
  return title.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * 从用户原始 prompt 提取课程标题（2.3.1 浏览器验收 P2）。
 * 用户常输入「我想学习积蓄规划入门：如何建立应急金和自动储蓄。请先按一小节一小节教我，不要讲太多。」
 * 这类带教学指令的长 prompt。Course 标题应归一化为简洁主题（如「积蓄规划入门」），
 * 而不是直接用完整 prompt。原始需求已存在 session 首条消息，无需重复。
 *
 * 规则（按顺序应用）：
 * 1. 去除首尾空白与句末标点（。！？）
 * 2. 剥离常见教学指令前缀（我想学习 / 请教我学习 / 请先按...教我 / 帮我学 等）
 * 3. 若含冒号/破折号分隔，取主标题部分（冒号前）
 * 4. 剥离尾部教学指令（请X教我 / 不要讲太多 / 一小节一小节 等）
 * 5. 控制长度（≤24 字），过长截断到最近标点/空格
 */
export function extractCourseTitle(rawPrompt: string): string {
  let title = rawPrompt.trim().replace(/[。！？!?.]+$/g, "").trim();
  if (!title) return rawPrompt.trim();

  // 剥离教学指令前缀
  title = title.replace(
    /^(我想学(?:习|习|懂)?|请教我学(?:习|懂)?|帮我想学(?:习|懂)?|帮我学(?:习|懂)?|我要学(?:习|懂)?|想学(?:习|懂)?|请先按[^，。：、]*教我|请(?:先)?教我|带我学(?:习|懂)?)\s*/i,
    "",
  );
  // 取冒号/破折号前的主标题（「积蓄规划入门：如何建立应急金」→「积蓄规划入门」）
  title = title.split(/[：:——\-－]/)[0].trim();
  // 剥离尾部教学指令（「请先按一小节教我」「不要讲太多」等）
  title = title
    .replace(/[，,。].*$/g, "")
    .replace(/\s*(请|不要|尽量|最好).*$|的入门指南?$/, "")
    .trim();

  // 过长截断（≤24 字）
  if (title.length > 24) {
    const cut = title.slice(0, 24);
    const lastSep = Math.max(cut.lastIndexOf(" "), cut.lastIndexOf("，"));
    title = lastSep > 8 ? cut.slice(0, lastSep) : cut;
  }

  // 兜底：处理后人空则回退原始 prompt（去掉句末标点）
  return title.trim() || rawPrompt.trim().replace(/[。！？!?.]+$/g, "").trim();
}

export function buildLessonSkeleton(node: RoadmapNodeForLesson): LessonBlock[] {
  const lessonName = node.title.trim() || `第 ${node.index + 1} 节`;
  const concept = node.description.trim() || `理解「${lessonName}」的核心含义，并能用自己的话解释。`;

  return [
    {
      id: stableLessonBlockId(node.id, "goal"),
      section: "goal",
      title: "本节目标",
      content: `学完后，你能用一句话说明「${lessonName}」是什么，以及它解决什么问题。`,
    },
    {
      id: stableLessonBlockId(node.id, "minimal_concept"),
      section: "minimal_concept",
      title: "最小概念",
      content: concept,
    },
    {
      id: stableLessonBlockId(node.id, "example"),
      section: "example",
      title: "直觉例子",
      content: `先找一个你熟悉的场景，把「${lessonName}」看成其中一个具体动作或判断，再观察它为什么有用。`,
    },
    {
      id: stableLessonBlockId(node.id, "interactive"),
      section: "interactive",
      title: "互动练习",
      uiBlock: {
        type: "quiz",
        questions: [
          {
            question: `关于「${lessonName}」，下面哪种学习动作最有效？`,
            options: [
              "先用自己的话解释，再对照例子修正",
              "只记住名词，不检查能否迁移",
              "跳过练习，直接进入下一节",
            ],
            correctIndex: 0,
          },
        ],
      },
    },
    {
      id: stableLessonBlockId(node.id, "active_recall"),
      section: "active_recall",
      title: "主动回忆",
      content: `不看上面的内容，试着回答：如果给朋友解释「${lessonName}」，你会先说哪句话？`,
    },
    {
      id: stableLessonBlockId(node.id, "summary"),
      section: "summary",
      title: "今天的 win",
      content: `你已经建立了「${lessonName}」的第一版理解：知道它的目标、最小概念，并做过一次主动回忆。`,
    },
    {
      id: stableLessonBlockId(node.id, "reference"),
      section: "reference",
      title: "参考资料",
      content: "优先回看本课程的路线图节点、课堂互动卡片，以及你上传的项目内资料。",
    },
  ];
}

export class CourseService {
  static async findOrCreateCourse(
    input: { userId: string; title: string; sourceId?: string | null },
    client: CourseClient = prisma,
  ) {
    // 2.3.1 浏览器验收 P2：Course 标题归一化，剥离教学指令前缀，取简洁主题
    const normalizedTitle = extractCourseTitle(input.title);
    const sourceId = input.sourceId ?? null;
    const normalizedCourseTitle = normalizeCourseTitle(normalizedTitle);
    const sourceKey = sourceId ?? "";

    return client.course.upsert({
      where: {
        userId_normalizedTitle_sourceKey: {
          userId: input.userId,
          normalizedTitle: normalizedCourseTitle,
          sourceKey,
        },
      },
      update: {
        title: normalizedTitle,
        sourceId,
      },
      create: {
        userId: input.userId,
        title: normalizedTitle,
        normalizedTitle: normalizedCourseTitle,
        sourceId,
        sourceKey,
      },
    }) as Promise<Prisma.CourseGetPayload<Record<string, never>>>;
  }

  static async ensureLessonForNode(
    nodeId: string,
    client: CourseClient = prisma,
  ) {
    const existing = await client.lessonArtifact.findUnique({
      where: { nodeId },
    });

    if (existing) return existing as Prisma.LessonArtifactGetPayload<Record<string, never>>;

    const node = await client.node.findUnique({
      where: { id: nodeId },
      select: {
        id: true,
        title: true,
        description: true,
        index: true,
        roadmap: {
          select: {
            session: {
              select: {
                id: true,
                courseId: true,
              },
            },
          },
        },
      },
    });

    if (!node) {
      throw new Error("Node not found");
    }

    const nodeWithCourse = node as RoadmapNodeWithCourse;
    return client.lessonArtifact.create({
      data: {
        nodeId,
        courseId: nodeWithCourse.roadmap.session.courseId,
        sessionId: nodeWithCourse.roadmap.session.id,
        status: "ready",
        version: 1,
        blocks: buildLessonSkeleton(nodeWithCourse) as unknown as Prisma.InputJsonValue,
      },
    }) as Promise<Prisma.LessonArtifactGetPayload<Record<string, never>>>;
  }

  static async ensureCurrentLesson(sessionId: string) {
    const session = await prisma.session.findUnique({
      where: { id: sessionId },
      select: {
        roadmap: {
          select: {
            nodes: {
              orderBy: { index: "asc" },
              select: {
                id: true,
                status: true,
                masteryScore: true,
              },
            },
          },
        },
      },
    });

    if (!session) {
      throw new Error("Session not found");
    }

    const nodes = session.roadmap?.nodes ?? [];
    const currentNode =
      nodes.find((node) => node.status !== "mastered") ?? nodes.at(-1);

    if (!currentNode) {
      throw new Error("No roadmap node found");
    }

    return this.ensureLessonForNode(currentNode.id);
  }

  static async getCurrentLesson(sessionId: string) {
    return this.ensureCurrentLesson(sessionId);
  }
}
