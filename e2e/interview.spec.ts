import { test, expect } from "@playwright/test";
import { Prisma, PrismaClient } from "@prisma/client";

// 分类 S — 面试模式（迭代 052③，spec §4 / §9.2 Phase 3）
// 覆盖：面试入口（右栏 面试 tab）+ scoreAnswer 评分/难度调整 + finalizeInterview 评分卡/复盘
// "全程不讲解"为 prompt 行为，由 interview.test.ts 单测 + ② dev 真实 LLM 走查覆盖（mock 不便断言）

const REACT_HOOKS_SESSION = "seed-session-react-hooks";
const REVIEW_MULTI_SESSION = "seed-session-review-multi"; // 2 mastered，面试 mock 流程用（避免污染 react-hooks 共享会话）
const FINANCE_SESSION = "seed-session-finance-interview";
const FINANCE_COURSE = "seed-course-finance-interview";
const FINANCE_ROADMAP = "seed-roadmap-finance-interview";
const USER_ID = "seed-user-ai-teacher";
const TEST_DATABASE_URL =
  "postgresql://postgres:postgres@localhost:25432/ai_teacher_test";
const prisma = new PrismaClient({
  datasources: { db: { url: TEST_DATABASE_URL } },
});

function courseIdentity(title: string) {
  return {
    normalizedTitle: title.trim().replace(/\s+/g, " ").toLowerCase(),
    sourceKey: "",
  };
}

test.describe("Interview — 面试模式（分类 S）", () => {
  test.beforeEach(async ({ request }) => {
    await prisma.interviewResult.deleteMany({
      where: { sessionId: { in: [REVIEW_MULTI_SESSION, FINANCE_SESSION] } },
    });
    await prisma.session.update({
      where: { id: REVIEW_MULTI_SESSION },
      data: { activeMode: "learning" },
    });
    await request.post(`/api/llm?userId=${USER_ID}`, {
      data: {
        provider: "deepseek",
        apiKey: "sk-test-e2e-interview",
        defaultModel: "deepseek-v4-flash",
        label: "E2E Interview Config",
        isDefault: true,
      },
    });
  });

  test.afterAll(async () => {
    await prisma.$disconnect();
  });

  // 兜底恢复：UI 测试会 patch status=completed 解锁面试 Tab，超时时测试体内恢复不执行，
  // 用 afterEach 保证 seed 会话 status 复位，避免污染后续 spec（单 worker 串行）
  test.afterEach(async ({ request }) => {
    await request.patch(`/api/sessions/${REVIEW_MULTI_SESSION}`, { data: { status: "active" } }).catch(() => {});
    await request.patch(`/api/sessions/${FINANCE_SESSION}`, { data: { status: "active" } }).catch(() => {});
  });

  test("面试入口：顶部面试 Tab 可见 + 初始无结果", async ({ page, request }) => {
    await page.goto(`/learn/${REACT_HOOKS_SESSION}`);
    await page.waitForSelector("textarea");

    // 顶部面试 Tab（🔥）可见（spec §5.1 顶部 Tab 替代右栏 tab）
    await expect(page.locator("button", { hasText: "面试" })).toBeVisible();

    // 初始无面试结果
    const res = await request.get(
      `/api/sessions/${REACT_HOOKS_SESSION}/interview/result`,
    );
    const { result } = await res.json();
    expect(result).toBeNull();
  });

  test("面试结果接口返回 200 不崩溃", async ({ request }) => {
    const res = await request.get(
      `/api/sessions/${REACT_HOOKS_SESSION}/interview/result`,
    );
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body).toHaveProperty("result");
  });

  test("面试入口 /api/chat 请求不携带学习聊天历史", async ({ page, request }) => {
    // 解锁规则改为 status=completed（2.4.0）：点面试 Tab 前先置 completed
    await request.patch(`/api/sessions/${REVIEW_MULTI_SESSION}`, {
      data: { activeMode: "learning", status: "completed" },
    });
    await page.goto(`/learn/${REVIEW_MULTI_SESSION}`);
    await page.waitForSelector("textarea");

    const startChatPromise = page.waitForRequest(
      (r) => r.url().includes("/api/chat") && r.method() === "POST",
    );
    await page.getByTestId("mode-tabs").locator("button", { hasText: "面试" }).click();
    const startChatRequest = await startChatPromise;
    expect(startChatRequest.postDataJSON().messages).toEqual([
      { role: "user", content: "开始面试吧" },
    ]);
    await expect(
      page.getByText("这是一个模拟回复。", { exact: true }),
    ).toBeVisible({ timeout: 20000 });
  });

  test("理财面试不显示技术面试官文案，范围默认只含 mastered 节点", async ({
    page,
  }) => {
    await prisma.course.upsert({
      where: { id: FINANCE_COURSE },
      update: {
        userId: USER_ID,
        title: "个人投资理财入门",
        ...courseIdentity("个人投资理财入门"),
      },
      create: {
        id: FINANCE_COURSE,
        userId: USER_ID,
        title: "个人投资理财入门",
        ...courseIdentity("个人投资理财入门"),
      },
    });
    await prisma.session.upsert({
      where: { id: FINANCE_SESSION },
      update: {
        userId: USER_ID,
        courseId: FINANCE_COURSE,
        topic: "个人投资理财入门",
        // 解锁规则改为 status=completed（2.4.0）：面试 Tab 需 completed 才解锁
        status: "completed",
        activeMode: "learning",
      },
      create: {
        id: FINANCE_SESSION,
        userId: USER_ID,
        courseId: FINANCE_COURSE,
        topic: "个人投资理财入门",
        // 解锁规则改为 status=completed（2.4.0）：面试 Tab 需 completed 才解锁
        status: "completed",
        activeMode: "learning",
      },
    });
    const roadmap = await prisma.roadmap.upsert({
      where: { sessionId: FINANCE_SESSION },
      update: { id: FINANCE_ROADMAP, version: 1 },
      create: { id: FINANCE_ROADMAP, sessionId: FINANCE_SESSION, version: 1 },
    });
    await prisma.node.deleteMany({ where: { roadmapId: roadmap.id } });
    await prisma.node.createMany({
      data: [
        {
          id: "seed-node-finance-risk",
          roadmapId: roadmap.id,
          index: 0,
          title: "理解风险与收益",
          description: "解释股票、债券和现金类资产的收益风险差异。",
          status: "mastered",
          masteryScore: 88,
          reviewLog: Prisma.DbNull,
          masteredAt: new Date("2026-07-03T00:00:00.000Z"),
        },
        {
          id: "seed-node-finance-portfolio",
          roadmapId: roadmap.id,
          index: 1,
          title: "资产配置组合标准差",
          description: "用相关性理解组合波动率。",
          status: "in_progress",
          masteryScore: 20,
          reviewLog: Prisma.DbNull,
        },
      ],
    });
    await prisma.message.deleteMany({ where: { sessionId: FINANCE_SESSION } });

    await page.goto(`/learn/${FINANCE_SESSION}`);
    await page.waitForSelector("textarea");
    await expect(page.getByText("技术面试官")).not.toBeVisible();

    const startChatPromise = page.waitForRequest(
      (r) => r.url().includes("/api/chat") && r.method() === "POST",
    );
    await page.getByTestId("mode-tabs").locator("button", { hasText: "面试" }).click();
    await startChatPromise;
    await expect(page.getByText("技术面试官")).not.toBeVisible();

    await expect
      .poll(async () => {
        const result = await prisma.interviewResult.findFirst({
          where: { sessionId: FINANCE_SESSION, status: "in_progress" },
          orderBy: { createdAt: "desc" },
        });
        return result?.scopeNodeIds ?? [];
      }, { timeout: 10000 })
      .toEqual(["seed-node-finance-risk"]);
  });

  test("scoreAnswer 评分 + finalizeInterview 评分卡（mock LLM）", async ({ page, request }) => {
    test.setTimeout(60000);
    // 用 review-multi 会话（2 mastered）跑面试 mock 流程，避免污染 react-hooks 共享会话
    await request.patch(`/api/sessions/${REVIEW_MULTI_SESSION}`, {
      data: { activeMode: "interview" },
    });
    await page.goto(`/learn/${REVIEW_MULTI_SESSION}`);
    await page.waitForSelector("textarea");

    // [score-answer] → scoreAnswer tool call → InterviewResult 更新（questionLog + 难度）
    const textarea = page.locator("textarea");
    const scoreChatResponsePromise = page.waitForResponse(
      (r) => r.url().includes("/api/chat") && r.request().method() === "POST",
    );
    await textarea.fill("[score-answer]");
    await page.locator("form").evaluate((el) =>
      el.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    const scoreChatResponse = await scoreChatResponsePromise;
    expect(scoreChatResponse.ok()).toBeTruthy();
    expect(scoreChatResponse.request().postDataJSON().messages).toEqual([
      { role: "user", content: "[score-answer]" },
    ]);
    // 等工具调用后的默认回复（mock 守卫防循环）
    // 用 exact 文本避免左栏会话列表（topic 也含"模拟回复"）触发 strict mode 命中多个元素
    await expect(
      page.getByText("这是一个模拟回复。", { exact: true }),
    ).toBeVisible({ timeout: 20000 });
    await expect(
      page.getByRole("button", { name: "推荐回答" }),
    ).toBeEnabled({ timeout: 10000 });

    // 面试结果已更新：in_progress + questionLog 非空
    await expect
      .poll(async () => {
        const res = await request.get(
          `/api/sessions/${REVIEW_MULTI_SESSION}/interview/result`,
        );
        const { result } = await res.json();
        return (result?.questionLog ?? []).length;
      }, { timeout: 10000 })
      .toBeGreaterThanOrEqual(1);
    const res1 = await request.get(
      `/api/sessions/${REVIEW_MULTI_SESSION}/interview/result`,
    );
    const { result: r1 } = await res1.json();
    expect(r1.status).toBe("in_progress");
    expect((r1.questionLog ?? []).length).toBeGreaterThanOrEqual(1);

    // Phase 1：进行中右侧栏显示「待评分」（不显示 0/100）
    await expect(page.getByText("待评分")).toBeVisible({ timeout: 10000 });

    // Phase 1：「结束并复盘」按钮 → 显式结束事件（[finalize-interview] sentinel + worker 安全网）→ 评分卡
    const finalizeChatPromise = page.waitForRequest(
      (r) => r.url().includes("/api/chat") && r.method() === "POST",
    );
    await page.locator("button:has-text('结束并复盘')").click();
    const finalizeChatRequest = await finalizeChatPromise;
    expect(finalizeChatRequest.postDataJSON().messages).toEqual([
      { role: "user", content: "[finalize-interview]" },
    ]);
    // 评分卡渲染
    await expect(page.locator("text=面试评分卡")).toBeVisible({ timeout: 20000 });

    // 面试结果已 completed + totalScore
    const res2 = await request.get(
      `/api/sessions/${REVIEW_MULTI_SESSION}/interview/result`,
    );
    const { result: r2 } = await res2.json();
    expect(r2.status).toBe("completed");
    expect(r2.totalScore).toBeGreaterThanOrEqual(0);
    expect(r2.weakPoints.length).toBeGreaterThan(0);
    expect(r2.improvement).toBeTruthy();
  });

  // 2.3.1 面试 Q/A 配对 + scope 硬门控 + finalize 不再追问（浏览器验收 P1）
  test("scoreAnswer Q/A 一一对应无 placeholder + scope 硬门控 + finalize 后不再 in_progress", async ({
    page,
    request,
  }) => {
    test.setTimeout(60000);
    await request.patch(`/api/sessions/${REVIEW_MULTI_SESSION}`, {
      data: { activeMode: "interview" },
    });
    await page.goto(`/learn/${REVIEW_MULTI_SESSION}`);
    await page.waitForSelector("textarea");

    // 用 [score-answer-scoped] 出一道 scope 内题（nodeId=seed-node-review-a 在 REVIEW_MULTI 持久化 scope 内）
    const textarea = page.locator("textarea");
    const scoreChatPromise = page.waitForResponse(
      (r) => r.url().includes("/api/chat") && r.request().method() === "POST",
    );
    await textarea.fill("[score-answer-scoped]");
    await page.locator("form").evaluate((el) =>
      el.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    const scoreResponse = await scoreChatPromise;
    expect(scoreResponse.ok()).toBeTruthy();
    expect(await scoreResponse.finished()).toBeNull();

    // P1-2/P1-3 验收：questionLog[0] Q/A 一一对应，answer 非 placeholder，
    // scopeNodeIds 为持久化值，nodeId 在 scope 内 → 非 exploratory
    await expect
      .poll(async () => {
        const res = await request.get(
          `/api/sessions/${REVIEW_MULTI_SESSION}/interview/result`,
        );
        const { result } = await res.json();
        return (result?.questionLog ?? [])[0];
      }, { timeout: 15000 })
      .toBeTruthy();
    const res1 = await request.get(
      `/api/sessions/${REVIEW_MULTI_SESSION}/interview/result`,
    );
    const { result: r1 } = await res1.json();
    expect(r1.status).toBe("in_progress");
    const entry = r1.questionLog[0];
    expect(entry).toBeTruthy();
    expect(entry.question).toBe("复习节点 A 的核心要点是什么？");
    expect(entry.answer).toBe("候选人回答了 A 的核心定义与应用场景");
    expect(entry.answer).not.toMatch(/暂无回答|待作答/);
    expect(entry.scopeNodeIds).toEqual(["seed-node-review-a", "seed-node-review-b"]);
    expect(entry.exploratory).toBe(false);

    // finalize：点击「结束并复盘」→ P1-4 scoreAnswer 工具已从工具集移除，不会再生成追问
    // 同一会话可能保留上一场的评分卡，按本次请求和新增卡片判断复盘完成。
    const cards = page.getByText("面试评分卡", { exact: true });
    const previousCount = await cards.count();
    const finalizeChatPromise = page.waitForResponse(
      (r) => r.url().endsWith("/api/chat") && r.request().method() === "POST",
    );
    await page.locator("button:has-text('结束并复盘')").click();
    const response = await finalizeChatPromise;
    expect(response.ok()).toBeTruthy();
    expect(response.request().postDataJSON().messages).toEqual([
      { role: "user", content: "[finalize-interview]" },
    ]);
    expect(await response.finished()).toBeNull();
    await expect(cards).toHaveCount(previousCount + 1);
    await expect(cards.last()).toBeVisible();

    // P1-4 验收：finalize 后 status=completed（不再 in_progress），评分基于真实答案（非 exploratory 进主评分）
    const res2 = await request.get(
      `/api/sessions/${REVIEW_MULTI_SESSION}/interview/result`,
    );
    const { result: r2 } = await res2.json();
    expect(r2.status).toBe("completed");
    expect(r2.totalScore).toBe(85); // 唯一非 exploratory 题 score=85
  });
});
