import { test, expect } from "@playwright/test";

const LEARN_PATH = "/learn/seed-session-react-hooks";

test.describe("Chat — Message Flow", () => {
  test("should send message and receive AI response", async ({ page }) => {
    await page.goto(LEARN_PATH);

    const textarea = page.locator("textarea");
    await expect(textarea).toBeVisible();

    await textarea.fill("什么是useState？");

    const form = page.locator("form");
    await form.evaluate((el) => {
      el.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
    });

    await page.waitForSelector('[class*="rounded-xl"]', { timeout: 15000 });

    const messages = page.locator('[class*="rounded-xl"]');
    const count = await messages.count();
    expect(count).toBeGreaterThanOrEqual(2);

    const contextButton = page.getByRole("button", {
      name: "查看 Prompt 上下文",
    });
    await expect(contextButton).toBeVisible({ timeout: 15000 });
    await contextButton.click();

    const usageMeter = page.getByTestId("token-usage-meter");
    await expect(usageMeter).toBeVisible();
    await expect(usageMeter).toContainText("Prompt 上下文");
    await expect(usageMeter).toContainText("系统消息");
    await expect(usageMeter).toContainText("内置工具");
    await expect(usageMeter).toContainText("缓存命中率");
  });
});

test("空卡片终态清除临时内容，刷新后仍显示正文", async ({ page }) => {
  // 保留真实请求和落库，仅在浏览器收到的流中模拟未通过校验的卡片。
  await page.route("**/api/chat", async (route) => {
    const response = await route.fetch();
    const stream = await response.text();
    const done = stream.lastIndexOf("event: message");
    expect(done).toBeGreaterThan(0);
    expect(stream.slice(done)).toContain('"type":"done"');
    const events = [
      { type: "ui-stream-start", data: {} },
      { type: "ui-block-delta", data: { index: 0, block: { type: "text", content: "未通过校验的临时卡片" } } },
      { type: "ui-blocks", data: { uiBlocks: [] } },
    ].map(event => `event: message\ndata: ${JSON.stringify(event)}\n\n`).join("");
    await route.fulfill({ response, body: stream.slice(0, done) + events + stream.slice(done) });
  });
  await page.goto(LEARN_PATH);
  const replies = page.getByText("这是一个模拟回复。", { exact: true });
  await expect(page.locator("textarea")).toBeEnabled();
  const previous = await replies.count();
  await page.locator("textarea").fill("请解释状态更新");
  await page.locator("form").evaluate(form => form.dispatchEvent(
    new Event("submit", { bubbles: true, cancelable: true }),
  ));
  const check = async () => {
    await expect(replies).toHaveCount(previous + 1);
    await expect(replies.last()).toBeVisible();
    await expect(page.getByText("未通过校验的临时卡片")).toHaveCount(0);
  };
  await check();
  await page.reload();
  await check();
});
