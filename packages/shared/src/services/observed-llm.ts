import {
  generateText,
  generateObject,
  type ModelMessage,
  type Tool,
  type LanguageModelUsage,
} from "ai";
import type { z } from "zod";
import type { ModelIdentity } from "./provider-registry";
import type { LlmPhase, TurnTraceContext } from "./observability";
import type { PromptContextBreakdown } from "../index";

// 取消时立即结束等待。即使底层提供方忽略信号，也继续接收其迟到的拒绝。
export function waitForModel<T>(
  call: PromiseLike<T>,
  signal?: AbortSignal,
): Promise<T> {
  if (!signal) return Promise.resolve(call);
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    Promise.resolve(call)
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", abort));
  });
}

interface Observation {
  identity: ModelIdentity;
  phase: LlmPhase;
  obsCtx?: Pick<TurnTraceContext, "startGeneration" | "finishGeneration">;
  stepIndex?: number;
  estimatedBreakdown?: PromptContextBreakdown;
  toolCtx?: { currentGenerationId?: string };
}

export async function observeGeneration<
  T extends { usage?: LanguageModelUsage },
>(
  {
    identity,
    phase,
    obsCtx,
    stepIndex,
    toolCtx,
    estimatedBreakdown,
  }: Observation,
  mode: "stream" | "generate" | "object",
  signal: AbortSignal | undefined,
  call: () => Promise<T>,
): Promise<T> {
  const { provider, modelId } = identity;
  const handle = await obsCtx?.startGeneration({
    phase,
    provider,
    modelId,
    mode,
    stepIndex,
  });
  let result: T | undefined;
  let errorMessage: string | undefined;
  try {
    if (toolCtx) toolCtx.currentGenerationId = handle?.generationId;
    signal?.throwIfAborted();
    result =
      mode === "stream" ? await call() : await waitForModel(call(), signal);
    return result;
  } catch (error) {
    errorMessage = error instanceof Error ? error.message : String(error);
    throw error;
  } finally {
    if (toolCtx) toolCtx.currentGenerationId = undefined;
    if (handle)
      await obsCtx?.finishGeneration(handle, {
        usage: result?.usage,
        status: signal?.aborted ? "aborted" : result ? "success" : "error",
        errorMessage,
        estimatedBreakdown,
      });
  }
}

export function observedGenerateText(
  trace: Observation,
  options: {
    system: string;
    abortSignal?: AbortSignal;
    maxRetries?: number;
    tools?: Record<string, Tool>;
  } & ({ prompt: string } | { messages: ModelMessage[] }),
): ReturnType<typeof generateText> {
  return observeGeneration(trace, "generate", options.abortSignal, () =>
    generateText({ ...options, model: trace.identity.model }),
  );
}

export function observedGenerateObject<T>(
  trace: Observation,
  options: {
    schema: z.ZodType<T>;
    system: string;
    prompt: string;
    abortSignal?: AbortSignal;
  },
) {
  return observeGeneration(trace, "object", options.abortSignal, () =>
    generateObject({ ...options, model: trace.identity.model }),
  );
}
