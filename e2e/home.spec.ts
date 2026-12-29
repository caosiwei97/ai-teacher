import { test, expect } from "@playwright/test";

// 落地页（spec §5.3①，迭代 053② 重写 home.tsx 为落地页，替代纯重定向）

test.describe("Home Page — 落地页", () => {
  test("should show landing page with title and input", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByText("真正掌握，而不只是看过")).toBeVisible({ timeout: 10000 });
    // 落地页复用 ChatInput（textarea），含教学模式选择 + 文件上传
    await expect(page.locator("textarea")).toBeVisible({ timeout: 10000 });
  });

  test("should show suggested topic chips", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByText("AI 提示词工程").first()).toBeVisible({ timeout: 10000 });
  });

  test("should show three-stage closure", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByText("🌱 学习")).toBeVisible({ timeout: 10000 });
    await expect(page.getByText("🔁 复习")).toBeVisible();
    await expect(page.getByText("🔥 面试")).toBeVisible();
  });

  test("should keep the landing page usable with a mobile sidebar drawer", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/");
    await expect(page.getByText("真正掌握，而不只是看过")).toBeVisible({ timeout: 10000 });

    const headingBox = await page.getByText("真正掌握，而不只是看过").boundingBox();
    expect(headingBox?.y).toBeGreaterThanOrEqual(0);

    await expect(page.getByTestId("mobile-session-sidebar")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "打开侧栏" })).toBeVisible();

    const firstTopicCard = page.getByTestId("suggested-topic-card").first();
    const cardBox = await firstTopicCard.boundingBox();
    expect(cardBox?.height).toBeLessThanOrEqual(72);

    const hasHorizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(hasHorizontalOverflow).toBe(false);

    await page.getByRole("button", { name: "打开侧栏" }).click();
    await expect(page.getByTestId("mobile-session-sidebar")).toBeVisible();
    await expect(page.getByTestId("mobile-session-sidebar").getByText("学习中")).toBeVisible();

    await page
      .getByTestId("mobile-session-sidebar")
      .getByRole("button", { name: "收起侧栏" })
      .click();
    await expect(page.getByTestId("mobile-session-sidebar")).toHaveCount(0);
  });

  test("should navigate to learn page on topic submit", async ({ page }) => {
    test.setTimeout(60000);
    await page.goto("/");
    await expect(page.getByText("真正掌握，而不只是看过")).toBeVisible({ timeout: 10000 });

    // 新机制：发消息才建会话——输入消息发送 → POST /api/sessions 拿 id → 跳 /learn/:id
    const textarea = page.locator("textarea").first();
    await textarea.fill("测试学习主题");
    await textarea.press("Enter");

    await expect(page).toHaveURL(/\/learn\//, { timeout: 30000 });
  });

  test("should show error for non-existent session without topic state", async ({ page }) => {
    // 直接 goto 不存在 session（无 topic state）→ 显示「会话不存在」错误
    // 改造后落地页是唯一新建入口，带 id 路由找不到会话属异常（不再创建空占位）
    await page.goto("/learn/e2e-test-new-session-welcome");
    await expect(page.getByText("会话不存在")).toBeVisible({ timeout: 10000 });
  });
});

test.describe("Left Sidebar — 三分类（按 status）", () => {
  test("学习中/已完成分类始终展示（即使空）", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByText("真正掌握，而不只是看过")).toBeVisible({ timeout: 10000 });

    // 三分类容器始终存在（data-testid=session-group-{key}）
    await expect(page.getByTestId("session-group-diagnosing")).toBeVisible();
    await expect(page.getByTestId("session-group-active")).toBeVisible();
    await expect(page.getByTestId("session-group-completed")).toBeVisible();

    // 各分类标题文本可见
    const sidebar = page.locator(".bg-sidebar").first();
    await expect(sidebar.getByText("学习中")).toBeVisible();
    await expect(sidebar.getByText("已完成")).toBeVisible();

    // 空分类显示「暂无」占位
    await expect(sidebar.getByText("暂无").first()).toBeVisible();
  });
});
