import { prisma } from "@ai-teacher/db";
import {
  createProviderForConfig,
  getFallbackModelIdentity,
  toLogicalProvider,
  type ModelIdentity,
} from "@ai-teacher/shared/services/provider-registry";
import { decrypt } from "@ai-teacher/shared/services/crypto";
import {
  resolveProviderConfig,
  resolveFallbackConfigs,
  type RawLlmConfig,
} from "@ai-teacher/shared/services/provider-select";

function resolveIdentity(
  config: RawLlmConfig,
  modelId = config.defaultModel,
): ModelIdentity {
  const provider = createProviderForConfig({
    provider: config.provider,
    apiKey: decrypt(config.encryptedKey),
    baseUrl: config.baseUrl ?? undefined,
  });
  return {
    model: provider(modelId),
    modelId,
    provider: toLogicalProvider(config.provider),
  };
}
export async function getProviderForJob(
  userId: string,
  llmConfigId?: string,
): Promise<{
  identity: ModelIdentity;
  fallback?: ModelIdentity;
  sandboxBaseUrl?: string;
}> {
  const { config } =
    process.env.MOCK_LLM === "true"
      ? { config: null }
      : await resolveProviderConfig(prisma, { userId, llmConfigId });
  if (!config)
    return { identity: getFallbackModelIdentity("deepseek-v4-flash") };
  const { fallbackConfig, fallbackModelId } = await resolveFallbackConfigs(
    prisma,
    config,
    userId,
  );
  return {
    identity: resolveIdentity(config),
    sandboxBaseUrl: config.baseUrl ?? undefined,
    fallback: fallbackModelId
      ? resolveIdentity(config, fallbackModelId)
      : fallbackConfig
        ? resolveIdentity(fallbackConfig)
        : undefined,
  };
}
