import { test, expect } from "@playwright/test";

// 分类 T — 模式切换与解锁（迭代 053③ + 2.4.0 调整：解锁条件改为 status=completed）
// 覆盖：三模式顶部 Tab + Tab 切换 URL 不变（状态变化非跳转）+ 解锁两态（已完成/未完成）+ 响应式

const REACT_HOOKS_SESSION = "seed-session-react-hooks"; // seed 状态 active（未完成）

test.describe("Mode Switch — 模式切换与解锁（分类 T）", () => {
  // 兜底恢复：解锁测试会 patch status=completed，超时时 finally 不执行，
  // 用 afterEach 保证 seed 会话 status 复位，避免污染后续 spec（单 worker 串行）
  test.afterEach(async ({ request }) => {
    await request.patch(`/api/sessions/${REACT_HOOKS_SESSION}`, { data: { status: "active" } }).catch(() => {});
  });

  test("三模式顶部 Tab 可见", async ({ page }) => {
    await page.goto(`/learn/${REACT_HOOKS_SESSION}`);
    await page.waitForSelector("textarea");

    const tabs = page.getByTestId("mode-tabs");
    await expect(tabs.locator("button", { hasText: "学习" })).toBeVisible();
    await expect(tabs.locator("button", { hasText: "复习" })).toBeVisible();
    await expect(tabs.locator("button", { hasText: "面试" })).toBeVisible();
  });

  test("Tab 切换是状态变化：URL 不变 + 右栏切换", async ({ page, request }) => {
    test.setTimeout(60000);
    // 临时把 seed 会话置为 completed 以解锁复习 Tab，用例结束恢复 active
    await request.patch(`/api/sessions/${REACT_HOOKS_SESSION}`, { data: { status: "completed" } });
    try {
      await page.goto(`/learn/${REACT_HOOKS_SESSION}`);
      await page.waitForSelector("textarea");

      const urlBefore = page.url();

      // 点复习 Tab（status=completed 解锁）→ 触发复习模式
      await page.getByTestId("mode-tabs").locator("button", { hasText: "复习" }).click();

      // URL 不变（状态变化非跳转）
      await expect(page).toHaveURL(urlBefore);

      // 右栏切换到复习清单
      await expect(page.locator("text=今日复习")).toBeVisible({ timeout: 10000 });
    } finally {
      await request.patch(`/api/sessions/${REACT_HOOKS_SESSION}`, { data: { status: "active" } });
    }
  });

  test("解锁：status=completed 时复习/面试 Tab 解锁", async ({ page, request }) => {
    // 临时置 completed 验证解锁，结束恢复
    await request.patch(`/api/sessions/${REACT_HOOKS_SESSION}`, { data: { status: "completed" } });
    try {
      await page.goto(`/learn/${REACT_HOOKS_SESSION}`);
      await page.waitForSelector("textarea");

      const tabs = page.getByTestId("mode-tabs");
      await expect(tabs.locator("button", { hasText: "复习" })).not.toBeDisabled();
      await expect(tabs.locator("button", { hasText: "面试" })).not.toBeDisabled();
    } finally {
      await request.patch(`/api/sessions/${REACT_HOOKS_SESSION}`, { data: { status: "active" } });
    }
  });

  test("灰锁：status 非 completed 时复习/面试 Tab 锁定", async ({ page, request }) => {
    // seed 会话 status=active（未完成）→ 复习/面试灰锁
    await page.goto(`/learn/${REACT_HOOKS_SESSION}`);
    await page.waitForSelector("textarea");

    const tabs = page.getByTestId("mode-tabs");
    await expect(tabs.locator("button", { hasText: "复习" })).toBeDisabled();
    await expect(tabs.locator("button", { hasText: "面试" })).toBeDisabled();
  });

  test("响应式：lg(1280) 顶部 Tab + 输入区可见", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`/learn/${REACT_HOOKS_SESSION}`);
    await page.waitForSelector("textarea");

    await expect(page.getByTestId("mode-tabs")).toBeVisible();
    await expect(page.locator("textarea")).toBeVisible();
  });

  test("响应式：<lg(900) 右栏隐藏", async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 800 });
    await page.goto(`/learn/${REACT_HOOKS_SESSION}`);
    await page.waitForSelector("textarea");

    // 右栏 hidden lg:block → <lg 不可见（学习路线在右栏 roadmap panel）
    await expect(page.locator("text=学习路线")).not.toBeVisible();
  });
});
