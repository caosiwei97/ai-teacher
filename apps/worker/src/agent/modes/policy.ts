import type { ModelMessage } from "ai";
import type { SSEEventType } from "@ai-teacher/shared";
import type { ModelIdentity } from "@ai-teacher/shared/services/provider-registry";
import type { AgentLoopOptions, AgentLoopResult } from "../run-agent-loop";
import type { ToolDefinition, ToolExecutionContext } from "../types";
import { estimateMessagesTokens } from "../context";

export type TurnMode = "dialogue" | "whiteboard" | "review" | "interview";
export interface TurnInput {
  job: ChatTurnJobData;
  sessionId: string;
  topic: string;
  teachingMode: "warm" | "strict";
  identity: ModelIdentity;
  sandboxBaseUrl?: string;
  roadmapNodes: RoadmapNodePayload[];
  currentNode?: RoadmapNodePayload | null;
  learnerProfile: string;
  toolCtx: ToolExecutionContext;
  send: (type: SSEEventType, data: unknown) => Promise<number>;
  publisher: AgentLoopOptions["publisher"];
  channel: string;
}
export interface ModePolicy {
  loadState(): Promise<void>;
  tryShortCircuit(): Promise<AgentLoopResult | undefined>;
  buildPrompt(): string;
  selectTools(): ToolDefinition[];
  buildContextMessages(): Promise<{
    messages: ModelMessage[];
    tokenCount: number;
    needsCompaction: boolean;
    compactionBudget: number;
  }>;
  postProcessTurn(turn: AgentLoopResult): Promise<void>;
}

export function attemptContext(messages: ModelMessage[]) {
  return {
    messages,
    tokenCount: estimateMessagesTokens(messages),
    needsCompaction: false,
    compactionBudget: 0,
  };
}

export interface RoadmapNodePayload {
  id: string;
  index: number;
  title: string;
  description: string;
  status: string;
  masteryScore: number;
  memoryStrength: number;
  lastReviewedAt: Date | null;
  nextReviewAt: Date | null;
  reviewInterval: number;
}

export interface ChatTurnJobData {
  messageId: string;
  sessionId: string;
  userContent: string;
  messages: Array<{ role: "user" | "assistant"; content: string }>;
  hidden?: boolean;
  topic?: string;
  teachingMode?: string;
  activeMode?: string;
  userId?: string;
  roadmapNodes?: RoadmapNodePayload[];
  llmConfigId?: string;
}
