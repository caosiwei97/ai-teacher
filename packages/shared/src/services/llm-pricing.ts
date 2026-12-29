// packages/shared/src/services/llm-pricing.ts
import type { LanguageModelUsage } from "ai";

export interface ModelPricing {
  input: number; // CNY 或 USD / 百万 token
  cacheRead: number;
  cacheWrite: number;
  output: number;
  currency: "CNY" | "USD";
}

// 汇率常量，手动更新（注释带日期）
// 更新日期：2026-07-02
export const USD_TO_CNY = 7.2;

// 只能填官方价格。每个 entry 上方写来源 URL + 查询日期。
// 不允许提交空表、示例价或“稍后补”的注释。
export const LLM_PRICING: Record<string, ModelPricing> = {
  // Source: https://api-docs.deepseek.com/zh-cn/quick_start/pricing, checked at 2026-07-02
  // deepseek-v4-flash：缓存未命中（input）1 元/M，缓存命中（cacheRead）0.02 元/M，输出 2 元/M。
  // DeepSeek 不单独对缓存写入计费（写入按 input 价计入），故 cacheWrite: 0。
  "deepseek:deepseek-v4-flash": {
    input: 1,
    cacheRead: 0.02,
    cacheWrite: 0,
    output: 2,
    currency: "CNY",
  },

  // Source: https://api-docs.deepseek.com/zh-cn/quick_start/pricing, checked at 2026-07-02
  // deepseek-v4-pro：缓存未命中（input）3 元/M，缓存命中（cacheRead）0.025 元/M，输出 6 元/M。
  "deepseek:deepseek-v4-pro": {
    input: 3,
    cacheRead: 0.025,
    cacheWrite: 0,
    output: 6,
    currency: "CNY",
  },

  // Source: https://platform.claude.com/docs/en/about-claude/pricing, checked at 2026-07-02
  // Claude Sonnet 4.6：base input $3/M，5m cache write $3.75/M，cache hit $0.30/M，output $15/M。
  "anthropic:claude-sonnet-4-6": {
    input: 3,
    cacheRead: 0.3,
    cacheWrite: 3.75,
    output: 15,
    currency: "USD",
  },

  // Source: https://platform.claude.com/docs/en/about-claude/pricing, checked at 2026-07-02
  // Claude Opus 4.6：base input $5/M，5m cache write $6.25/M，cache hit $0.50/M，output $25/M。
  "anthropic:claude-opus-4-6": {
    input: 5,
    cacheRead: 0.5,
    cacheWrite: 6.25,
    output: 25,
    currency: "USD",
  },

  // Source: https://developers.openai.com/api/docs/pricing, checked at 2026-07-02
  // GPT-4.1：input $2/M，cached input $0.50/M，output $8/M。
  // OpenAI 不单独对缓存写入计费（首次请求即缓存写入），故 cacheWrite: 0。
  "openai:gpt-4.1": {
    input: 2,
    cacheRead: 0.5,
    cacheWrite: 0,
    output: 8,
    currency: "USD",
  },

  // Source: https://docs.bigmodel.cn/pricing/, checked at 2026-07-02
  // GLM-4.5：输入 0.8 元/M（≤200K tokens 档），输出 2 元/M。智谱暂无官方缓存价，cacheRead/cacheWrite: 0。
  "zhipu:glm-4.5": {
    input: 0.8,
    cacheRead: 0,
    cacheWrite: 0,
    output: 2,
    currency: "CNY",
  },
};

export interface CostBreakdown {
  inputCostFen: number;
  cacheReadCostFen: number;
  cacheWriteCostFen: number;
  outputCostFen: number;
  totalCostFen: number;
}

export type PricingStatus = "priced" | "unpriced" | "usage-unavailable";

export function calculateCost(
  provider: string,
  modelId: string,
  usage: LanguageModelUsage,
): { status: PricingStatus; cost: CostBreakdown | null } {
  const key = `${provider}:${modelId}`;
  const pricing = LLM_PRICING[key];

  if (usage.inputTokens == null && usage.outputTokens == null) {
    return { status: "usage-unavailable", cost: null };
  }
  if (!pricing) {
    return { status: "unpriced", cost: null };
  }

  const inputTokens = usage.inputTokens ?? 0;
  const outputTokens = usage.outputTokens ?? 0;
  const cacheRead = usage.inputTokenDetails?.cacheReadTokens ?? 0;
  const cacheWrite = usage.inputTokenDetails?.cacheWriteTokens ?? 0;
  const noCache = usage.inputTokenDetails?.noCacheTokens;
  const billableInput =
    typeof noCache === "number"
      ? noCache
      : Math.max(0, inputTokens - cacheRead - cacheWrite);

  const toFen = (unitPerM: number, tokens: number): number =>
    ((unitPerM * tokens * (pricing.currency === "USD" ? USD_TO_CNY : 1)) /
      1_000_000) *
    100;

  const inputCostFen = toFen(pricing.input, billableInput);
  const cacheReadCostFen = toFen(pricing.cacheRead, cacheRead);
  const cacheWriteCostFen = toFen(pricing.cacheWrite, cacheWrite);
  const outputCostFen = toFen(pricing.output, outputTokens);

  return {
    status: "priced",
    cost: {
      inputCostFen,
      cacheReadCostFen,
      cacheWriteCostFen,
      outputCostFen,
      totalCostFen:
        inputCostFen + cacheReadCostFen + cacheWriteCostFen + outputCostFen,
    },
  };
}
