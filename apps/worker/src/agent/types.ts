import type { z } from "zod";
import type {
  LogicalProvider,
  ModelIdentity,
} from "@ai-teacher/shared/services/provider-registry";
import type { TurnTraceContext } from "@ai-teacher/shared/services/observability";

export interface ToolExecutionContext {
  prisma: unknown;
  sessionId: string;
  userId: string;
  obsCtx?: TurnTraceContext;
  interviewId?: string;
  modelIdentity?: ModelIdentity;
  abortSignal?: AbortSignal;
  currentGenerationId?: string;
  provider: LogicalProvider;
  modelId: string;
  /** 当前用户消息原文（面试 scoreAnswer 用于 placeholder 防御：answer 命中「暂无回答」时用此替代） */
  currentUserContent?: string;
}

export interface ToolResult {
  success: boolean;
  [key: string]: unknown;
}

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: z.ZodType;
  execute: (
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ) => Promise<ToolResult>;
  promptSnippet?: string;
  promptGuidelines?: string[];
}

export interface AgentResult {
  content: string;
  steps: number;
  toolCalls: Array<{ toolName: string; args: unknown; result: unknown }>;
}

export interface SubagentDefinition {
  name: string;
  description: string;
  systemPrompt: string;
  tools: string[];
  maxSteps: number;
  model?: string;
  toModelOutput: (result: AgentResult) => string;
}
