import { describe, it, expect, beforeEach, vi } from "vitest";
import { recordMisconceptionTool } from "./record-misconception";

const mockFindUnique = vi.fn();
const mockUpsert = vi.fn();
const ctx = {
  sessionId: "s1",
  userId: "u1",
  provider: "mock" as const,
  modelId: "deepseek-v4-flash",
  prisma: {
    learnerProfile: { findUnique: mockFindUnique, upsert: mockUpsert },
  },
};

describe("recordMisconception tool", () => {
  beforeEach(() => {
    mockFindUnique.mockReset().mockResolvedValue(null);
    mockUpsert.mockReset().mockResolvedValue({});
  });

  it("有用户显式证据时可记录 confirmed，并保留 source/evidence", async () => {
    const result = await recordMisconceptionTool.execute(
      {
        area: "债券风险",
        misconception: "债券没有风险",
        rootCause: "把固定收益理解为保本",
        source: "review_answer",
        evidence: "用户回答：债券肯定不会亏",
        status: "confirmed",
      },
      ctx,
    );

    expect(result).toMatchObject({ success: true, status: "confirmed" });
    expect(mockUpsert).toHaveBeenCalledWith({
      where: { userId: "u1" },
      create: expect.objectContaining({
        misconceptionPatterns: [
          expect.objectContaining({
            area: "债券风险",
            status: "confirmed",
            source: "review_answer",
            evidence: "用户回答：债券肯定不会亏",
          }),
        ],
      }),
      update: expect.objectContaining({
        misconceptionPatterns: [
          expect.objectContaining({
            status: "confirmed",
            evidence: "用户回答：债券肯定不会亏",
          }),
        ],
      }),
    });
  });

  it("缺少用户显式 evidence 时 confirmed 会降级为 hypothesis", async () => {
    const result = await recordMisconceptionTool.execute(
      {
        area: "股票债券",
        misconception: "股票和债券风险类似",
        rootCause: "模型推断",
        source: "model_inference",
        evidence: "",
        status: "confirmed",
      },
      ctx,
    );

    expect(result).toMatchObject({ success: true, status: "hypothesis" });
    const pattern = mockUpsert.mock.calls[0][0].create.misconceptionPatterns[0];
    expect(pattern.status).toBe("hypothesis");
    expect(pattern.evidence).toBe("");
  });

  it("用户回答来源但 evidence 为空时也不能 confirmed", async () => {
    const result = await recordMisconceptionTool.execute(
      {
        area: "资产配置",
        misconception: "分散投资一定提高收益",
        rootCause: "混淆风险分散和收益提升",
        source: "open_answer",
        evidence: "   ",
        status: "confirmed",
      },
      ctx,
    );

    expect(result).toMatchObject({ success: true, status: "hypothesis" });
    const pattern = mockUpsert.mock.calls[0][0].create.misconceptionPatterns[0];
    expect(pattern).toMatchObject({
      source: "open_answer",
      evidence: "   ",
      status: "hypothesis",
    });
  });

  it("保留既有 misconceptionPatterns 的 source/evidence/status 字段", async () => {
    mockFindUnique.mockResolvedValue({
      weaknesses: ["债券风险"],
      misconceptionPatterns: [
        {
          area: "债券风险",
          misconception: "债券没有风险",
          rootCause: "旧记录",
          source: "review_answer",
          evidence: "用户选错",
          status: "confirmed",
        },
      ],
    });

    await recordMisconceptionTool.execute(
      {
        area: "基金费用",
        misconception: "费率越低一定越好",
        rootCause: "忽略跟踪误差和服务差异",
        source: "choice_answer",
        evidence: "选择了只看费率",
        status: "confirmed",
      },
      ctx,
    );

    const patterns = mockUpsert.mock.calls[0][0].update.misconceptionPatterns;
    expect(patterns).toHaveLength(2);
    expect(patterns[0]).toMatchObject({
      source: "review_answer",
      evidence: "用户选错",
      status: "confirmed",
    });
    expect(patterns[1]).toMatchObject({
      source: "choice_answer",
      evidence: "选择了只看费率",
      status: "confirmed",
    });
  });

  it("schema 支持 hypothesis/confirmed/resolved", () => {
    expect(() =>
      recordMisconceptionTool.inputSchema.parse({
        area: "a",
        misconception: "m",
        rootCause: "r",
        source: "open_answer",
        evidence: "用户说错",
        status: "resolved",
      }),
    ).not.toThrow();
  });
});
