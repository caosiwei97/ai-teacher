import { test, expect } from "@playwright/test";
import { PrismaClient } from "@prisma/client";

// ★ E2E 使用独立测试库；不能用 @ai-teacher/db 单例（它连 dev 库）。
const TEST_DATABASE_URL =
  "postgresql://postgres:postgres@localhost:25432/ai_teacher_test";
const prisma = new PrismaClient({
  datasources: { db: { url: TEST_DATABASE_URL } },
});

const USER_ID = "seed-user-ai-teacher";
// 固定时间靠后，确保种子会话排在列表最前（updatedAt desc）
const OBS_SEED_TIME = new Date("2030-01-01T00:00:00.000Z");

const IDS = {
  complete: "e2e-obs-complete",
  partial: "e2e-obs-partial",
  pending: "e2e-obs-pending",
  unknown: "e2e-obs-unknown",
  empty: "e2e-obs-empty",
} as const;

function courseIdentity(title: string) {
  return {
    normalizedTitle: title.trim().replace(/\s+/g, " ").toLowerCase(),
    sourceKey: "",
  };
}

async function cleanupSeed() {
  await prisma.toolSpan.deleteMany({
    where: { sessionId: { in: Object.values(IDS) } },
  });
  await prisma.llmGeneration.deleteMany({
    where: { sessionId: { in: Object.values(IDS) } },
  });
  await prisma.turnTrace.deleteMany({
    where: { sessionId: { in: Object.values(IDS) } },
  });
  await prisma.session.deleteMany({
    where: { id: { in: Object.values(IDS) } },
  });
  await prisma.course.deleteMany({
    where: { id: { in: Object.values(IDS).map((id) => `${id}-course`) } },
  });
}

test.beforeAll(async () => {
  await cleanupSeed();

  // 5 个种子会话（updatedAt 固定靠后，排在列表最前）
  for (const id of Object.values(IDS)) {
    const title =
      id === IDS.complete
        ? "E2E 完整观测会话"
        : id === IDS.partial
          ? "E2E 部分观测会话"
          : id === IDS.pending
            ? "E2E 进行中观测会话"
            : id === IDS.unknown
              ? "E2E 未知观测会话"
              : "E2E 空观测会话";
    const course = await prisma.course.create({
      data: {
        id: `${id}-course`,
        userId: USER_ID,
        title,
        ...courseIdentity(title),
        updatedAt: OBS_SEED_TIME,
        createdAt: OBS_SEED_TIME,
      },
    });
    await prisma.session.create({
      data: {
        id,
        userId: USER_ID,
        courseId: course.id,
        topic: title,
        updatedAt: OBS_SEED_TIME,
        createdAt: OBS_SEED_TIME,
      },
    });
  }

  // complete：1 个 turn，1 个已定价 generation，1 个 tool，generation→tool 因果链
  const turn = await prisma.turnTrace.create({
    data: {
      sessionId: IDS.complete,
      messageId: "e2e-obs-complete-msg-1",
      status: "completed",
      startedAt: OBS_SEED_TIME,
      finishedAt: new Date(OBS_SEED_TIME.getTime() + 1500),
      durationMs: 1500,
      generationCount: 1,
      toolCount: 1,
      stepCount: 1,
      knownCostFen: 12,
      totalInputTokens: 100,
      totalOutputTokens: 50,
    },
  });

  const gen = await prisma.llmGeneration.create({
    data: {
      sessionId: IDS.complete,
      turnTraceId: turn.id,
      messageId: "e2e-obs-complete-msg-1",
      phase: "agent-loop",
      provider: "deepseek",
      modelId: "deepseek-test",
      mode: "chat",
      status: "completed",
      pricingStatus: "priced",
      startedAt: OBS_SEED_TIME,
      finishedAt: new Date(OBS_SEED_TIME.getTime() + 1000),
      durationMs: 1000,
      inputTokens: 100,
      outputTokens: 50,
      totalCostFen: 12,
    },
  });

  await prisma.toolSpan.create({
    data: {
      sessionId: IDS.complete,
      turnTraceId: turn.id,
      generationId: gen.id,
      toolName: "executeCode",
      status: "completed",
      startedAt: new Date(OBS_SEED_TIME.getTime() + 100),
      finishedAt: new Date(OBS_SEED_TIME.getTime() + 900),
      durationMs: 800,
    },
  });

  // partial：1 个已定价（quick-question）+ 1 个未定价（suggest-reply）
  await prisma.llmGeneration.createMany({
    data: [
      {
        sessionId: IDS.partial,
        phase: "quick-question",
        provider: "deepseek",
        modelId: "deepseek-test",
        mode: "chat",
        status: "completed",
        pricingStatus: "priced",
        startedAt: OBS_SEED_TIME,
        durationMs: 500,
        inputTokens: 80,
        outputTokens: 40,
        totalCostFen: 8,
      },
      {
        sessionId: IDS.partial,
        phase: "suggest-reply",
        provider: "deepseek",
        modelId: "deepseek-test",
        mode: "chat",
        status: "completed",
        pricingStatus: "unpriced",
        startedAt: new Date(OBS_SEED_TIME.getTime() + 600),
        durationMs: 400,
        inputTokens: 60,
        outputTokens: 30,
      },
    ],
  });

  // pending：1 个 running / pending 定价
  await prisma.llmGeneration.createMany({
    data: [
      {
        sessionId: IDS.pending,
        phase: "agent-loop",
        provider: "deepseek",
        modelId: "deepseek-test",
        mode: "chat",
        status: "running",
        pricingStatus: "pending",
        startedAt: OBS_SEED_TIME,
        inputTokens: 100,
        outputTokens: 0,
      },
    ],
  });

  // unknown：1 个未定价 generation（全部未定价 → unknown）
  await prisma.llmGeneration.createMany({
    data: [
      {
        sessionId: IDS.unknown,
        phase: "agent-loop",
        provider: "deepseek",
        modelId: "deepseek-test",
        mode: "chat",
        status: "completed",
        pricingStatus: "unpriced",
        startedAt: OBS_SEED_TIME,
        durationMs: 700,
        inputTokens: 90,
        outputTokens: 20,
      },
    ],
  });

  // empty：无 generation
});

test.afterAll(async () => {
  await cleanupSeed();
  await prisma.$disconnect();
});

test.describe("可观测性后台", () => {
  test("列表显示 costStatus 五档", async ({ page }) => {
    await page.goto("/observability");
    // 等待列表加载
    await expect(page.getByText("可观测性后台")).toBeVisible();
    const body = page.locator("body");
    // 五档 costStatus 文案
    await expect(body).toContainText("完整");
    await expect(body).toContainText("部分");
    await expect(body).toContainText("进行中");
    await expect(body).toContainText("未知");
    await expect(body).toContainText("无数据");
  });

  test("列表→详情导航 + 汇总显示成本与耗时", async ({ page }) => {
    await page.goto("/observability");
    await expect(page.getByText("可观测性后台")).toBeVisible();

    // 点击完整观测会话进入详情
    await page.getByRole("link", { name: "E2E 完整观测会话" }).click();
    await expect(page).toHaveURL(/\/observability\/e2e-obs-complete$/);

    // 链路时间线标题可见
    await expect(page.getByText("链路时间线")).toBeVisible();
    // 汇总卡：成本 ¥0.12（knownCostFen=12 → 12/100=0.12，汇总卡唯一文案含 USD 换算）
    await expect(page.getByText("¥0.12（≈$0.02）")).toBeVisible();
    // 总耗时 1.5s（turn durationMs=1500）
    const totalDurationCell = page
      .getByText("总耗时")
      .locator("xpath=following-sibling::div[1]");
    await expect(totalDurationCell).toContainText("1.5s");
    // generation phase 与 tool name 渲染（时间线 span 行文案唯一）
    await expect(
      page.getByText("agent-loop · deepseek-test"),
    ).toBeVisible();
    await expect(page.getByText("executeCode")).toBeVisible();
  });

  test("详情 API 保留 generation→tool 因果链", async ({ request }) => {
    const response = await request.get(
      "/api/observability/sessions/e2e-obs-complete",
    );
    expect(response.ok()).toBeTruthy();
    const body = await response.json();
    // 详情端点返回 { turns, sessionLevel }
    const items = body.turns[0].items;
    const generation = items.find((i: { type: string }) => i.type === "generation");
    const tool = items.find((i: { type: string }) => i.type === "tool");
    expect(generation).toBeDefined();
    expect(tool).toBeDefined();
    // tool.generationId 指向 generation.id（因果链保留）
    expect(tool.generationId).toBe(generation.id);
  });
});
