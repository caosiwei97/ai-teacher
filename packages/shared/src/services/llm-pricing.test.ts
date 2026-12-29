// packages/shared/src/services/llm-pricing.test.ts
import { describe, it, expect } from "vitest";
import {
  LLM_PRICING,
  USD_TO_CNY,
  calculateCost,
  type ModelPricing,
} from "./llm-pricing";
import type { LanguageModelUsage } from "ai";

// 使用 deep-partial 入参，允许调用处只传关注的 token 字段
// （ai@6 的 LanguageModelUsage.inputTokenDetails 要求三个键齐全，但测试只需断言给定字段）
type DeepPartialUsage = {
  inputTokens?: number;
  inputTokenDetails?: {
    noCacheTokens?: number;
    cacheReadTokens?: number;
    cacheWriteTokens?: number;
  };
  outputTokens?: number;
  outputTokenDetails?: {
    textTokens?: number;
    reasoningTokens?: number;
  };
  totalTokens?: number;
};

function usage(partial: DeepPartialUsage): LanguageModelUsage {
  const base = {
    inputTokens: 0,
    inputTokenDetails: {},
    outputTokens: 0,
    outputTokenDetails: {},
    totalTokens: 0,
  };
  for (const [k, v] of Object.entries(partial)) {
    if (v !== undefined) (base as any)[k] = v;
    else delete (base as any)[k];
  }
  return base as LanguageModelUsage;
}

function toFen(
  pricing: ModelPricing,
  field: keyof ModelPricing,
  tokens: number,
) {
  const unit = pricing[field];
  if (typeof unit !== "number") throw new Error(`bad pricing field ${field}`);
  return (
    ((unit * tokens * (pricing.currency === "USD" ? USD_TO_CNY : 1)) /
      1_000_000) *
    100
  );
}

describe("llm-pricing", () => {
  it("定价表包含默认 DeepSeek 模型且价格为正", () => {
    const pricing = LLM_PRICING["deepseek:deepseek-v4-flash"];
    expect(pricing).toBeDefined();
    expect(pricing.input).toBeGreaterThan(0);
    expect(pricing.output).toBeGreaterThan(0);
  });

  it("未知模型返回 unpriced", () => {
    const r = calculateCost(
      "deepseek",
      "unknown-model",
      usage({ inputTokens: 100, outputTokens: 50 }),
    );
    expect(r.status).toBe("unpriced");
    expect(r.cost).toBeNull();
  });

  it("已知模型按真实定价计算（fen）", () => {
    const pricing = LLM_PRICING["deepseek:deepseek-v4-flash"];
    const r = calculateCost(
      "deepseek",
      "deepseek-v4-flash",
      usage({ inputTokens: 1_000_000, outputTokens: 1_000_000 }),
    );
    expect(r.status).toBe("priced");
    expect(r.cost!.totalCostFen).toBeCloseTo(
      toFen(pricing, "input", 1_000_000) + toFen(pricing, "output", 1_000_000),
    );
  });

  it("noCacheTokens 优先：缓存 token 不重复计费", () => {
    const pricing = LLM_PRICING["deepseek:deepseek-v4-flash"];
    const r = calculateCost(
      "deepseek",
      "deepseek-v4-flash",
      usage({
        inputTokens: 1_000_000,
        inputTokenDetails: { noCacheTokens: 200_000, cacheReadTokens: 800_000 },
        outputTokens: 0,
      }),
    );
    expect(r.status).toBe("priced");
    expect(r.cost!.inputCostFen).toBeCloseTo(toFen(pricing, "input", 200_000));
    expect(r.cost!.cacheReadCostFen).toBeCloseTo(
      toFen(pricing, "cacheRead", 800_000),
    );
  });

  it("cacheWrite 独立计价（使用真实 cacheWrite>0 模型）", () => {
    const entry = Object.entries(LLM_PRICING).find(([, p]) => p.cacheWrite > 0);
    expect(entry).toBeDefined();
    const [key, pricing] = entry!;
    const [provider, modelId] = key.split(":");
    const r = calculateCost(
      provider,
      modelId,
      usage({
        inputTokens: 1_000_000,
        inputTokenDetails: { cacheWriteTokens: 500_000 },
        outputTokens: 0,
      }),
    );
    expect(r.status).toBe("priced");
    expect(r.cost!.cacheWriteCostFen).toBeCloseTo(
      toFen(pricing, "cacheWrite", 500_000),
    );
  });

  it("usage 全缺失（input/output 都 undefined）返回 usage-unavailable", () => {
    const r = calculateCost(
      "deepseek",
      "deepseek-v4-flash",
      usage({ inputTokens: undefined, outputTokens: undefined }),
    );
    expect(r.status).toBe("usage-unavailable");
    expect(r.cost).toBeNull();
  });

  it("无 noCacheTokens 时回退 input - cacheRead - cacheWrite", () => {
    const pricing = LLM_PRICING["deepseek:deepseek-v4-flash"];
    const r = calculateCost(
      "deepseek",
      "deepseek-v4-flash",
      usage({
        inputTokens: 1_000_000,
        inputTokenDetails: {
          cacheReadTokens: 300_000,
          cacheWriteTokens: 200_000,
        },
        outputTokens: 0,
      }),
    );
    expect(r.status).toBe("priced");
    expect(r.cost!.inputCostFen).toBeCloseTo(toFen(pricing, "input", 500_000));
  });
});
