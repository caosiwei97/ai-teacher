import { expect, it, vi } from "vitest";
import { getProviderForJob } from "./provider";

const lookup = vi.hoisted(() => vi.fn());
vi.mock("@ai-teacher/db", () => ({
  prisma: { llmConfig: { findFirst: lookup } },
}));
vi.mock("@ai-teacher/shared/services/crypto", () => ({ decrypt: vi.fn() }));
vi.mock("@ai-teacher/shared/services/provider-registry", () => ({
  toLogicalProvider: (provider: string) => provider,
  createProviderForConfig:
    ({ provider }: { provider: string }) =>
    (modelId: string) => ({ provider, modelId }),
}));
it.each([true, false])(
  "按会话用户解析两级配置，备选身份和调用模型一致，同配置优先 %s",
  async (same) => {
    vi.stubEnv("MOCK_LLM", "false");
    try {
      lookup
        .mockReset()
        .mockResolvedValueOnce({
          provider: "custom",
          defaultModel: "primary",
          fallbackModelId: same ? "secondary" : null,
          fallbackLlmConfigId: "other",
        })
        .mockResolvedValueOnce({
          provider: "mock",
          defaultModel: "other-model",
        });
      const { identity, fallback } = await getProviderForJob(
        "student",
        "configured",
      );
      expect(lookup.mock.calls.map(([args]) => args.where)).toEqual([
        { userId: "student", id: "configured" },
        { userId: "student", id: "other" },
      ]);
      expect(identity.model).toEqual({
        provider: "custom",
        modelId: "primary",
      });
      const expected = same
        ? { provider: "custom", modelId: "secondary" }
        : { provider: "mock", modelId: "other-model" };
      expect(fallback).toEqual({ ...expected, model: expected });
    } finally {
      vi.unstubAllEnvs();
    }
  },
);
