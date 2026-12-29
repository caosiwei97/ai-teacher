// packages/shared/src/services/provider-registry.test.ts
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  resolveFallbackProviderId,
  toLogicalProvider,
  getFallbackProviderIdentity,
  getFallbackModelIdentity,
  type LogicalProvider,
} from "./provider-registry";

describe("provider-registry 逻辑身份", () => {
  // baseURL 关键字 → 逻辑 provider 映射
  describe("resolveFallbackProviderId", () => {
    it("deepseek baseURL 映射到 deepseek", () => {
      expect(resolveFallbackProviderId("https://api.deepseek.com")).toBe(
        "deepseek",
      );
    });

    it("通义（dashscope）映射到 qianwen", () => {
      expect(
        resolveFallbackProviderId(
          "https://dashscope.aliyuncs.com/compatible-mode/v1",
        ),
      ).toBe("qianwen");
    });

    it("Kimi（moonshot）映射到 kimi", () => {
      expect(resolveFallbackProviderId("https://api.moonshot.cn/v1")).toBe(
        "kimi",
      );
    });

    it("MiniMax 映射到 minimax", () => {
      expect(resolveFallbackProviderId("https://api.minimax.chat/v1")).toBe(
        "minimax",
      );
    });

    it("智谱（bigmodel）映射到 zhipu", () => {
      expect(
        resolveFallbackProviderId("https://open.bigmodel.cn/api/paas/v4"),
      ).toBe("zhipu");
    });

    it("空 baseURL 映射到 openai", () => {
      expect(resolveFallbackProviderId("")).toBe("openai");
    });

    it("未知 baseURL 映射到 custom", () => {
      expect(resolveFallbackProviderId("https://api.example.com/v1")).toBe(
        "custom",
      );
    });
  });

  // getFallbackModelIdentity 返回 { model, provider, modelId }，
  // provider 不读取 model.provider，而是由配置层 baseURL 解析得到。
  describe("getFallbackModelIdentity", () => {
    const envBackup: Record<string, string | undefined> = {};
    beforeEach(() => {
      envBackup.MOCK_LLM = process.env.MOCK_LLM;
      envBackup.OPENAI_BASE_URL = process.env.OPENAI_BASE_URL;
      envBackup.OPENAI_API_KEY = process.env.OPENAI_API_KEY;
      // 走 mock 分支，避免真实网络 provider 构造
      process.env.MOCK_LLM = "true";
    });
    afterEach(() => {
      if (envBackup.MOCK_LLM === undefined) delete process.env.MOCK_LLM;
      else process.env.MOCK_LLM = envBackup.MOCK_LLM;
      if (envBackup.OPENAI_BASE_URL === undefined)
        delete process.env.OPENAI_BASE_URL;
      else process.env.OPENAI_BASE_URL = envBackup.OPENAI_BASE_URL;
      if (envBackup.OPENAI_API_KEY === undefined)
        delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = envBackup.OPENAI_API_KEY;
    });

    it("返回 { model, provider, modelId }，provider 来自配置层而非 model.provider", () => {
      const id = getFallbackModelIdentity("deepseek-v4-flash");
      expect(id.modelId).toBe("deepseek-v4-flash");
      expect(id.model).toBeDefined();
      expect(typeof id.model).toBe("object");
      // MOCK_LLM=true → provider 必须为 "mock"，明确不走 SDK 反推
      expect(id.provider).toBe("mock");
    });

    it("MOCK_LLM=true 时 getFallbackProviderIdentity 明确返回 provider:mock", () => {
      const identity = getFallbackProviderIdentity();
      expect(identity.provider).toBe("mock");
      expect(typeof identity.providerFn).toBe("function");
    });
  });

  // toLogicalProvider：合法值原样保留，未知值安全归一为 custom
  describe("toLogicalProvider", () => {
    const valid: LogicalProvider[] = [
      "openai",
      "anthropic",
      "deepseek",
      "qianwen",
      "kimi",
      "minimax",
      "xiaomi",
      "zhipu",
      "custom",
      "mock",
    ];
    for (const p of valid) {
      it(`合法值 "${p}" 原样保留`, () => {
        expect(toLogicalProvider(p)).toBe(p);
      });
    }

    it("SDK 协议后缀值（如 deepseek.chat）归一为 custom", () => {
      expect(toLogicalProvider("deepseek.chat")).toBe("custom");
    });

    it("完全未知 provider 归一为 custom", () => {
      expect(toLogicalProvider("some-unknown-db-value")).toBe("custom");
    });
  });
});
