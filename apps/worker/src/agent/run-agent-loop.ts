import {
  observeGeneration,
  waitForModel,
  observedGenerateText,
} from "@ai-teacher/shared/services/observed-llm";
import { publishToolSideEffects } from "./tool-side-effects";
import { bindNode, type TurnEntry } from "./turn-ui";
import type { UIBlock } from "@ai-teacher/shared";

import {
  streamText,
  stepCountIs,
  type LanguageModelUsage,
  type ModelMessage,
  type Tool,
} from "ai";
import {
  createSSEEvent,
  getModelContextWindow,
  SSEEventType,
} from "@ai-teacher/shared";
import type { ModelIdentity } from "@ai-teacher/shared/services/provider-registry";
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
  identity: ModelIdentity;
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
  fallback?: ModelIdentity;
  sendUi?: (type: SSEEventType, data: unknown) => Promise<number>;
  stopTools?: readonly string[];
  obsCtx?: TurnTraceContext;
  toolCtx?: ToolExecutionContext;
}

export interface AgentLoopResult {
  assistantText: string;
  toolResults: TurnEntry[];
  incompleteUi?: boolean;
  streamedBlockCount?: number;
  steps: number;
  stopReason:
    | "aborted"
    | "circuit-broken"
    | "timeout"
    | "no-tool-call"
    | "stop-tool"
    | "max-steps";
}
export type StepOutcome =
  | { kind: "next"; messages: ModelMessage[] }
  | { kind: "stop"; reason: AgentLoopResult["stopReason"] };

function createUsageSSEEvent(
  usage: LanguageModelUsage,
  { modelId, provider }: ModelIdentity,
  estimatedBreakdown: ReturnType<typeof estimatePromptBreakdown>,
): string {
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

class ModelFailure extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
  }
}

export async function runAgentLoop(
  opts: AgentLoopOptions,
): Promise<AgentLoopResult> {
  const {
    identity,
    system,
    publisher,
    channel,
    obsCtx,
    toolCtx,
    maxSteps = 7,
    timeoutMs = 120000,
    stopTools = ["askQuestion", "generateRoadmap"],
  } = opts;
  const messages = [...opts.messages];
  const detector = new LoopDetector();
  const controller = new AbortController();
  const signal = controller.signal;
  let circuitBroken = false;
  const abort = () => controller.abort();
  opts.abortSignal?.addEventListener("abort", abort, { once: true });
  if (opts.abortSignal?.aborted) abort();
  const timer = setTimeout(abort, timeoutMs);
  if (timeoutMs <= 0) abort();
  const originalSignal = toolCtx?.abortSignal;
  if (toolCtx) toolCtx.abortSignal = signal;
  const turn: AgentLoopResult = {
    assistantText: "",
    steps: 0,
    stopReason: "max-steps",
    toolResults: [],
  };
  const send = (type: SSEEventType, data: unknown) =>
    publisher.publish(channel, createSSEEvent(type, { data }));
  const sendUi = opts.sendUi ?? send;
  let streaming = false,
    blockIndex = 0,
    streamOffset = 0;
  let deferBlocks = false;
  async function delta(block: UIBlock) {
    // 评分与渲染可能并行。模式处理器确认落库分数后，按原顺序发出评分卡和后续块。
    if (block.type === "interviewScore") deferBlocks = true;
    if (deferBlocks) return;
    if (!streaming) {
      await sendUi(SSEEventType.UiStreamStart, {});
      streaming = true;
    }
    await sendUi(SSEEventType.UiBlockDelta, {
      block: bindNode(block, opts.currentNodeId),
      index: blockIndex++,
    });
  }
  async function streamTextBlock(end = turn.assistantText.length) {
    const content = turn.assistantText.slice(streamOffset, end);
    if (content.trim()) await delta({ type: "text", content });
    streamOffset = Math.max(end, streamOffset);
  }
  function interrupted() {
    if (opts.abortSignal?.aborted) return "aborted";
    if (circuitBroken) return "circuit-broken";
    if (signal.aborted) return "timeout";
  }

  async function runStep(step: number): Promise<StepOutcome> {
    const estimatedBreakdown = estimatePromptBreakdown({
      system,
      messages,
      tools:
        opts.promptTools ??
        Object.entries(opts.tools).map(([name, t]) => ({
          name,
          description: t.description,
        })),
    });
    const calls = new Map<string, string>();
    const completed = new Set<string>();
    const pendingUi = new Set<string>();
    function noteCall(name: string, id: string) {
      calls.set(id, name);
      if (name === "renderUI") pendingUi.add(id);
    }
    const corrections: ModelMessage[] = [];
    let committed = false;
    let publishFailure: Error | undefined;
    const emitText = async (content: string) => {
      turn.assistantText += content;
      await publisher.publish(
        channel,
        createSSEEvent(SSEEventType.TextDelta, { content }),
      );
    };
    const parsed = new Map<string, number>();
    const renderOffsets = new Map<string, number>();
    async function record(toolName: string, output: unknown, id: string) {
      if (calls.get(id) === toolName) completed.add(toolName);
      if (toolName === "renderUI") {
        const result = output as { success?: boolean; uiBlocks?: UIBlock[] };
        if (
          result?.success !== false &&
          Array.isArray(result?.uiBlocks) &&
          result.uiBlocks.length
        )
          pendingUi.delete(id);
        else turn.incompleteUi = true;
      }
      turn.toolResults.push({
        toolName,
        result: output,
        textOffset: renderOffsets.get(id) ?? turn.assistantText.length,
      });
      await send(SSEEventType.ToolResult, { toolName, result: output });
      if (toolName === "renderUI") {
        const blocks = (output as { uiBlocks?: UIBlock[] })?.uiBlocks ?? [];
        if (blocks.length && !parsed.has(id))
          await streamTextBlock(renderOffsets.get(id));
        for (const block of blocks.slice(parsed.get(id) ?? 0))
          await delta(block);
      }
      await publishToolSideEffects(publisher, channel, { toolName, output });
    }

    async function attempt(target: ModelIdentity, stream: boolean) {
      // SDK 可在消费者读到 tool-call 前执行工具。关闭旧尝试后，迟到的回调也不能启动工具。
      let active = true;
      const tools: Record<string, Tool> = {};
      for (const [toolName, def] of Object.entries(opts.tools)) {
        const execute = def.execute;
        if (!execute) {
          tools[toolName] = def;
          continue;
        }
        tools[toolName] = {
          ...def,
          execute: async (input, options) => {
            signal.throwIfAborted();
            if (!active) throw new Error("生成已结束");
            committed = true;
            const detection = detector.check({ toolName, args: input ?? {} });
            if (detection) {
              if (detector.shouldCircuitBreak()) {
                circuitBroken = true;
                abort();
                signal.throwIfAborted();
              }
              detector.recordCorrection();
              try {
                await send(SSEEventType.LoopWarning, { ...detection, step });
              } catch (error) {
                publishFailure = new Error("循环警告发布失败", {
                  cause: error,
                });
                throw publishFailure;
              }
              corrections.push({
                role: "system",
                content: `重复调用了 ${toolName}，请换思路或用已有信息回答。`,
              });
              return {
                success: false,
                error: "重复调用已拦截，请调整参数或直接回答",
              };
            }
            return execute(input, options);
          },
        };
      }
      const options = {
        system,
        messages,
        tools,
        abortSignal: signal,
        maxRetries: 0,
      };
      const trace = {
        identity: target,
        obsCtx,
        toolCtx,
        stepIndex: step,
        estimatedBreakdown,
      };
      try {
        if (!stream) {
          const gen = await observedGenerateText(
            { ...trace, phase: "agent-loop-fallback" },
            options,
          ).catch((error) => {
            throw new ModelFailure(error);
          });
          committed = true;
          if (publishFailure) throw publishFailure;
          signal.throwIfAborted();
          if (gen.text) await emitText(gen.text);
          for (const tc of gen.toolCalls) {
            noteCall(tc.toolName, tc.toolCallId);
            await send(SSEEventType.ToolCall, {
              toolName: tc.toolName,
              input: tc.input,
            });
          }
          for (const tr of gen.toolResults)
            await record(tr.toolName, tr.output, tr.toolCallId);
          if (gen.usage)
            await publisher.publish(
              channel,
              createUsageSSEEvent(gen.usage, target, estimatedBreakdown),
            );
          return gen.response.messages;
        }

        const response = await observeGeneration(
          { ...trace, phase: "agent-loop" },
          "stream",
          signal,
          async () => {
            const parsers = new Map<string, StreamingBlockParser>();
            const pending: UIBlock[] = [];
            let result;
            try {
              result = streamText({
                ...options,
                model: target.model,
                stopWhen: stepCountIs(1),
                onError: () => {},
              });
            } catch (error) {
              throw new ModelFailure(error);
            }
            const iterator = result.fullStream[Symbol.asyncIterator]();
            // 部分提供方在收到取消后仍不结束读取，不能继续等待下一个分片。
            try {
              while (true) {
                signal.throwIfAborted();
                const part = await waitForModel(iterator.next(), signal).catch(
                  (error) => {
                    throw new ModelFailure(error);
                  },
                );
                if (part.done) break;
                const event = part.value;
                if (publishFailure) throw publishFailure;
                signal.throwIfAborted();
                if (event.type === "error") throw new ModelFailure(event.error);
                if (event.type === "abort") {
                  abort();
                  signal.throwIfAborted();
                }
                // SDK 在请求发出前生成这两个事件，此时模型还没有输出。
                if (event.type === "start" || event.type === "start-step")
                  continue;
                committed = true;
                switch (event.type) {
                  case "text-delta":
                    await emitText(event.text);
                    break;
                  case "reasoning-delta":
                    await send(SSEEventType.ReasoningDelta, {
                      step,
                      text: event.text,
                    });
                    break;
                  case "tool-input-start":
                    if (event.toolName === "renderUI") {
                      pendingUi.add(event.id);
                      renderOffsets.set(event.id, turn.assistantText.length);
                      await streamTextBlock();
                      parsers.set(
                        event.id,
                        new StreamingBlockParser({
                          onBlock: (block) => pending.push(block),
                        }),
                      );
                    }
                    break;
                  case "tool-input-delta":
                  case "tool-input-end": {
                    const parser = parsers.get(event.id);
                    if (!parser) break;
                    if (event.type === "tool-input-delta")
                      parser.feed(event.delta);
                    else {
                      parser.flush();
                      parsers.delete(event.id);
                    }
                    for (const block of pending.splice(0)) {
                      await delta(block);
                      parsed.set(event.id, (parsed.get(event.id) ?? 0) + 1);
                    }
                    break;
                  }
                  case "tool-call":
                    if (
                      event.toolName === "renderUI" &&
                      !renderOffsets.has(event.toolCallId)
                    ) {
                      renderOffsets.set(
                        event.toolCallId,
                        turn.assistantText.length,
                      );
                    }
                    noteCall(event.toolName, event.toolCallId);
                    await send(SSEEventType.ToolCall, {
                      toolName: event.toolName,
                      input: event.input,
                    });
                    break;
                  case "tool-error":
                    if (event.toolName === "renderUI") turn.incompleteUi = true;
                    break;
                  case "tool-result":
                    if (event.preliminary) break;
                    await record(
                      event.toolName,
                      event.output,
                      event.toolCallId,
                    );
                    break;
                }
              }
              signal.throwIfAborted();
              const response = await waitForModel(result.response, signal);
              return {
                messages: response.messages,
                usage: await waitForModel(result.totalUsage, signal),
              };
            } finally {
              void iterator.return?.().catch(() => {});
            }
          },
        );
        if (response.usage)
          await publisher.publish(
            channel,
            createUsageSSEEvent(response.usage, target, estimatedBreakdown),
          );
        return response.messages;
      } finally {
        active = false;
      }
    }

    const targets = [
      identity,
      identity,
      ...(opts.fallback ? [opts.fallback] : []),
    ];
    let next: ModelMessage[] = [];
    for (const [index, target] of targets.entries()) {
      try {
        next = await attempt(target, index === 0);
        break;
      } catch (error) {
        if (publishFailure) throw publishFailure;
        if (
          signal.aborted &&
          (error === signal.reason || error instanceof ModelFailure)
        )
          break;
        if (
          !(error instanceof ModelFailure) ||
          committed ||
          index === targets.length - 1
        )
          throw error;
        await send(SSEEventType.Failover, {
          step,
          from: index ? "non-stream" : "stream",
          to: index ? "fallback-model" : "non-stream",
          reason: error.message,
        });
      }
    }
    if (pendingUi.size) turn.incompleteUi = true;
    const reason =
      interrupted() ??
      (!calls.size
        ? "no-tool-call"
        : stopTools.some((name) => completed.has(name))
          ? "stop-tool"
          : step + 1 >= maxSteps
            ? "max-steps"
            : undefined);
    return reason
      ? { kind: "stop", reason }
      : {
          kind: "next",
          messages: [...JSON.parse(JSON.stringify(next)), ...corrections],
        };
  }

  try {
    for (let step = 0; step < maxSteps; step++) {
      const stopped = interrupted();
      if (stopped) {
        turn.stopReason = stopped;
        break;
      }
      const t0 = Date.now();
      await send(SSEEventType.StepStart, { step, total: maxSteps, t0 });
      turn.steps++;
      const outcome = await runStep(step);
      await send(SSEEventType.StepEnd, { step, durationMs: Date.now() - t0 });
      if (outcome.kind === "stop") {
        turn.stopReason = interrupted() ?? outcome.reason;
        break;
      }
      messages.push(...outcome.messages);
    }
    if (streaming) await streamTextBlock();
    turn.streamedBlockCount = blockIndex;
    turn.stopReason = interrupted() ?? turn.stopReason;
    return turn;
  } finally {
    clearTimeout(timer);
    opts.abortSignal?.removeEventListener("abort", abort);
    if (toolCtx) toolCtx.abortSignal = originalSignal;
  }
}
