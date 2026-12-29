import { test, expect } from "@playwright/test";
import { PrismaClient } from "@prisma/client";

// 分类 Q — 互动教学产物（结构化 A2UI 渲染）
// mock LLM 检测消息含 [render-interactive] → 返回 renderUI(interactive) tool call →
// agent loop 执行 renderUI → SSE ui-blocks → 前端 React 结构化渲染 → 点选项断言即时反馈

const USER_ID = "seed-user-ai-teacher";
const TEST_DATABASE_URL =
  "postgresql://postgres:postgres@localhost:25432/ai_teacher_test";
const prisma = new PrismaClient({
  datasources: { db: { url: TEST_DATABASE_URL } },
});

test.describe("Interactive Lesson — 结构化 A2UI 渲染（分类 Q）", () => {
  test.beforeEach(async ({ request }) => {
    await request.post(`/api/llm?userId=${USER_ID}`, {
      data: {
        provider: "deepseek",
        apiKey: "sk-test-e2e-interactive",
        defaultModel: "deepseek-v4-flash",
        label: "E2E Interactive Config",
        isDefault: true,
      },
    });
  });

  test.afterAll(async () => {
    await prisma.node.update({
      where: { id: "seed-node-use-state" },
      data: { status: "mastered", masteryScore: 88 },
    });
    await prisma.node.update({
      where: { id: "seed-node-use-effect" },
      data: { status: "in_progress", masteryScore: 52 },
    });
    await prisma.$disconnect();
  });

  test("interactive block 结构化渲染可交互（点选项断言即时反馈与提交续接）", async ({
    page,
  }) => {
    test.setTimeout(60000);
    await prisma.node.update({
      where: { id: "seed-node-use-state" },
      data: { status: "in_progress", masteryScore: 70 },
    });
    await prisma.node.update({
      where: { id: "seed-node-use-effect" },
      data: { status: "not_started", masteryScore: 52 },
    });

    await page.goto("/learn/seed-session-react-hooks");
    await page.waitForSelector("textarea");

    const textarea = page.locator("textarea");
    await textarea.fill("[render-interactive]");
    await page.locator("form").evaluate((el) =>
      el.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );

    // 结构化卡片渲染完成
    await expect(page.getByTestId("interactive-lesson-card")).toBeVisible({ timeout: 20000 });
    await expect(page.getByText("互动体验小测")).toBeVisible();
    await expect(page.getByText("等待作答")).toBeVisible();

    // 动手感受：滑块可交互
    await expect(page.getByTestId("interactive-explore-0")).toBeVisible({ timeout: 20000 });
    const slider = page.locator('input[type="range"]');
    await expect(slider).toBeVisible();

    // 自测：点正确选项 → 断言即时反馈
    await page.getByTestId("interactive-option-a").click();
    await expect(page.getByTestId("interactive-quiz-feedback")).toBeVisible({ timeout: 10000 });
    await expect(page.getByText("答对了")).toBeVisible();
    // Phase 1：选答后进入 answered_pending_submit，不再显示「等待作答」
    await expect(page.getByText("等待作答")).not.toBeVisible();

    // 点「完成自测」→ 断言提交态
    await page.getByTestId("interactive-complete-button").click();
    await expect(page.getByTestId("interactive-submit-status")).toBeVisible({ timeout: 10000 });
    // Phase 1：submitted 后单一「已提交」标签，无重复「自测已提交」、无 loading
    await expect(page.getByText("自测已提交")).not.toBeVisible();

    // 互动课提交后应自动触发下一轮，而不是停在卡片处
    await expect(page.getByText("收到你的互动结果，我们继续往下看下一步判断。")).toBeVisible({ timeout: 30000 });

    // Phase 1：历史节点互动卡进入显式 locked 状态，而不是仅靠 UI 派生禁用
    await prisma.node.update({
      where: { id: "seed-node-use-state" },
      data: { status: "mastered", masteryScore: 90 },
    });
    await prisma.node.update({
      where: { id: "seed-node-use-effect" },
      data: { status: "in_progress", masteryScore: 52 },
    });
    await page.reload();
    await page.waitForSelector("textarea");
    await expect(page.getByTestId("interactive-lesson-card")).toBeVisible({ timeout: 20000 });
    await expect(page.getByText("历史练习，仅供回看")).toBeVisible();
    await expect(page.getByText("已锁定")).toBeVisible();
    await expect(page.getByTestId("interactive-option-a")).toBeDisabled();
  });
});
