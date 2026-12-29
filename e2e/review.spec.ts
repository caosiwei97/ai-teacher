import { test, expect } from "@playwright/test";
import { PrismaClient } from "@prisma/client";

const TEST_DATABASE_URL =
  "postgresql://postgres:postgres@localhost:25432/ai_teacher_test";
const prisma = new PrismaClient({
  datasources: { db: { url: TEST_DATABASE_URL } },
});

// 分类 R — 复习模式（迭代 051③，spec §3 / §9.2 Phase 2）
// 覆盖：今日到期清单 + 提交结果更新记忆强度（API）+ 抽认卡翻面/自评（UI）+ 单点/≥2 交错两场景

const REACT_HOOKS_SESSION = "seed-session-react-hooks"; // 1 mastered（单点场景）
const REVIEW_MULTI_SESSION = "seed-session-review-multi"; // 2 mastered（≥2 交错场景）
const REVIEW_NO_DUE_SESSION = "seed-session-review-no-due"; // mastered>0 但无到期项
const USER_ID = "seed-user-ai-teacher";

test.describe("Review — 复习模式（分类 R）", () => {
  test.beforeEach(async ({ request }) => {
    await request.post(`/api/llm?userId=${USER_ID}`, {
      data: {
        provider: "deepseek",
        apiKey: "sk-test-e2e-review",
        defaultModel: "deepseek-v4-flash",
        label: "E2E Review Config",
        isDefault: true,
      },
    });
  });

  // 兜底恢复：UI 测试会 patch status=completed 解锁复习 Tab，超时时测试体内恢复不执行，
  // 用 afterEach 保证 seed 会话 status 复位，避免污染后续 spec（单 worker 串行）
  test.afterEach(async ({ request }) => {
    await request.patch(`/api/sessions/${REACT_HOOKS_SESSION}`, { data: { status: "active" } }).catch(() => {});
    await request.patch(`/api/sessions/${REVIEW_NO_DUE_SESSION}`, { data: { status: "active" } }).catch(() => {});
  });

  test("多节点到期清单：≥2 mastered 返回多项（交错场景）", async ({ request }) => {
    const res = await request.get(
      `/api/sessions/${REVIEW_MULTI_SESSION}/review/due`,
    );
    expect(res.ok()).toBeTruthy();
    const { dueNodes } = await res.json();
    expect(dueNodes.length).toBe(2);
    expect(dueNodes.every((n: { isOverdue: boolean }) => n.isOverdue)).toBeTruthy();
  });

  test("answer 拒绝 out-of-scope node，且不更新 Node", async ({ request }) => {
    const startRes = await request.post(
      `/api/sessions/${REACT_HOOKS_SESSION}/review/start`,
    );
    expect(startRes.ok()).toBeTruthy();

    const answerRes = await request.post(
      `/api/sessions/${REACT_HOOKS_SESSION}/review/answer`,
      {
        data: {
          nodeId: "seed-node-use-effect",
          correct: false,
        },
      },
    );
    expect(answerRes.status()).toBe(409);
    const answerJson = await answerRes.json();
    expect(answerJson.error).toContain("outside current attempt scope");

    const dueRes = await request.get(
      `/api/sessions/${REACT_HOOKS_SESSION}/review/due`,
    );
    const { dueNodes } = await dueRes.json();
    expect(dueNodes.map((n: { id: string }) => n.id)).toContain(
      "seed-node-use-state",
    );

    await request.post(`/api/sessions/${REACT_HOOKS_SESSION}/review/complete`);
  });

  test("无到期节点时 start 不创建 active attempt，UI 不进入复习聊天", async ({
    page,
    request,
  }) => {
    const dueRes = await request.get(
      `/api/sessions/${REVIEW_NO_DUE_SESSION}/review/due`,
    );
    const { dueNodes } = await dueRes.json();
    expect(dueNodes).toHaveLength(0);

    const startRes = await request.post(
      `/api/sessions/${REVIEW_NO_DUE_SESSION}/review/start`,
    );
    expect(startRes.ok()).toBeTruthy();
    await expect(startRes.json()).resolves.toMatchObject({
      attempt: null,
      reason: "no_due",
    });

    const currentRes = await request.get(
      `/api/sessions/${REVIEW_NO_DUE_SESSION}/review/attempt/current`,
    );
    await expect(currentRes.json()).resolves.toMatchObject({ attempt: null });

    // 解锁规则改为 status=completed（2.4.0）：UI 点复习 Tab 需先置 completed，结束恢复
    await request.patch(`/api/sessions/${REVIEW_NO_DUE_SESSION}`, { data: { status: "completed" } });
    await page.goto(`/learn/${REVIEW_NO_DUE_SESSION}`);
    await page.waitForSelector("textarea");

    const chatRequests: string[] = [];
    page.on("request", (req) => {
      if (req.url().includes("/api/chat") && req.method() === "POST") {
        chatRequests.push(req.postData() ?? "");
      }
    });

    const startUiPromise = page.waitForResponse(
      (r) => r.url().includes("/review/start") && r.request().method() === "POST",
    );
    await page.getByTestId("mode-tabs").locator("button", { hasText: "复习" }).click();
    await startUiPromise;
    await page.waitForTimeout(500);

    expect(chatRequests).toHaveLength(0);
    await expect(page.getByText("本轮复习进行中")).not.toBeVisible();
    const sessionRes = await request.get(`/api/sessions/${REVIEW_NO_DUE_SESSION}`);
    const { session } = await sessionRes.json();
    expect(session.activeMode).toBe("learning");
    const currentAfterUiRes = await request.get(
      `/api/sessions/${REVIEW_NO_DUE_SESSION}/review/attempt/current`,
    );
    await expect(currentAfterUiRes.json()).resolves.toMatchObject({
      attempt: null,
    });
    await expect(page.getByText("学习路线")).toBeVisible();
    // 恢复 seed 会话状态，避免污染后续测试
    await request.patch(`/api/sessions/${REVIEW_NO_DUE_SESSION}`, { data: { status: "active" } });
  });

  test("legacy result 无 active attempt 时拒绝直接更新", async ({ request }) => {
    const res = await request.post(
      `/api/sessions/${REVIEW_NO_DUE_SESSION}/review/result`,
      { data: { nodeId: "seed-node-review-no-due", correct: false } },
    );

    expect(res.status()).toBe(409);
    await expect(res.json()).resolves.toMatchObject({
      error: "No active review attempt",
    });
  });

  test("提交复习结果更新记忆强度 + PATCH 切复习模式 + 薄弱点汇总", async ({ request }) => {
    const nodeId = "seed-node-review-a";

    // PATCH 切复习模式（spec §5.1 模式切换是状态变化）
    const patchRes = await request.patch(`/api/sessions/${REVIEW_MULTI_SESSION}`, {
      data: { activeMode: "review" },
    });
    expect(patchRes.ok()).toBeTruthy();
    const { session: patched } = await patchRes.json();
    expect(patched.activeMode).toBe("review");

    const noAttemptResult = await request.post(
      `/api/sessions/${REVIEW_MULTI_SESSION}/review/result`,
      { data: { nodeId, correct: false } },
    );
    expect(noAttemptResult.status()).toBe(409);
    await expect(noAttemptResult.json()).resolves.toMatchObject({
      error: "No active review attempt",
    });

    const startRes = await request.post(
      `/api/sessions/${REVIEW_MULTI_SESSION}/review/start`,
    );
    expect(startRes.ok()).toBeTruthy();
    const { attempt: startedAttempt } = await startRes.json();
    expect(startedAttempt.scopeNodeIds).toContain(nodeId);

    const revealRes = await request.post(
      `/api/sessions/${REVIEW_MULTI_SESSION}/review/item/reveal`,
      { data: { nodeId } },
    );
    expect(revealRes.ok()).toBeTruthy();
    const revealJson = await revealRes.json();
    expect(
      revealJson.attempt.items.find((item: { nodeId: string }) => item.nodeId === nodeId),
    ).toMatchObject({ state: "revealed" });

    const answeredRes = await request.post(
      `/api/sessions/${REVIEW_MULTI_SESSION}/review/item/answered`,
      { data: { nodeId, correct: false } },
    );
    expect(answeredRes.ok()).toBeTruthy();
    const answeredJson = await answeredRes.json();
    expect(
      answeredJson.attempt.items.find((item: { nodeId: string }) => item.nodeId === nodeId),
    ).toMatchObject({ state: "answered", correct: false });

    // 第一次答错：1.0 → 0.7，间隔重置 1d，趋势衰退
    const r1 = await request.post(
      `/api/sessions/${REVIEW_MULTI_SESSION}/review/result`,
      { data: { nodeId, correct: false } },
    );
    expect(r1.ok()).toBeTruthy();
    const { result: r1out, attempt: attempt1 } = await r1.json();
    expect(r1out.trend).toBe("衰退");
    expect(r1out.reviewInterval).toBe(1);
    expect(r1out.memoryStrength).toBeCloseTo(0.7, 6);
    expect(attempt1.items.find((item: { nodeId: string }) => item.nodeId === nodeId))
      .toMatchObject({ state: "submitted", correct: false });

    // 答错后该节点下次复习时间为明天 → 不在今日到期清单
    const due1 = await request.get(
      `/api/sessions/${REVIEW_MULTI_SESSION}/review/due`,
    );
    const { dueNodes: due1nodes } = await due1.json();
    expect(due1nodes.find((n: { id: string }) => n.id === nodeId)).toBeUndefined();

    const summaryBeforeDuplicate = await request.get(
      `/api/sessions/${REVIEW_MULTI_SESSION}/review/summary`,
    );
    const { summary: beforeDuplicateSummary } =
      await summaryBeforeDuplicate.json();
    const currentBeforeDuplicate = await request.get(
      `/api/sessions/${REVIEW_MULTI_SESSION}/review/attempt/current`,
    );
    const { attempt: beforeDuplicateAttempt } =
      await currentBeforeDuplicate.json();

    // 重复提交同一 item：返回 409，不能再次降低记忆强度/改变 attempt 计数
    const duplicateAnswer = await request.post(
      `/api/sessions/${REVIEW_MULTI_SESSION}/review/answer`,
      {
        data: { nodeId, correct: false },
      },
    );
    expect(duplicateAnswer.status()).toBe(409);
    const duplicateAnswerJson = await duplicateAnswer.json();
    expect(duplicateAnswerJson.error).toBe(
      "Review item has already been submitted",
    );

    const currentAfterDuplicate = await request.get(
      `/api/sessions/${REVIEW_MULTI_SESSION}/review/attempt/current`,
    );
    const { attempt: afterDuplicateAttempt } =
      await currentAfterDuplicate.json();
    expect(afterDuplicateAttempt.answeredCount).toBe(
      beforeDuplicateAttempt.answeredCount,
    );
    expect(afterDuplicateAttempt.correctCount).toBe(
      beforeDuplicateAttempt.correctCount,
    );
    const summaryAfterDuplicate = await request.get(
      `/api/sessions/${REVIEW_MULTI_SESSION}/review/summary`,
    );
    const { summary: afterDuplicateSummary } =
      await summaryAfterDuplicate.json();
    expect(afterDuplicateSummary).toEqual(beforeDuplicateSummary);

    const secondNodeId = "seed-node-review-b";
    await request.post(`/api/sessions/${REVIEW_MULTI_SESSION}/review/item/reveal`, {
      data: { nodeId: secondNodeId },
    });
    await request.post(`/api/sessions/${REVIEW_MULTI_SESSION}/review/item/answered`, {
      data: { nodeId: secondNodeId, correct: false },
    });
    await request.post(`/api/sessions/${REVIEW_MULTI_SESSION}/review/result`, {
      data: { nodeId: secondNodeId, correct: false },
    });

    // 2.3.1 复习闭环（浏览器验收 P1）：答完最后一题 b（2/2 全部 submitted）后，
    // attempt 自动 completed（不依赖手动 /review/complete）。重复提交 b 在 attempt completed 后
    // 报 "No active review attempt"（重复提交防护已在前面 a 的 409 断言覆盖）。
    const completedAttemptRes = await request.get(
      `/api/sessions/${REVIEW_MULTI_SESSION}/review/attempt/current`,
    );
    const { attempt: completedAttempt } = await completedAttemptRes.json();
    expect(completedAttempt.status).toBe("completed");
    expect(completedAttempt.completedAt).not.toBeNull();
    expect(completedAttempt.answeredCount).toBe(2);

    const sum = await request.get(
      `/api/sessions/${REVIEW_MULTI_SESSION}/review/summary`,
    );
    const { summary } = await sum.json();
    expect(summary.weakNodes.map((n: { id: string }) => n.id)).not.toContain(nodeId);
    await request.post(`/api/sessions/${REVIEW_MULTI_SESSION}/review/complete`);
  });

  test("抽认卡先主动回忆再揭示答案 + 自评答错 → POST 更新记忆强度（UI，mock LLM）", async ({ page, request }) => {
    test.setTimeout(60000);
    // 解锁规则改为 status=completed（2.4.0）：点复习 Tab 前先置 completed
    await request.patch(`/api/sessions/${REACT_HOOKS_SESSION}`, { data: { status: "completed" } });
    await page.goto(`/learn/${REACT_HOOKS_SESSION}`);
    await page.waitForSelector("textarea");

    // 点顶部复习 Tab（status=completed 解锁）→ 触发复习模式 + 建 attempt（Phase 1）
    const startChatPromise = page.waitForRequest(
      (r) => r.url().includes("/api/chat") && r.method() === "POST",
    );
    await page.getByTestId("mode-tabs").locator("button", { hasText: "复习" }).click();
    const startChatRequest = await startChatPromise;
    expect(startChatRequest.postDataJSON().messages).toEqual([
      { role: "user", content: "开始复习吧" },
    ]);
    // Phase 1：attempt 进行中 → 右栏显示「本轮复习进行中」，不显示「复习已完成」
    await expect(page.getByText("本轮复习进行中")).toBeVisible({ timeout: 10000 });
    await expect(page.getByText("复习已完成")).not.toBeVisible();
    // 右栏复习清单可见（scope 含「理解 useState」，单点场景）
    await expect(page.locator("text=理解 useState")).toBeVisible({ timeout: 10000 });

    // 等"开始复习吧"触发的 mock chat 回复完，避免 loading 吞 [render-flashcard] 提交
    await page.waitForTimeout(3000);

    // mock 触发抽认卡：输入 [render-flashcard]（chat 空闲态，避免 loading 吞提交）
    const textarea = page.locator("textarea");
    await textarea.fill("[render-flashcard]");
    await page.locator("form").evaluate((el) =>
      el.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );

    // 抽认卡正面渲染
    await expect(page.locator("text=复习抽认卡")).toBeVisible({ timeout: 20000 });
    await expect(page.locator("button:has-text('提交回忆')")).toBeVisible();
    await expect(page.locator("button:has-text('想不起来')")).toBeVisible();
    await expect(page.locator("button:has-text('揭示答案')")).not.toBeVisible();
    await expect(page.locator("button:has-text('答错了')")).not.toBeVisible();
    await expect(page.getByText("直接值：")).not.toBeVisible();

    // 提交前不能 reveal：先输入自己的回忆，再允许揭示答案
    const noRevealBeforeSubmit = page.waitForResponse(
      (r) => r.url().includes("/review/item/reveal") && r.request().method() === "POST",
      { timeout: 1000 },
    ).then(() => true).catch(() => false);
    await page.getByPlaceholder("先用自己的话回答，哪怕不完整也可以").fill("初始值可以直接写，也可以传函数延迟计算");
    expect(await noRevealBeforeSubmit).toBe(false);
    await page.locator("button:has-text('提交回忆')").click();
    await expect(page.locator("button:has-text('揭示答案')")).toBeVisible();
    await expect(page.getByText("直接值：")).not.toBeVisible();

    // 揭示答案 → 答案区可见（用翻面后才出现的自评按钮断言，避免"答案"一词命中抽认卡正文触发 strict mode）
    const revealPromise = page.waitForResponse(
      (r) => r.url().includes("/review/item/reveal") && r.request().method() === "POST",
    );
    await page.locator("button:has-text('揭示答案')").click();
    const revealRes = await revealPromise;
    expect(revealRes.ok()).toBeTruthy();
    expect(revealRes.request().postDataJSON()).toEqual({
      nodeId: "seed-node-use-state",
    });
    const revealJson = await revealRes.json();
    expect(
      revealJson.attempt.items.find(
        (i: { nodeId: string }) => i.nodeId === "seed-node-use-state",
      ).state,
    ).toBe("revealed");
    await expect(page.getByText("直接值：")).toBeVisible();
    await expect(page.locator("button:has-text('答错了')")).toBeVisible();

    // Phase 1：拦截 POST /review/answer（attempt item 记录入口），点"答错了"
    const answeredPromise = page.waitForResponse(
      (r) => r.url().includes("/review/item/answered") && r.request().method() === "POST",
    );
    const resultPromise = page.waitForResponse(
      (r) => r.url().includes("/review/answer") && r.request().method() === "POST",
    );
    const replyChatPromise = page.waitForRequest(
      (r) => r.url().includes("/api/chat") && r.method() === "POST",
    );
    await page.locator("button:has-text('答错了')").click();
    const answeredRes = await answeredPromise;
    expect(answeredRes.ok()).toBeTruthy();
    expect(answeredRes.request().postDataJSON()).toEqual({
      nodeId: "seed-node-use-state",
      correct: false,
    });
    const answeredJson = await answeredRes.json();
    expect(
      answeredJson.attempt.items.find(
        (i: { nodeId: string }) => i.nodeId === "seed-node-use-state",
      ).state,
    ).toBe("answered");
    const resultRes = await resultPromise;
    expect(resultRes.ok()).toBeTruthy();
    const body = resultRes.request().postDataJSON();
    expect(body).toEqual({ nodeId: "seed-node-use-state", correct: false });
    const answerJson = await resultRes.json();
    expect(answerJson.outcome.trend).toBe("衰退");
    // Phase 1：attempt 计数更新（1 已答 / 0 答对）
    expect(answerJson.attempt.answeredCount).toBe(1);
    expect(answerJson.attempt.correctCount).toBe(0);
    const replyChatRequest = await replyChatPromise;
    expect(replyChatRequest.postDataJSON().messages).toEqual([
      { role: "user", content: "答错" },
    ]);

    // Phase 1：结束复习 attempt + 恢复 activeMode=learning + 恢复 status=active，避免污染共享会话
    await request.post(`/api/sessions/${REACT_HOOKS_SESSION}/review/complete`);
    await request.patch(`/api/sessions/${REACT_HOOKS_SESSION}`, {
      data: { activeMode: "learning", status: "active" },
    });
  });

  // 2.3.1 复习闭环（浏览器验收 P1）：答完最后一题后服务端自动 completed，不依赖手动 /review/complete
  test("复习 1/1：最后一张卡 submitted 后 attempt 自动 completed（API 纯状态闭环）", async ({ request }) => {
    // REACT_HOOKS_SESSION scope = [seed-node-use-state]（单点场景）。
    // 前一个 UI 用例可能已答错该 node → nextReviewAt 移出今日 + 留下 completed attempt。
    // 重置：让 node 重新 due（nextReviewAt 过去 + mastered）+ 清旧 attempt，确保 startAttempt 新建。
    await prisma.node.update({
      where: { id: "seed-node-use-state" },
      data: {
        status: "mastered",
        masteryScore: 90,
        memoryStrength: 1.0,
        nextReviewAt: new Date("2026-06-01T00:00:00.000Z"),
        reviewInterval: 1,
      },
    });
    await prisma.reviewAttempt.deleteMany({
      where: { sessionId: REACT_HOOKS_SESSION },
    });

    await request.patch(`/api/sessions/${REACT_HOOKS_SESSION}`, {
      data: { activeMode: "review" },
    });
    const startRes = await request.post(
      `/api/sessions/${REACT_HOOKS_SESSION}/review/start`,
    );
    expect(startRes.ok()).toBeTruthy();

    await request.post(`/api/sessions/${REACT_HOOKS_SESSION}/review/item/reveal`, {
      data: { nodeId: "seed-node-use-state" },
    });
    await request.post(`/api/sessions/${REACT_HOOKS_SESSION}/review/item/answered`, {
      data: { nodeId: "seed-node-use-state", correct: true },
    });

    // 提交最后一张卡（也是唯一一张）→ 服务端 recordAnswer 判 allDone 自动 completed
    const answerRes = await request.post(
      `/api/sessions/${REACT_HOOKS_SESSION}/review/answer`,
      { data: { nodeId: "seed-node-use-state", correct: true } },
    );
    expect(answerRes.ok()).toBeTruthy();
    const { attempt } = await answerRes.json();
    // P1 验收：attempt 已 completed
    expect(attempt.status).toBe("completed");
    expect(attempt.completedAt).not.toBeNull();
    expect(attempt.summary).toBeTruthy();

    // P1 验收：getCurrentAttempt 无 in_progress 时回退最近 completed（右栏复盘态数据源）
    const currentRes = await request.get(
      `/api/sessions/${REACT_HOOKS_SESSION}/review/attempt/current`,
    );
    const { attempt: current } = await currentRes.json();
    expect(current.status).toBe("completed");
    expect(current.answeredCount).toBe(1);
    expect(current.correctCount).toBe(1);

    // 清理：恢复 learning，避免污染共享会话
    await request.post(`/api/sessions/${REACT_HOOKS_SESSION}/review/complete`);
    await request.patch(`/api/sessions/${REACT_HOOKS_SESSION}`, {
      data: { activeMode: "learning" },
    });
  });
});
