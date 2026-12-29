import { tool as aiTool, type Tool } from "ai";
import { z } from "zod";
import type { ToolDefinition, ToolExecutionContext } from "../types";
import type { PromptToolDescriptor } from "../context-breakdown";
export function buildToolsRecord(
  toolDefs: ToolDefinition[],
  ctx: ToolExecutionContext,
): Record<string, Tool> {
  const result: Record<string, Tool> = {};
  for (const def of toolDefs) {
    result[def.name] = aiTool({
      description: def.description,
      inputSchema: def.inputSchema as z.ZodType<Record<string, unknown>>,
      execute: async (
        params: Record<string, unknown>,
        options?: { toolCallId?: string; abortSignal?: AbortSignal },
      ) => {
        const toolHandle = ctx.obsCtx
          ? await ctx.obsCtx.startTool({
              toolName: def.name,
              generationId: ctx.currentGenerationId,
              toolCallId: options?.toolCallId,
            })
          : undefined;
        try {
          options?.abortSignal?.throwIfAborted();
          ctx.abortSignal?.throwIfAborted();
          const toolResult = await def.execute(params, ctx);
          if (toolHandle && ctx.obsCtx) {
            await ctx.obsCtx.finishTool(toolHandle, {
              status: "success",
              paramsJson: params,
            });
          }
          return toolResult;
        } catch (err) {
          if (toolHandle && ctx.obsCtx) {
            await ctx.obsCtx.finishTool(toolHandle, {
              status: "error",
              paramsJson: params,
              errorMessage: err instanceof Error ? err.message : String(err),
            });
          }
          throw err;
        }
      },
    });
  }
  return result;
}

export function collectPromptSection(toolDefs: ToolDefinition[]): string {
  const sections: string[] = [];
  for (const def of toolDefs) {
    if (def.promptSnippet) sections.push(def.promptSnippet);
    if (def.promptGuidelines && def.promptGuidelines.length > 0) {
      sections.push(def.promptGuidelines.map((g) => `- ${g}`).join("\n"));
    }
  }
  return sections.join("\n\n");
}

export function describePromptTools(
  toolDefs: ToolDefinition[],
): PromptToolDescriptor[] {
  return toolDefs.map((def) => {
    let inputSchema: unknown;
    try {
      inputSchema = z.toJSONSchema(def.inputSchema);
    } catch {
      inputSchema = { type: "object" };
    }
    return {
      name: def.name,
      description: def.description,
      inputSchema,
    };
  });
}

export function scopeToolsForTurn(
  toolDefs: ToolDefinition[],
  userContent: string,
): ToolDefinition[] {
  if (!userContent.startsWith("[Continue]")) return toolDefs;

  const allowedOnAutoContinue = new Set([
    "renderUI",
    "pushCode",
    "executeCode",
    "retrieveContext",
  ]);
  return toolDefs.filter((def) => allowedOnAutoContinue.has(def.name));
}
