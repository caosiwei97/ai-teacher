import {
  streamText,
  stepCountIs,
  tool as aiTool,
  type LanguageModel,
} from "ai";
import type { Tool } from "ai";
import { z } from "zod";
import type {
  ToolDefinition,
  SubagentDefinition,
  AgentResult,
  ToolExecutionContext,
} from "../types";
import { getFallbackProvider } from "@ai-teacher/shared/services/provider-registry";

export function createDelegateTaskTool(
  subagents: SubagentDefinition[],
  toolLookup: {
    get: (name: string) => ToolDefinition | undefined;
    getAll: () => ToolDefinition[];
  },
  providerFn?: (modelId: string) => LanguageModel,
): ToolDefinition {
  const agentDescriptions = subagents
    .map((a) => `- ${a.name}: ${a.description}`)
    .join("\n");

  return {
    name: "delegateTask",
    description:
      "将任务委派给专业子 Agent 执行，可选子 Agent：assessment（出题评估）、research（资料检索）",
    inputSchema: z.object({
      agent: z.string().describe("子 Agent 名称（assessment 或 research）"),
      task: z.string().describe("任务描述，子 Agent 会独立执行"),
    }),
    execute: async (params, ctx) => {
      const p = params as { agent: string; task: string };

      const agentDef = subagents.find((a) => a.name === p.agent);
      if (!agentDef) {
        return {
          success: false,
          error: `未知的子 Agent：${p.agent}。可选：${agentDescriptions}`,
        };
      }

      const subModelId =
        ctx.modelIdentity?.modelId ?? agentDef.model ?? ctx.modelId;
      const subProvider = ctx.provider;

      // 子 Agent 生成埋点（phase=delegate-task，复用 ctx.obsCtx）
      const genHandle = ctx.obsCtx
        ? await ctx.obsCtx.startGeneration({
            phase: "delegate-task",
            provider: subProvider,
            modelId: subModelId,
            mode: "stream",
          })
        : undefined;

      // 子 Agent 的工具 ctx：继承父 ctx，但把 generation 归属指向当前子 Agent 生成
      const subToolCtx: ToolExecutionContext = {
        ...ctx,
        modelId: subModelId,
        currentGenerationId: genHandle?.generationId,
      };

      const subTools: Record<string, Tool> = {};
      for (const toolName of agentDef.tools) {
        const def = toolLookup.get(toolName);
        if (def) {
          subTools[toolName] = aiTool({
            description: def.description,
            inputSchema: def.inputSchema as z.ZodType<Record<string, unknown>>,
            execute: async (
              toolParams: Record<string, unknown>,
              options?: { toolCallId?: string },
            ) => {
              const toolHandle = ctx.obsCtx
                ? await ctx.obsCtx.startTool({
                    toolName: def.name,
                    generationId: genHandle?.generationId,
                    toolCallId: options?.toolCallId,
                  })
                : undefined;
              try {
                subToolCtx.abortSignal?.throwIfAborted();
                const toolResult = await def.execute(toolParams, subToolCtx);
                if (toolHandle && ctx.obsCtx) {
                  await ctx.obsCtx.finishTool(toolHandle, {
                    status: "success",
                  });
                }
                return toolResult;
              } catch (err) {
                if (toolHandle && ctx.obsCtx) {
                  await ctx.obsCtx.finishTool(toolHandle, {
                    status: "error",
                    errorMessage:
                      err instanceof Error ? err.message : String(err),
                  });
                }
                throw err;
              }
            },
          });
        }
      }

      try {
        const model =
          ctx.modelIdentity?.model ??
          (providerFn ?? getFallbackProvider())(subModelId);
        const result = streamText({
          model,
          abortSignal: ctx.abortSignal,
          system: agentDef.systemPrompt,
          prompt: p.task,
          tools: subTools,
          stopWhen: stepCountIs(agentDef.maxSteps),
        });

        const fullText = await result.text;
        const delegateUsage = await Promise.resolve(result.usage);

        if (genHandle && ctx.obsCtx) {
          await ctx.obsCtx.finishGeneration(genHandle, {
            usage: delegateUsage,
            status: "success",
          });
        }

        const agentResult: AgentResult = {
          content: fullText,
          steps: 0,
          toolCalls: [],
        };

        const summary = agentDef.toModelOutput(agentResult);

        return {
          success: true,
          content: summary,
        };
      } catch (e) {
        if (genHandle && ctx.obsCtx) {
          await ctx.obsCtx.finishGeneration(genHandle, {
            status: "error",
            errorMessage: e instanceof Error ? e.message : "子 Agent 执行失败",
          });
        }
        return {
          success: false,
          error: e instanceof Error ? e.message : "子 Agent 执行失败",
        };
      }
    },
    promptSnippet: `**delegateTask 工具**：你可以委派任务给专业子 Agent：
${agentDescriptions}

委派后你会收到子 Agent 的执行摘要，不会看到完整过程。适合用于：出练习题、评估答案、检索教学资料等。`,
    promptGuidelines: [
      "当你需要出练习题或评估学生时，委派给 assessment Agent",
      "当你需要补充教学资料时，委派给 research Agent",
      "委派的 task 参数要清晰具体，描述你期望子 Agent 完成什么",
      "不要频繁委派，只在确实需要专业处理时使用",
    ],
  };
}
