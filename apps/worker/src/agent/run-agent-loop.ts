import {
  streamText,
  generateText,
  stepCountIs,
  type LanguageModel,
  type LanguageModelUsage,
  type ModelMessage,
  type Tool,
} from "ai";
import {
  createSSEEvent,
  getModelContextWindow,
  SSEEventType,
} from "@ai-teacher/shared";
import type { LogicalProvider } from "@ai-teacher/shared/services/provider-registry";
import type { TurnTraceContext } from "@ai-teacher/shared/services/observability";
import { StreamingBlockParser } from "../streaming/block-parser";
import { LoopDetector } from "./loop-detector";
import {
  calibratePromptBreakdown,
  estimatePromptBreakdown,
  type PromptToolDescriptor,
} from "./context-breakdown";
import type { ToolExecutionContext } from "./types";

export interface AgentLoopOptions {
  model: LanguageModel;
  system: string;
  messages: ModelMessage[];
  tools: Record<string, Tool>;
  promptTools?: PromptToolDescriptor[];
  currentNodeId?: string;
  publisher: { publish: (channel: string, message: string) => Promise<number> };
  channel: string;
  maxSteps?: number;
  timeoutMs?: number;
  abortSignal?: AbortSignal;
  fallbackModel?: LanguageModel;
  fallbackProviderModel?: { model: LanguageModel };
  // 可观测埋点
  obsCtx?: TurnTraceContext;
  toolCtx?: ToolExecutionContext;
  provider?: LogicalProvider;
  modelId?: string;
  fallbackProvider?: LogicalProvider;
  fallbackModelId?: string;
}

export interface AgentLoopResult {
  assistantText: string;
  toolResults: Array<{ toolName: string; result: unknown }>;
  steps: number;
  stopReason: "no-tool-call" | "max-steps" | "timeout" | "aborted";
}

function createUsageSSEEvent(
  usage: LanguageModelUsage,
  model: LanguageModel,
  estimatedBreakdown: ReturnType<typeof estimatePromptBreakdown>,
): string {
  const modelId = typeof model === "string" ? model : model.modelId;
  const provider = typeof model === "string" ? undefined : model.provider;

  return createSSEEvent(SSEEventType.Usage, {
    data: {
      usage,
      modelId,
      provider,
      contextWindow: getModelContextWindow(modelId),
      contextBreakdown: calibratePromptBreakdown(
        estimatedBreakdown,
        usage.inputTokens ?? 0,
      ),
    },
  });
}

export async function runAgentLoop(
  opts: AgentLoopOptions,
): Promise<AgentLoopResult> {
  const {
    model,
    system,
    messages,
    tools,
    publisher,
    channel,
    maxSteps = 7,
    timeoutMs = 120_000,
  } = opts;
  const promptTools =
    opts.promptTools ??
    Object.entries(tools).map(([name, tool]) => ({
      name,
      description: tool.description,
    }));

  let currentMessages: ModelMessage[] = [...messages];
  let assistantText = "";
  const allToolResults: Array<{ toolName: string; result: unknown }> = [];
  let step = 0;
  let stopReason: AgentLoopResult["stopReason"] = "no-tool-call";
  const loopDetector = new LoopDetector();

  const deadline = Date.now() + timeoutMs;

  for (step = 0; step < maxSteps; step++) {
    if (opts.abortSignal?.aborted) {
      stopReason = "aborted";
      break;
    }
    if (Date.now() > deadline) {
      stopReason = "timeout";
      break;
    }

    const stepT0 = Date.now();
    await publisher.publish(
      channel,
      createSSEEvent(SSEEventType.StepStart, { step, total: maxSteps, t0: stepT0 }),
    );

    let stepText = "";
    let stepHasToolCall = false;
    const stepToolResults: Array<{ toolName: string; result: unknown }> = [];
    let nextMessages: ModelMessage[] | null = null;
    let circuitBroken = false;
    const estimatedBreakdown = estimatePromptBreakdown({
      system,
      messages: currentMessages,
      tools: promptTools,
    });

    const genHandle =
      opts.obsCtx && opts.provider && opts.modelId
        ? await opts.obsCtx.startGeneration({
            phase: "agent-loop",
            provider: opts.provider,
            modelId: opts.modelId,
            mode: "stream",
            stepIndex: step,
          })
        : undefined;
    if (genHandle && opts.toolCtx) {
      opts.toolCtx.currentGenerationId = genHandle.generationId;
    }

    const result = streamText({
      model,
      system,
      messages: currentMessages,
      tools,
      stopWhen: stepCountIs(1),
      abortSignal: opts.abortSignal,
      onFinish: async ({ totalUsage }) => {
        if (totalUsage) {
          await publisher.publish(
            channel,
            createUsageSSEEvent(totalUsage, model, estimatedBreakdown),
          );
        }
        if (genHandle && opts.obsCtx) {
          await opts.obsCtx.finishGeneration(genHandle, {
            usage: totalUsage,
            status: opts.abortSignal?.aborted ? "aborted" : "success",
            estimatedBreakdown,
          });
        }
      },
    });

    try {
      let blockParser: StreamingBlockParser | null = null;
      let streamingToolName: string | null = null;
      const annotateBlock = (block: unknown) => {
        if (
          opts.currentNodeId &&
          block &&
          typeof block === "object" &&
          (block as { type?: unknown }).type === "interactive" &&
          !(block as { nodeId?: unknown }).nodeId
        ) {
          return { ...block, nodeId: opts.currentNodeId };
        }
        return block;
      };

      for await (const event of result.fullStream) {
        if (opts.abortSignal?.aborted) {
          stopReason = "aborted";
          break;
        }
        if (Date.now() > deadline) {
          stopReason = "timeout";
          break;
        }

        const eventType = event.type as string;

        if (eventType === "reasoning-delta" && "text" in event) {
          const delta = (event as { text: string }).text;
          await publisher.publish(
            channel,
            createSSEEvent(SSEEventType.ReasoningDelta, { step, text: delta }),
          );
        } else if (eventType === "text-delta" && "text" in event) {
          const text = (event as { text: string }).text;
          stepText += text;
          await publisher.publish(
            channel,
            createSSEEvent(SSEEventType.TextDelta, { content: text }),
          );
        } else if (eventType === "tool-input-start" && "toolName" in event) {
          const toolName = (event as { toolName: string }).toolName;
          if (toolName === "renderUI") {
            streamingToolName = toolName;
            blockParser = new StreamingBlockParser({
              onBlock: async (block, index) => {
                await publisher.publish(
                  channel,
                  createSSEEvent(SSEEventType.UiBlockDelta, {
                    data: { block: annotateBlock(block), index },
                  }),
                );
              },
            });
            await publisher.publish(
              channel,
              createSSEEvent(SSEEventType.UiStreamStart, { data: {} }),
            );
          }
        } else if (
          eventType === "tool-input-delta" &&
          "inputTextDelta" in event
        ) {
          if (streamingToolName === "renderUI" && blockParser) {
            blockParser.feed(
              (event as { inputTextDelta: string }).inputTextDelta,
            );
          }
        } else if (
          eventType === "tool-input-available" ||
          eventType === "tool-input-end"
        ) {
          if (blockParser) {
            blockParser.flush();
            blockParser = null;
            streamingToolName = null;
          }
        } else if (eventType === "tool-call" && "toolName" in event) {
          stepHasToolCall = true;
          const tcEvent = event as { toolName: string; input: unknown };
          const detection = loopDetector.check({
            toolName: tcEvent.toolName,
            args: (tcEvent.input as Record<string, unknown>) ?? {},
          });
          if (detection) {
            if (loopDetector.shouldCircuitBreak()) {
              await publisher.publish(
                channel,
                createSSEEvent(SSEEventType.Error, {
                  data: { message: `检测到循环调用（${detection.toolName}），已停止。请换个方式提问。` },
                }),
              );
              stopReason = "aborted";
              circuitBroken = true;
              break;
            }
            loopDetector.recordCorrection();
            await publisher.publish(
              channel,
              createSSEEvent(SSEEventType.LoopWarning, {
                type: detection.type,
                toolName: detection.toolName,
                step,
              }),
            );
            currentMessages.push({
              role: "system",
              content: `你连续重复调用了 ${detection.toolName}，请换思路或直接用已有信息回答。`,
            });
          }
          await publisher.publish(
            channel,
            createSSEEvent(SSEEventType.ToolCall, {
              data: {
                toolName: tcEvent.toolName,
                input: tcEvent.input,
              },
            }),
          );
        } else if (eventType === "tool-result" && "toolName" in event) {
          const toolEvent = event as unknown as {
            toolName: string;
            output: unknown;
          };
          stepToolResults.push({
            toolName: toolEvent.toolName,
            result: toolEvent.output,
          });
          await publisher.publish(
            channel,
            createSSEEvent(SSEEventType.ToolResult, {
              data: { toolName: toolEvent.toolName, result: toolEvent.output },
            }),
          );
          await publishToolSideEffects(publisher, channel, toolEvent);
        } else if (eventType === "error" && "error" in event) {
          throw (event as { error: unknown }).error;
        }
      }

      const response = await result.response;
      const sanitized = JSON.parse(
        JSON.stringify(response.messages),
      ) as ModelMessage[];
      nextMessages = sanitized;
    } catch (err) {
      // 流式失败：若 onFinish 未触发则补写终态（idempotent：aggregatedAt 守卫防重复）
      if (genHandle && opts.obsCtx) {
        const isAborted = opts.abortSignal?.aborted;
        await opts.obsCtx.finishGeneration(genHandle, {
          status: isAborted ? "aborted" : "error",
          errorMessage: err instanceof Error ? err.message : String(err),
          estimatedBreakdown,
        });
      }
      const failover = await degradeStep({
        err,
        step,
        system,
        messages: currentMessages,
        tools,
        promptTools,
        publisher,
        channel,
        mainModel: model,
        fallbackModel: opts.fallbackModel,
        fallbackProviderModel: opts.fallbackProviderModel,
        abortSignal: opts.abortSignal,
        obsCtx: opts.obsCtx,
        toolCtx: opts.toolCtx,
        provider: opts.provider,
        modelId: opts.modelId,
        fallbackProvider: opts.fallbackProvider,
        fallbackModelId: opts.fallbackModelId,
        estimatedBreakdown,
      });
      stepText = failover.text;
      stepHasToolCall = failover.hasToolCall;
      stepToolResults.push(...failover.toolResults);
      nextMessages = failover.responseMessages;
    } finally {
      if (opts.toolCtx) {
        opts.toolCtx.currentGenerationId = undefined;
      }
    }

    assistantText += stepText;
    allToolResults.push(...stepToolResults);

    await publisher.publish(
      channel,
      createSSEEvent(SSEEventType.StepEnd, { step, durationMs: Date.now() - stepT0 }),
    );

    if (circuitBroken) {
      break;
    }

    if (opts.abortSignal?.aborted) {
      stopReason = "aborted";
      break;
    }

    if (!stepHasToolCall) {
      stopReason = "no-tool-call";
      break;
    }

    if (
      stepToolResults.some(
        (r) => r.toolName === "askQuestion" || r.toolName === "generateRoadmap",
      )
    ) {
      break;
    }

    if (step === maxSteps - 1) {
      stopReason = "max-steps";
      break;
    }

    if (nextMessages) {
      const sanitized = JSON.parse(
        JSON.stringify(nextMessages),
      ) as ModelMessage[];
      currentMessages = [...currentMessages, ...sanitized];
    }
  }

  return {
    assistantText,
    toolResults: allToolResults,
    steps: step + 1,
    stopReason,
  };
}

interface DegradedStep {
  text: string;
  hasToolCall: boolean;
  toolResults: Array<{ toolName: string; result: unknown }>;
  responseMessages: ModelMessage[] | null;
}

async function degradeStep(opts: {
  err: unknown;
  step: number;
  system: string;
  messages: ModelMessage[];
  tools: Record<string, Tool>;
  promptTools: PromptToolDescriptor[];
  publisher: { publish: (channel: string, message: string) => Promise<number> };
  channel: string;
  mainModel: LanguageModel;
  fallbackModel?: LanguageModel;
  fallbackProviderModel?: { model: LanguageModel };
  abortSignal?: AbortSignal;
  obsCtx?: TurnTraceContext;
  toolCtx?: ToolExecutionContext;
  provider?: LogicalProvider;
  modelId?: string;
  fallbackProvider?: LogicalProvider;
  fallbackModelId?: string;
  estimatedBreakdown: ReturnType<typeof estimatePromptBreakdown>;
}): Promise<DegradedStep> {
  const { err } = opts;
  const reason = err instanceof Error ? err.message : String(err);
  const { publisher, channel, step, estimatedBreakdown } = opts;

  // ① 非流式 generateText（主 model）
  const mainGenHandle =
    opts.obsCtx && opts.provider && opts.modelId
      ? await opts.obsCtx.startGeneration({
          phase: "agent-loop-fallback",
          provider: opts.provider,
          modelId: opts.modelId,
          mode: "generate",
          stepIndex: step,
        })
      : undefined;
  try {
    await publisher.publish(
      channel,
      createSSEEvent(SSEEventType.Failover, {
        from: "stream",
        to: "non-stream",
        reason,
        step,
      }),
    );
    const gen = await generateText({
      model: opts.mainModel,
      system: opts.system,
      messages: opts.messages,
      tools: opts.tools,
      stopWhen: stepCountIs(1),
      abortSignal: opts.abortSignal,
    });
    if (mainGenHandle && opts.obsCtx) {
      await opts.obsCtx.finishGeneration(mainGenHandle, {
        usage: gen.usage,
        status: opts.abortSignal?.aborted ? "aborted" : "success",
        estimatedBreakdown,
      });
    }
    if (gen.text) {
      await publisher.publish(
        channel,
        createSSEEvent(SSEEventType.TextDelta, { content: gen.text }),
      );
    }
    if (gen.usage) {
      await publisher.publish(
        channel,
        createUsageSSEEvent(gen.usage, opts.mainModel, estimatedBreakdown),
      );
    }
    const toolResults = gen.toolResults.map((tr) => ({
      toolName: tr.toolName,
      result: tr.output,
    }));
    for (const tr of gen.toolResults) {
      const toolEvent = { toolName: tr.toolName, output: tr.output };
      await publisher.publish(
        channel,
        createSSEEvent(SSEEventType.ToolCall, {
          data: { toolName: tr.toolName, input: tr.input },
        }),
      );
      await publisher.publish(
        channel,
        createSSEEvent(SSEEventType.ToolResult, {
          data: { toolName: tr.toolName, result: tr.output },
        }),
      );
      await publishToolSideEffects(publisher, channel, toolEvent);
    }
    return {
      text: gen.text,
      hasToolCall: gen.toolCalls.length > 0,
      toolResults,
      responseMessages: JSON.parse(
        JSON.stringify(gen.response.messages),
      ) as ModelMessage[],
    };
  } catch (mainErr) {
    if (mainGenHandle && opts.obsCtx) {
      await opts.obsCtx.finishGeneration(mainGenHandle, {
        status: opts.abortSignal?.aborted ? "aborted" : "error",
        errorMessage: mainErr instanceof Error ? mainErr.message : String(mainErr),
        estimatedBreakdown,
      });
    }
    // 非流式也失败，继续降级到 fallback model
  }

  // ② fallback model（非流式 generateText）
  const fallbackModel =
    opts.fallbackModel ?? opts.fallbackProviderModel?.model;
  if (fallbackModel) {
    // 切换 toolCtx 的 generation 归属到 fallback 生成
    const fbGenHandle =
      opts.obsCtx && opts.fallbackProvider && opts.fallbackModelId
        ? await opts.obsCtx.startGeneration({
            phase: "agent-loop-fallback",
            provider: opts.fallbackProvider,
            modelId: opts.fallbackModelId,
            mode: "generate",
            stepIndex: step,
          })
        : undefined;
    const prevGenId = opts.toolCtx?.currentGenerationId;
    if (fbGenHandle && opts.toolCtx) {
      opts.toolCtx.currentGenerationId = fbGenHandle.generationId;
    }
    try {
      await publisher.publish(
        channel,
        createSSEEvent(SSEEventType.Failover, {
          from: "non-stream",
          to: "fallback-model",
          reason,
          step,
        }),
      );
      const gen = await generateText({
        model: fallbackModel,
        system: opts.system,
        messages: opts.messages,
        tools: opts.tools,
        stopWhen: stepCountIs(1),
        abortSignal: opts.abortSignal,
      });
      if (fbGenHandle && opts.obsCtx) {
        await opts.obsCtx.finishGeneration(fbGenHandle, {
          usage: gen.usage,
          status: opts.abortSignal?.aborted ? "aborted" : "success",
          estimatedBreakdown,
        });
      }
      if (gen.text) {
        await publisher.publish(
          channel,
          createSSEEvent(SSEEventType.TextDelta, { content: gen.text }),
        );
      }
      if (gen.usage) {
        await publisher.publish(
          channel,
          createUsageSSEEvent(gen.usage, fallbackModel, estimatedBreakdown),
        );
      }
      const toolResults = gen.toolResults.map((tr) => ({
        toolName: tr.toolName,
        result: tr.output,
      }));
      for (const tr of gen.toolResults) {
        const toolEvent = { toolName: tr.toolName, output: tr.output };
        await publisher.publish(
          channel,
          createSSEEvent(SSEEventType.ToolCall, {
            data: { toolName: tr.toolName, input: tr.input },
          }),
        );
        await publisher.publish(
          channel,
          createSSEEvent(SSEEventType.ToolResult, {
            data: { toolName: tr.toolName, result: tr.output },
          }),
        );
        await publishToolSideEffects(publisher, channel, toolEvent);
      }
      return {
        text: gen.text,
        hasToolCall: gen.toolCalls.length > 0,
        toolResults,
        responseMessages: JSON.parse(
          JSON.stringify(gen.response.messages),
        ) as ModelMessage[],
      };
    } catch (fbErr) {
      if (fbGenHandle && opts.obsCtx) {
        await opts.obsCtx.finishGeneration(fbGenHandle, {
          status: opts.abortSignal?.aborted ? "aborted" : "error",
          errorMessage: fbErr instanceof Error ? fbErr.message : String(fbErr),
          estimatedBreakdown,
        });
      }
      // fallback 也失败，继续抛出原始错误
    } finally {
      if (opts.toolCtx) {
        opts.toolCtx.currentGenerationId = prevGenId;
      }
    }
  }

  // 所有降级均失败，抛出原始错误
  throw err;
}

async function publishToolSideEffects(
  publisher: { publish: (channel: string, message: string) => Promise<number> },
  channel: string,
  toolEvent: { toolName: string; output: unknown },
) {
  const output = toolEvent.output as Record<string, unknown>;

  if (toolEvent.toolName === "renderUI") {
    if (output.uiBlocks && Array.isArray(output.uiBlocks)) {
      await publisher.publish(
        channel,
        createSSEEvent(SSEEventType.UiBlocks, {
          data: { uiBlocks: output.uiBlocks },
        }),
      );
    }
  } else if (toolEvent.toolName === "pushCode") {
    if (output.code) {
      await publisher.publish(
        channel,
        createSSEEvent(SSEEventType.CodePush, {
          data: {
            code: output.code,
            language: output.language,
            instruction: output.instruction,
          },
        }),
      );
    }
  } else if (toolEvent.toolName === "askQuestion") {
    if (output.questions && Array.isArray(output.questions)) {
      await publisher.publish(
        channel,
        createSSEEvent(SSEEventType.AskQuestion, {
          data: {
            questions: output.questions,
            question: output.question,
            nodeId: output.nodeId,
          },
        }),
      );
    }
  } else if (toolEvent.toolName === "assessMastery") {
    if (output.roadmapUpdate) {
      await publisher.publish(
        channel,
        createSSEEvent(SSEEventType.RoadmapUpdated, {
          data: { nodes: (output.roadmapUpdate as { nodes: unknown[] }).nodes },
        }),
      );
    }
    if (output.sessionUpdate) {
      await publisher.publish(
        channel,
        createSSEEvent(SSEEventType.SessionUpdated, {
          data: output.sessionUpdate,
        }),
      );
    }
  } else if (toolEvent.toolName === "generateRoadmap") {
    if (output.roadmapUpdate) {
      await publisher.publish(
        channel,
        createSSEEvent(SSEEventType.RoadmapUpdated, {
          data: { nodes: (output.roadmapUpdate as { nodes: unknown[] }).nodes },
        }),
      );
    }
    if (output.sessionUpdate) {
      await publisher.publish(
        channel,
        createSSEEvent(SSEEventType.SessionUpdated, {
          data: output.sessionUpdate,
        }),
      );
    }
  }
}
