import { Prisma, PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const TOPIC = "React Hooks 原理与使用";
const USER_ID = "seed-user-ai-teacher";
const SESSION_ID = "seed-session-react-hooks";
const ROADMAP_ID = "seed-roadmap-react-hooks";
const COURSE_ID = "seed-course-react-hooks";
const PDF_SOURCE_ID = "seed-source-react-hooks-pdf";
const MARKDOWN_SOURCE_ID = "seed-source-react-hooks-markdown";
const BASE_TIME = new Date("2026-05-08T09:00:00.000Z");

function courseIdentity(title: string, sourceId?: string | null) {
  return {
    normalizedTitle: title.trim().replace(/\s+/g, " ").toLowerCase(),
    sourceKey: sourceId ?? "",
  };
}

const roadmapNodes = [
  {
    id: "seed-node-use-state",
    title: "理解 useState：组件状态从哪里来",
    description:
      "掌握 useState 的基本签名、初始值设置、函数式更新，以及状态更新为什么会触发重新渲染。",
    status: "mastered",
    masteryScore: 88,
    reviewLog: {
      latestAssessment: "能够正确解释批量更新与函数式 setState 的使用场景。",
      nextStep: "将状态拆分为更小的原子状态，减少不必要的重渲染。",
    },
    masteredAt: new Date("2026-05-08T09:05:00.000Z"),
  },
  {
    id: "seed-node-use-effect",
    title: "理解 useEffect：副作用、依赖与清理",
    description:
      "学习 useEffect 的执行时机、依赖数组的含义、闭包陷阱，以及如何编写正确的清理逻辑。",
    status: "in_progress",
    masteryScore: 52,
    reviewLog: {
      currentFocus: "区分首次执行、依赖变更执行和卸载时清理。",
      blocker: "对依赖数组遗漏导致的陈旧闭包还不够敏感。",
    },
    masteredAt: null,
  },
  {
    id: "seed-node-use-context",
    title: "理解 useContext：跨层级共享状态",
    description:
      "理解 Context Provider 与 Consumer 的关系，掌握 useContext 读取共享数据的方式，并了解何时不适合用 Context。",
    status: "not_started",
    masteryScore: 0,
    reviewLog: null,
    masteredAt: null,
  },
  {
    id: "seed-node-use-memo-callback",
    title: "理解 useMemo / useCallback：性能优化不是越多越好",
    description:
      "学习 useMemo 与 useCallback 的适用场景，理解引用稳定性、记忆化成本，以及如何避免过度优化。",
    status: "not_started",
    masteryScore: 0,
    reviewLog: null,
    masteredAt: null,
  },
  {
    id: "seed-node-custom-hooks",
    title: "编写自定义 Hooks：抽离可复用的状态逻辑",
    description:
      "将 useState、useEffect、useContext 等组合成自定义 Hooks，形成更清晰、可复用、可测试的业务抽象。",
    status: "not_started",
    masteryScore: 0,
    reviewLog: null,
    masteredAt: null,
  },
];

const messages = [
  {
    id: "seed-message-system-react-hooks",
    role: "system",
    type: "system",
    content:
      "你是一位擅长苏格拉底式提问的 React 导师，需要围绕 React Hooks 原理与使用，引导学习者自己推导结论。",
    metadata: {
      topic: TOPIC,
      teachingMode: "socratic",
    },
    createdAt: new Date(BASE_TIME.getTime()),
  },
  {
    id: "seed-message-tutor-greeting",
    role: "tutor",
    type: "text",
    content:
      "你好，我们今天会从 React Hooks 的设计动机讲起。你可以先说说你对 useState 和 useEffect 的区别有哪些初步理解吗？",
    metadata: {
      nodeId: "seed-node-use-state",
      intent: "greeting",
    },
    createdAt: new Date(BASE_TIME.getTime() + 60_000),
  },
  {
    id: "seed-message-learner-response",
    role: "learner",
    type: "text",
    content:
      "我知道 useState 是用来保存组件内部状态的，useEffect 好像是处理副作用，但我还不太清楚依赖数组为什么会影响执行时机。",
    metadata: {
      confidence: "medium",
      currentQuestion: "依赖数组与执行时机的关系",
    },
    createdAt: new Date(BASE_TIME.getTime() + 120_000),
  },
  {
    id: "seed-message-tutor-follow-up",
    role: "tutor",
    type: "quiz",
    content:
      "如果一个 effect 中访问了 props.userId，但依赖数组写成 []，你觉得会发生什么问题？请先尝试自己推理。",
    metadata: {
      nodeId: "seed-node-use-effect",
      questionType: "open-ended",
    },
    createdAt: new Date(BASE_TIME.getTime() + 180_000),
  },
];

async function main() {
  const user = await prisma.user.upsert({
    where: { id: USER_ID },
    update: {
      name: "AI Teacher 测试用户",
    },
    create: {
      id: USER_ID,
      name: "AI Teacher 测试用户",
    },
  });

  await prisma.learnerProfile.upsert({
    where: { userId: user.id },
    update: {
      learningStyle: {
        preference: "concept-first",
        pace: "interactive",
      },
      strengths: ["JavaScript 基础较扎实", "愿意主动总结"],
      weaknesses: ["对副作用执行时机理解不稳定", "性能优化经验较少"],
      misconceptionPatterns: [
        "容易把 useEffect 当成生命周期函数的简单替代",
        "认为 useMemo 一定能提升性能",
      ],
      sessionsSummary: {
        totalSessions: 1,
        activeTopic: TOPIC,
      },
    },
    create: {
      id: "seed-learner-profile-ai-teacher",
      userId: user.id,
      learningStyle: {
        preference: "concept-first",
        pace: "interactive",
      },
      strengths: ["JavaScript 基础较扎实", "愿意主动总结"],
      weaknesses: ["对副作用执行时机理解不稳定", "性能优化经验较少"],
      misconceptionPatterns: [
        "容易把 useEffect 当成生命周期函数的简单替代",
        "认为 useMemo 一定能提升性能",
      ],
      sessionsSummary: {
        totalSessions: 1,
        activeTopic: TOPIC,
      },
    },
  });

  await Promise.all([
    prisma.source.upsert({
      where: { id: PDF_SOURCE_ID },
      update: {
        userId: user.id,
        title: "React Hooks 原理详解（PDF）",
        type: "pdf",
        content:
          "React Hooks PDF 摘要：从函数组件状态管理、闭包问题，到副作用与性能优化策略的系统讲解。",
        fileUrl: "https://example.com/files/react-hooks-guide.pdf",
        checksum: "seed-checksum-react-hooks-pdf-v1",
      },
      create: {
        id: PDF_SOURCE_ID,
        userId: user.id,
        title: "React Hooks 原理详解（PDF）",
        type: "pdf",
        content:
          "React Hooks PDF 摘要：从函数组件状态管理、闭包问题，到副作用与性能优化策略的系统讲解。",
        fileUrl: "https://example.com/files/react-hooks-guide.pdf",
        checksum: "seed-checksum-react-hooks-pdf-v1",
      },
    }),
    prisma.source.upsert({
      where: { id: MARKDOWN_SOURCE_ID },
      update: {
        userId: user.id,
        title: "react-hooks-learning-notes.md",
        type: "markdown",
        content: `# React Hooks 学习笔记

## 为什么需要 Hooks
- 让函数组件也能管理状态和副作用
- 更容易复用状态逻辑

## 核心 Hooks
1. useState
2. useEffect
3. useContext
4. useMemo / useCallback
5. 自定义 Hooks
`,
        fileUrl: "https://example.com/files/react-hooks-learning-notes.md",
        checksum: "seed-checksum-react-hooks-markdown-v1",
      },
      create: {
        id: MARKDOWN_SOURCE_ID,
        userId: user.id,
        title: "react-hooks-learning-notes.md",
        type: "markdown",
        content: `# React Hooks 学习笔记

## 为什么需要 Hooks
- 让函数组件也能管理状态和副作用
- 更容易复用状态逻辑

## 核心 Hooks
1. useState
2. useEffect
3. useContext
4. useMemo / useCallback
5. 自定义 Hooks
`,
        fileUrl: "https://example.com/files/react-hooks-learning-notes.md",
        checksum: "seed-checksum-react-hooks-markdown-v1",
      },
    }),
  ]);

  const course = await prisma.course.upsert({
    where: { id: COURSE_ID },
    update: {
      userId: user.id,
      title: TOPIC,
      ...courseIdentity(TOPIC, PDF_SOURCE_ID),
      sourceId: PDF_SOURCE_ID,
    },
    create: {
      id: COURSE_ID,
      userId: user.id,
      title: TOPIC,
      ...courseIdentity(TOPIC, PDF_SOURCE_ID),
      sourceId: PDF_SOURCE_ID,
    },
  });

  const session = await prisma.session.upsert({
    where: { id: SESSION_ID },
    update: {
      userId: user.id,
      courseId: course.id,
      topic: TOPIC,
      sourceId: PDF_SOURCE_ID,
      status: "active",
    },
    create: {
      id: SESSION_ID,
      userId: user.id,
      courseId: course.id,
      topic: TOPIC,
      sourceId: PDF_SOURCE_ID,
      status: "active",
    },
  });

  const roadmap = await prisma.roadmap.upsert({
    where: { sessionId: session.id },
    update: {
      version: 1,
    },
    create: {
      id: ROADMAP_ID,
      sessionId: session.id,
      version: 1,
    },
  });

  await prisma.node.deleteMany({
    where: { roadmapId: roadmap.id },
  });

  await prisma.node.createMany({
    data: roadmapNodes.map((node, index) => ({
      id: node.id,
      roadmapId: roadmap.id,
      index,
      title: node.title,
      description: node.description,
      status: node.status,
      masteryScore: node.masteryScore,
      reviewLog: node.reviewLog ?? Prisma.DbNull,
      masteredAt: node.masteredAt,
    })),
  });

  await prisma.lessonArtifact.upsert({
    where: { nodeId: roadmapNodes[1].id },
    update: {
      courseId: course.id,
      sessionId: session.id,
      status: "ready",
      version: 1,
      blocks: [
        {
          id: "seed-node-use-effect:goal",
          section: "goal",
          title: "本节目标",
          content: "刷新页面后仍能看到这节持久化课程：理解 useEffect 的副作用、依赖与清理。",
        },
        {
          id: "seed-node-use-effect:minimal_concept",
          section: "minimal_concept",
          title: "最小概念",
          content: "useEffect 用来把组件渲染之外的副作用同步到外部世界，依赖数组决定何时重新同步。",
        },
        {
          id: "seed-node-use-effect:example",
          section: "example",
          title: "直觉例子",
          content: "订阅事件时，effect 负责订阅，清理函数负责取消订阅。",
        },
        {
          id: "seed-node-use-effect:interactive",
          section: "interactive",
          title: "互动练习",
          uiBlock: {
            type: "quiz",
            questions: [
              {
                question: "useEffect 的清理函数最适合处理什么？",
                options: ["取消订阅或清理定时器", "修改组件名称", "替换 CSS 文件"],
                correctIndex: 0,
              },
            ],
          },
        },
        {
          id: "seed-node-use-effect:active_recall",
          section: "active_recall",
          title: "主动回忆",
          content: "不看上文，说说依赖数组为什么会影响 effect 的执行。",
        },
        {
          id: "seed-node-use-effect:summary",
          section: "summary",
          title: "今天的 win",
          content: "你已经抓住了 useEffect 的主线：同步副作用，并在需要时清理。",
        },
        {
          id: "seed-node-use-effect:reference",
          section: "reference",
          title: "参考资料",
          content: "回看 React Hooks PDF 和本课程路线图中的 useEffect 节点。",
        },
      ],
    },
    create: {
      courseId: course.id,
      sessionId: session.id,
      nodeId: roadmapNodes[1].id,
      status: "ready",
      version: 1,
      blocks: [
        {
          id: "seed-node-use-effect:goal",
          section: "goal",
          title: "本节目标",
          content: "刷新页面后仍能看到这节持久化课程：理解 useEffect 的副作用、依赖与清理。",
        },
        {
          id: "seed-node-use-effect:minimal_concept",
          section: "minimal_concept",
          title: "最小概念",
          content: "useEffect 用来把组件渲染之外的副作用同步到外部世界，依赖数组决定何时重新同步。",
        },
        {
          id: "seed-node-use-effect:example",
          section: "example",
          title: "直觉例子",
          content: "订阅事件时，effect 负责订阅，清理函数负责取消订阅。",
        },
        {
          id: "seed-node-use-effect:interactive",
          section: "interactive",
          title: "互动练习",
          uiBlock: {
            type: "quiz",
            questions: [
              {
                question: "useEffect 的清理函数最适合处理什么？",
                options: ["取消订阅或清理定时器", "修改组件名称", "替换 CSS 文件"],
                correctIndex: 0,
              },
            ],
          },
        },
        {
          id: "seed-node-use-effect:active_recall",
          section: "active_recall",
          title: "主动回忆",
          content: "不看上文，说说依赖数组为什么会影响 effect 的执行。",
        },
        {
          id: "seed-node-use-effect:summary",
          section: "summary",
          title: "今天的 win",
          content: "你已经抓住了 useEffect 的主线：同步副作用，并在需要时清理。",
        },
        {
          id: "seed-node-use-effect:reference",
          section: "reference",
          title: "参考资料",
          content: "回看 React Hooks PDF 和本课程路线图中的 useEffect 节点。",
        },
      ],
    },
  });

  await prisma.message.deleteMany({
    where: { sessionId: session.id },
  });

  await prisma.message.createMany({
    data: messages.map((message) => ({
      id: message.id,
      sessionId: session.id,
      role: message.role,
      type: message.type,
      content: message.content,
      metadata: message.metadata,
      createdAt: message.createdAt,
    })),
  });

  // 迭代 051③：复习多节点 seed 会话（2 个 mastered 节点，均到期，用于 E2E ≥2 交错场景）
  const REVIEW_MULTI_SESSION_ID = "seed-session-review-multi";
  const REVIEW_MULTI_ROADMAP_ID = "seed-roadmap-review-multi";
  const REVIEW_MULTI_COURSE_ID = "seed-course-review-multi";
  const reviewMultiNodes = [
    {
      id: "seed-node-review-a",
      title: "变量提升与暂时性死区",
      description: "let/const 的 TDZ 与 var 提升的区别",
      status: "mastered",
      masteryScore: 85,
    },
    {
      id: "seed-node-review-b",
      title: "this 绑定规则",
      description: "默认/隐式/显式/new 绑定与优先级",
      status: "mastered",
      masteryScore: 82,
    },
  ];
  const reviewMultiCourse = await prisma.course.upsert({
    where: { id: REVIEW_MULTI_COURSE_ID },
    update: { userId: user.id, title: "JS 基础复习", ...courseIdentity("JS 基础复习") },
    create: {
      id: REVIEW_MULTI_COURSE_ID,
      userId: user.id,
      title: "JS 基础复习",
      ...courseIdentity("JS 基础复习"),
    },
  });
  const reviewMultiSession = await prisma.session.upsert({
    where: { id: REVIEW_MULTI_SESSION_ID },
    update: { userId: user.id, courseId: reviewMultiCourse.id, topic: "JS 基础复习", status: "active" },
    create: {
      id: REVIEW_MULTI_SESSION_ID,
      userId: user.id,
      courseId: reviewMultiCourse.id,
      topic: "JS 基础复习",
      status: "active",
    },
  });
  const reviewMultiRoadmap = await prisma.roadmap.upsert({
    where: { sessionId: reviewMultiSession.id },
    update: { version: 1 },
    create: { id: REVIEW_MULTI_ROADMAP_ID, sessionId: reviewMultiSession.id, version: 1 },
  });
  await prisma.node.deleteMany({ where: { roadmapId: reviewMultiRoadmap.id } });
  await prisma.node.createMany({
    data: reviewMultiNodes.map((node, index) => ({
      id: node.id,
      roadmapId: reviewMultiRoadmap.id,
      index,
      title: node.title,
      description: node.description,
      status: node.status,
      masteryScore: node.masteryScore,
      reviewLog: Prisma.DbNull,
      masteredAt: BASE_TIME,
    })),
  });
  await prisma.message.deleteMany({ where: { sessionId: reviewMultiSession.id } });

  // Phase 1 remediation：已掌握但未到期的复习入口场景。
  // 用于验证点击复习不会创建空 scope 的 active attempt，也不会进入复习聊天。
  const REVIEW_NO_DUE_SESSION_ID = "seed-session-review-no-due";
  const REVIEW_NO_DUE_ROADMAP_ID = "seed-roadmap-review-no-due";
  const REVIEW_NO_DUE_COURSE_ID = "seed-course-review-no-due";
  const reviewNoDueCourse = await prisma.course.upsert({
    where: { id: REVIEW_NO_DUE_COURSE_ID },
    update: { userId: user.id, title: "JS 未到期复习", ...courseIdentity("JS 未到期复习") },
    create: {
      id: REVIEW_NO_DUE_COURSE_ID,
      userId: user.id,
      title: "JS 未到期复习",
      ...courseIdentity("JS 未到期复习"),
    },
  });
  const reviewNoDueSession = await prisma.session.upsert({
    where: { id: REVIEW_NO_DUE_SESSION_ID },
    update: {
      userId: user.id,
      courseId: reviewNoDueCourse.id,
      topic: "JS 未到期复习",
      status: "active",
      activeMode: "learning",
    },
    create: {
      id: REVIEW_NO_DUE_SESSION_ID,
      userId: user.id,
      courseId: reviewNoDueCourse.id,
      topic: "JS 未到期复习",
      status: "active",
      activeMode: "learning",
    },
  });
  const reviewNoDueRoadmap = await prisma.roadmap.upsert({
    where: { sessionId: reviewNoDueSession.id },
    update: { version: 1 },
    create: {
      id: REVIEW_NO_DUE_ROADMAP_ID,
      sessionId: reviewNoDueSession.id,
      version: 1,
    },
  });
  await prisma.node.deleteMany({ where: { roadmapId: reviewNoDueRoadmap.id } });
  await prisma.node.create({
    data: {
      id: "seed-node-review-no-due",
      roadmapId: reviewNoDueRoadmap.id,
      index: 0,
      title: "闭包变量捕获",
      description: "理解闭包如何持有词法环境。",
      status: "mastered",
      masteryScore: 86,
      reviewLog: Prisma.DbNull,
      masteredAt: BASE_TIME,
      lastReviewedAt: BASE_TIME,
      nextReviewAt: new Date("2099-01-01T00:00:00.000Z"),
      reviewInterval: 8,
      memoryStrength: 1.0,
    },
  });
  await prisma.message.deleteMany({
    where: { sessionId: reviewNoDueSession.id },
  });

  console.log("Seed completed successfully.");
  console.log(`User: ${user.id}`);
  console.log(`Sources: ${PDF_SOURCE_ID}, ${MARKDOWN_SOURCE_ID}`);
  console.log(`Session: ${session.id}`);
  console.log(`Roadmap nodes: ${roadmapNodes.length}`);
  console.log(`Messages: ${messages.length}`);
}

main()
  .catch((error) => {
    console.error("Seed failed.", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
