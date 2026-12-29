// apps/web/src/lib/observability-api.ts
const BASE = "/api/observability";

export type CostStatus =
  | "no-data"
  | "in-progress"
  | "complete"
  | "partial"
  | "unknown";

export interface SessionListItem {
  sessionId: string;
  topic: string;
  teachingMode: string;
  activeMode?: string | null;
  updatedAt: string;
  knownCostFen: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCacheReadTokens: number;
  generationCount: number;
  pendingCount: number;
  turnCount: number;
  toolCount: number;
  hasFailed: boolean;
  costStatus: CostStatus;
}

export async function getObservabilitySessions(
  page = 1,
): Promise<{ sessions: SessionListItem[]; page: number; pageSize: number }> {
  const res = await fetch(`${BASE}/sessions?page=${page}`);
  if (!res.ok) throw new Error("获取会话列表失败");
  return res.json();
}

// ★ 详情返回 turns 分组（每 turn 含 items）+ sessionLevel 组
export interface TimelineItem {
  type: "generation" | "tool";
  id: string;
  startedAt: string;
  finishedAt?: string | null;
  status: string;
  phase?: string;
  toolName?: string;
  provider?: string;
  modelId?: string;
  mode?: string;
  generationId?: string;
  turnTraceId?: string | null;
  toolCallId?: string | null;
  stepIndex?: number | null;
  durationMs?: number | null;
  totalCostFen?: number | null;
  inputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  pricingStatus?: string;
  errorMessage?: string | null;
  resultSummary?: string | null;
}
export interface TurnGroup {
  type: "turn";
  turnTraceId: string;
  messageId: string;
  status: string;
  startedAt: string;
  finishedAt?: string | null;
  durationMs: number | null;
  knownCostFen: number;
  stepCount: number;
  items: TimelineItem[];
}
export interface SessionDetail {
  turns: TurnGroup[];
  sessionLevel: { type: "session"; items: TimelineItem[] };
}

export async function getSessionDetail(
  sessionId: string,
): Promise<SessionDetail> {
  const res = await fetch(`${BASE}/sessions/${encodeURIComponent(sessionId)}`);
  if (!res.ok) throw new Error("获取会话详情失败");
  return res.json();
}

export interface SessionSummary {
  knownCostFen: number;
  approxUsd: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCacheReadTokens: number;
  toolCount: number;
  totalDurationMs: number;
  costStatus: CostStatus;
  phaseCost: { phase: string; cost: number; count: number }[];
}

export async function getSessionSummary(
  sessionId: string,
): Promise<SessionSummary> {
  const res = await fetch(
    `${BASE}/sessions/${encodeURIComponent(sessionId)}/summary`,
  );
  if (!res.ok) throw new Error("获取汇总失败");
  return res.json();
}
