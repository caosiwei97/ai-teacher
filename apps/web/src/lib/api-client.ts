import type { SourceRecord } from "@ai-teacher/shared";

export type ActiveLearningMode = "learning" | "review" | "interview";

export interface CourseSummary {
  id: string;
  title: string;
  status?: string;
  sessionIds?: string[];
  progress?: {
    totalLessons: number;
    completedLessons: number;
    currentLessonId: string | null;
    currentLessonTitle: string | null;
  };
}

export interface SessionProgress {
  totalNodes: number;
  masteredNodes: number;
  currentNodeId: string | null;
  currentNodeTitle?: string | null;
}

export interface SessionListItem {
  id: string;
  topic: string;
  status: string;
  activeMode: ActiveLearningMode;
  createdAt: string;
  updatedAt: string;
  course?: CourseSummary | null;
  progress: SessionProgress;
}

export interface LessonSection {
  id?: string;
  type?: "goal" | "concept" | "example" | "interactive" | "recall" | "summary" | "reference" | string;
  section?: "goal" | "minimal_concept" | "example" | "interactive" | "active_recall" | "summary" | "reference" | string;
  title?: string;
  content?: string;
  blocks?: unknown[];
  uiBlocks?: unknown[];
  uiBlock?: unknown;
}

export interface LessonArtifact {
  id: string;
  courseId?: string | null;
  sessionId?: string | null;
  roadmapNodeId?: string | null;
  nodeId?: string | null;
  title?: string;
  status?: string;
  version?: number;
  createdAt?: string;
  updatedAt?: string;
  sections?: LessonSection[];
  blocks?: LessonSection[] | unknown[];
  uiBlocks?: unknown[];
  goal?: string;
  objectives?: string[];
  minimalConcept?: string;
  examples?: Array<string | { title?: string; content: string }>;
  activeRecall?: string | string[];
  summary?: string;
  references?: Array<string | { title?: string; url?: string; content?: string }>;
}

export async function fetchSessions(userId: string) {
  const res = await fetch(`/api/sessions?userId=${encodeURIComponent(userId)}`);
  if (!res.ok) throw new Error("Failed to fetch sessions");
  return res.json() as Promise<{
    courses?: CourseSummary[];
    sessions: SessionListItem[];
  }>;
}

// 创建会话（发消息才建会话：用户在 / 页输入首条消息发送时才创建）
export async function createSession(
  userId: string,
  topic: string,
  teachingMode?: "warm" | "strict",
  llmConfigId?: string,
) {
  const res = await fetch("/api/sessions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userId, topic, teachingMode, llmConfigId }),
  });
  if (!res.ok) throw new Error("Failed to create session");
  const data = await res.json() as {
    session: {
      id: string;
      topic: string;
      status: string;
      activeMode: ActiveLearningMode;
      roadmap: { nodes: Array<{ id: string; index: number; status: string }> } | null;
      course?: CourseSummary | null;
    };
  };
  const nodes = data.session.roadmap?.nodes ?? [];
  return {
    id: data.session.id,
    topic: data.session.topic,
    status: data.session.status,
    activeMode: data.session.activeMode,
    course: data.session.course,
    progress: {
      totalNodes: nodes.length,
      masteredNodes: nodes.filter((n) => n.status === "mastered").length,
      currentNodeId: nodes.find((n) => n.status === "in_progress")?.id ?? null,
    },
  };
}

export async function fetchSession(sessionId: string) {
  const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}`);
  if (!res.ok) {
    if (res.status === 404) return null;
    throw new Error("Failed to fetch session");
  }
  return res.json() as Promise<{
    session: {
      id: string;
      topic: string;
      status: string;
      activeMode: ActiveLearningMode;
      messages: Array<{ id: string; role: string; type: string; content: string; metadata: unknown; hidden?: boolean; status?: string; createdAt: string }>;
      roadmap: { id: string; nodes: Array<{ id: string; index: number; title: string; description: string; status: string; masteryScore: number }> } | null;
      course?: CourseSummary | null;
      currentLesson?: LessonArtifact | null;
      lesson?: LessonArtifact | null;
      lessons?: LessonArtifact[];
    };
  }>;
}

export async function fetchCurrentLesson(sessionId: string) {
  const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/lesson/current`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error("Failed to fetch current lesson");
  return res.json() as Promise<{
    lesson?: LessonArtifact | null;
    currentLesson?: LessonArtifact | null;
  }>;
}

export async function ensureCurrentLesson(sessionId: string) {
  const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/lesson/current`, {
    method: "POST",
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error("Failed to ensure current lesson");
  return res.json() as Promise<{
    lesson?: LessonArtifact | null;
    currentLesson?: LessonArtifact | null;
  }>;
}

export async function archiveSession(sessionId: string) {
  const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}`, {
    method: "DELETE",
  });
  if (!res.ok) throw new Error("Failed to archive session");
  return res.json() as Promise<{
    success: true;
    session: {
      id: string;
      status: string;
    };
  }>;
}

export async function updateSessionStatus(sessionId: string, status: string) {
  const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status }),
  });
  if (!res.ok) throw new Error("Failed to update session status");
  return res.json() as Promise<{
    session: {
      id: string;
      topic: string;
      status: string;
      messages: Array<{ id: string; role: string; type: string; content: string; metadata: unknown; hidden?: boolean; createdAt: string }>;
      roadmap: { id: string; nodes: Array<{ id: string; index: number; title: string; description: string; status: string; masteryScore: number }> } | null;
    };
  }>;
}

export async function generateDiagnostic(sessionId: string) {
  const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/diagnostic`, {
    method: "POST",
  });
  if (!res.ok) throw new Error("Failed to generate diagnostic");
  return res.json() as Promise<{
    questions: Array<{
      id: string;
      nodeIndex: number;
      question: string;
      type: "choice" | "open";
      options: Array<{ label: string; text: string }>;
      correctAnswer: string;
    }>;
  }>;
}

export async function evaluateDiagnostic(
  sessionId: string,
  data: {
    questions: Array<{
      id: string;
      question: string;
      type: string;
      correctAnswer: string;
      nodeIndex: number;
    }>;
    answers: Array<{ questionId: string; answer: string }>;
  },
) {
  const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/diagnostic/evaluate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!res.ok) throw new Error("Failed to evaluate diagnostic");
  return res.json() as Promise<{
    evaluation: {
      startingNodeIndex: number;
      reasoningText: string;
      answersummary: Array<{ questionId: string; correct: boolean; brief: string }>;
    };
    startingNode: { id: string; index: number; title: string };
  }>;
}

// ─── LLM Config APIs ──────────────────────────────────────────────────

export interface LlmConfig {
  id: string;
  userId: string;
  provider: string;
  apiKey: string; // masked
  baseUrl: string | null;
  defaultModel: string;
  label: string | null;
  isDefault: boolean;
  source: "user" | "env";
  createdAt: string;
  updatedAt: string;
}

export interface ModelInfo {
  id: string;
  label: string;
  tier: "flagship" | "standard" | "value" | "light";
  price: string;
}

const LLM_BASE = "/api/llm";

export async function getLlmConfigs(userId: string) {
  const res = await fetch(`${LLM_BASE}?userId=${encodeURIComponent(userId)}`);
  if (!res.ok) throw new Error("Failed to fetch LLM configs");
  return res.json() as Promise<{ configs: LlmConfig[] }>;
}

export async function createLlmConfig(
  userId: string,
  data: {
    provider: string;
    apiKey: string;
    baseUrl?: string;
    defaultModel: string;
    label?: string;
    isDefault?: boolean;
    fallbackModelId?: string;
    fallbackLlmConfigId?: string;
  },
) {
  const res = await fetch(`${LLM_BASE}?userId=${encodeURIComponent(userId)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!res.ok) throw new Error("Failed to create LLM config");
  return res.json() as Promise<{ config: LlmConfig }>;
}

export async function updateLlmConfig(
  id: string,
  userId: string,
  data: {
    provider?: string;
    apiKey?: string;
    baseUrl?: string;
    defaultModel?: string;
    label?: string;
    isDefault?: boolean;
  },
) {
  const res = await fetch(`${LLM_BASE}/${encodeURIComponent(id)}?userId=${encodeURIComponent(userId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!res.ok) throw new Error("Failed to update LLM config");
  return res.json() as Promise<{ config: LlmConfig }>;
}

export async function deleteLlmConfig(id: string, userId: string) {
  const res = await fetch(`${LLM_BASE}/${encodeURIComponent(id)}?userId=${encodeURIComponent(userId)}`, {
    method: "DELETE",
  });
  if (!res.ok) throw new Error("Failed to delete LLM config");
  return res.json() as Promise<{ success: boolean }>;
}

export interface TestLlmConfigDetail {
  statusCode: number | undefined;
  url: string | undefined;
  responseBody: string | undefined;
}

export async function testLlmConfig(id: string, userId: string) {
  const res = await fetch(`${LLM_BASE}/${encodeURIComponent(id)}/test?userId=${encodeURIComponent(userId)}`, {
    method: "POST",
  });
  if (!res.ok) throw new Error("Failed to test LLM config");
  return res.json() as Promise<{ success: boolean; error?: string; detail?: TestLlmConfigDetail }>;
}

export async function getProviderModels(provider: string) {
  const res = await fetch(`${LLM_BASE}/models?provider=${encodeURIComponent(provider)}`);
  if (!res.ok) throw new Error("Failed to fetch provider models");
  return res.json() as Promise<{ provider: string; name: string; models: ModelInfo[] }>;
}

export interface LiveModelsResponse {
  success: boolean;
  models?: string[];
  error?: string;
  detail?: TestLlmConfigDetail;
}

// 用 apiKey 动态拉取供应商账号下可用模型 id 列表
export async function fetchLiveModels(
  provider: string,
  apiKey: string,
  baseUrl?: string,
): Promise<LiveModelsResponse> {
  const res = await fetch(`${LLM_BASE}/models/live`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ provider, apiKey, baseUrl: baseUrl || "" }),
  });
  if (!res.ok) throw new Error("Failed to fetch live models");
  return res.json() as Promise<LiveModelsResponse>;
}

export async function getEnvStatus() {
  const res = await fetch(`${LLM_BASE}/env-status`);
  if (!res.ok) return { hasEnvConfig: false, baseUrl: "", hasDefaultDbConfig: false, dbConfigCount: 0 };
  return res.json() as Promise<{
    hasEnvConfig: boolean;
    baseUrl: string;
    hasDefaultDbConfig: boolean;
    dbConfigCount: number;
  }>;
}

// ===== 学习资料（迭代 009 RAG）=====

const SOURCES_BASE = "/api/sources";

export async function listSources(userId: string) {
  const res = await fetch(`${SOURCES_BASE}?userId=${encodeURIComponent(userId)}`);
  if (!res.ok) throw new Error("Failed to fetch sources");
  return res.json() as Promise<{ sources: SourceRecord[] }>;
}

export async function uploadSource(userId: string, file: File) {
  const formData = new FormData();
  formData.append("userId", userId);
  formData.append("file", file);
  const res = await fetch(SOURCES_BASE, { method: "POST", body: formData });
  if (!res.ok) {
    const msg = await res.text().catch(() => "");
    throw new Error(`上传失败: ${msg || res.status}`);
  }
  return res.json() as Promise<{ source: SourceRecord }>;
}

export async function addSourceUrl(userId: string, url: string) {
  const res = await fetch(`${SOURCES_BASE}/url`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userId, url }),
  });
  if (!res.ok) {
    const msg = await res.text().catch(() => "");
    throw new Error(`导入失败: ${msg || res.status}`);
  }
  return res.json() as Promise<{ source: SourceRecord }>;
}

export async function deleteSource(sourceId: string, userId: string) {
  const res = await fetch(`${SOURCES_BASE}/${encodeURIComponent(sourceId)}?userId=${encodeURIComponent(userId)}`, {
    method: "DELETE",
  });
  if (!res.ok) throw new Error("Failed to delete source");
  return res.json() as Promise<{ ok: boolean }>;
}
