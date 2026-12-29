import { useEffect, useState, useCallback, useMemo, useRef } from "react";
import { useParams, useNavigate, useLocation } from "react-router";
import { RightSidebar } from "@/components/layout/right-sidebar";
import { ResizableDivider } from "@/components/layout/resizable-divider";
import {
  isAssessmentCardData,
  type AssessmentCardProps,
} from "@/components/chat/assessment-card";
import { ChatArea } from "@/components/chat/chat-area";
import { ChatInput } from "@/components/chat/chat-input";
import { QuickQuestion } from "@/components/chat/quick-question";
import type { TeachingMode } from "@/components/chat/mode-selector";
import type { InteractiveSubmitPayload } from "@/components/ui-blocks/interactive-block";
import { useChatStream, type ChatSubmitOptions } from "@/hooks/use-chat-stream";
import type {
  MessageMetadata,
  DiagnosticQuestionsData,
  AnnotationData,
} from "@/hooks/use-chat-stream";
import {
  fetchSession,
  fetchSessions,
  fetchCurrentLesson,
  getLlmConfigs,
  getEnvStatus,
  createSession,
  type LlmConfig,
  type LessonArtifact,
} from "@/lib/api-client";
import type { ReviewAttemptOutput } from "@ai-teacher/shared";
import { useSession } from "@/contexts/session-context";
import { SandboxProvider } from "@/contexts/sandbox-context";
import type { UIMessage } from "ai";
import {
  ArrowRight,
  ArrowUpRight,
  GraduationCap,
  History,
  MapPin,
  PanelRightClose,
} from "lucide-react";
import { ModeTabs, type ActiveMode } from "@/components/layout/mode-tabs";

const USER_ID = "seed-user-ai-teacher";
const PENDING_FIRST_USER_ID = "pending-first-user";
const PENDING_FIRST_ASSISTANT_ID = "pending-first-assistant";

function attemptOnlyRequest(text: string): ChatSubmitOptions {
  return {
    requestMessages: [{ role: "user", content: text.trim() }],
  };
}

const suggestedTopics = [
  { title: "AI 提示词工程", meta: "AI 工具" },
  { title: "用 LangGraph 搭建 AI Agent", meta: "工程实践" },
  { title: "科学减脂与身材管理", meta: "健康生活" },
  { title: "情绪管理与压力释放", meta: "心理成长" },
  { title: "个人投资理财入门", meta: "财商基础" },
  { title: "自媒体运营与个人品牌", meta: "内容增长" },
];

// ─── 壳组件：路由入口，按有无 sessionId 分发引导态/聊天态 ───
export function Component() {
  const { sessionId } = useParams<{ sessionId: string }>();
  // /learn 无 id → LandingView（引导态）；/learn/:id → ChatView（聊天态）
  return sessionId ? <ChatView sessionId={sessionId} /> : <LandingView />;
}

// ─── LandingView：引导态（无 sessionId），居中输入框 + 引导文字，发消息才建会话 ───
function LandingView() {
  const navigate = useNavigate();
  const { sessions, setSessions } = useSession();
  const [topic, setTopic] = useState("");
  const [creating, setCreating] = useState(false);
  const [teachingMode, setTeachingMode] = useState<TeachingMode>("warm");
  const [llmConfigs, setLlmConfigs] = useState<LlmConfig[]>([]);
  const [selectedConfigId, setSelectedConfigId] = useState<string | undefined>(
    undefined,
  );
  const [hasEnvConfig, setHasEnvConfig] = useState(true);

  useEffect(() => {
    getLlmConfigs(USER_ID)
      .then((data) => {
        setLlmConfigs(data.configs);
        const def = data.configs.find((c) => c.isDefault) ?? data.configs[0];
        setSelectedConfigId(def?.id);
      })
      .catch(() => setLlmConfigs([]));
    getEnvStatus()
      .then((s) => setHasEnvConfig(s.hasDefaultDbConfig || s.hasEnvConfig))
      .catch(() => setHasEnvConfig(false));
  }, []);

  // 统一包装为「请教我学习《》」；已含书名号或已是学习请求句式则不重复包装
  function formatFirstMessage(text: string): string {
    if (/《.+》/.test(text) || /^(请教|请教我|学习|我想学)/.test(text)) {
      return text;
    }
    return `请教我学习《${text}》。`;
  }

  // 发消息才建会话：输入首条消息 → POST /api/sessions（topic=用户学习主题 + teachingMode）拿 id → 跳转带 firstMessage
  // React Router viewTransition：同 view-transition-name 元素（ChatInput）跨路由自动位移插值，输入框从居中下沉到底部。
  async function sendMessage(text: string) {
    const trimmed = text.trim();
    if (!trimmed || creating) return;
    setCreating(true);
    const formatted = formatFirstMessage(trimmed);
    try {
      const newSession = await createSession(
        USER_ID,
        trimmed,
        teachingMode,
        selectedConfigId,
      );
      setSessions((prev) => [newSession, ...prev]);
      const target = `/learn/${newSession.id}`;
      navigate(target, {
        state: {
          firstMessage: formatted,
          teachingMode,
          llmConfigId: selectedConfigId,
        },
        replace: true,
        viewTransition: true,
        flushSync: true,
      });
      setCreating(false);
    } catch (err) {
      console.error("Failed to create session:", err);
      setCreating(false);
    }
  }

  const learningSession = sessions.find(
    (s) => s.status === "active" || s.status === "diagnosing",
  );
  const disabled = llmConfigs.length === 0 && !hasEnvConfig;

  return (
    <div className="flex h-full flex-col items-center overflow-y-auto px-4 py-16 sm:px-6 sm:py-10">
      <div className="my-auto w-full max-w-3xl">
        <div className="mb-8 text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10">
            <GraduationCap className="h-7 w-7 text-primary" />
          </div>
          <h1 className="text-3xl font-bold tracking-tight text-foreground">
            真正掌握，而不只是看过
          </h1>
          <p className="mt-3 text-sm text-muted-foreground">
            从零到精通，AI 私教带你学 · 固 · 验，三阶段闭环让知识真正留下
          </p>
        </div>

        <div>
          <ChatInput
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            onSubmit={(e) => {
              e.preventDefault();
              sendMessage(topic);
            }}
            onStop={() => {}}
            isLoading={creating}
            disabled={disabled}
            teachingMode={teachingMode}
            onTeachingModeChange={setTeachingMode}
            currentModel={
              llmConfigs.find((c) => c.id === selectedConfigId)?.defaultModel
            }
            llmConfigs={llmConfigs.map((c) => ({
              id: c.id,
              provider: c.provider,
              defaultModel: c.defaultModel,
              isDefault: c.isDefault,
            }))}
            selectedConfigId={selectedConfigId}
            onModelChange={setSelectedConfigId}
            frameless
          />
        </div>

        {learningSession && (
          <button
            onClick={() =>
              navigate(`/learn/${learningSession.id}`, { replace: true })
            }
            className="group mt-5 flex w-full cursor-pointer items-center gap-3 rounded-xl border border-primary/20 bg-primary/[0.04] px-4 py-3 text-left transition-[border-color,background-color,box-shadow] duration-200 hover:border-primary/40 hover:bg-primary/[0.07] hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 focus-visible:ring-offset-2 disabled:cursor-not-allowed"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <History className="h-4 w-4" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-xs font-medium text-muted-foreground">
                继续上次学习
              </span>
              <span className="mt-0.5 block truncate text-sm font-semibold text-foreground">
                {learningSession.topic}
              </span>
            </span>
            <ArrowRight className="h-4 w-4 shrink-0 text-primary transition-transform duration-200 group-hover:translate-x-0.5" />
          </button>
        )}

        <section aria-labelledby="suggested-topics-title" className="mt-7">
          <div className="mb-3 flex items-end justify-between px-1">
            <div>
              <h2
                id="suggested-topics-title"
                className="text-sm font-semibold text-foreground"
              >
                推荐学习主题
              </h2>
              <p className="mt-1 text-xs text-muted-foreground">
                不知道从哪开始？选一个感兴趣的方向
              </p>
            </div>
            <span className="hidden text-xs text-muted-foreground sm:block">
              点击即可开始
            </span>
          </div>

          <div
            data-testid="suggested-topic-grid"
            className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3"
          >
            {suggestedTopics.map((t) => (
              <button
                key={t.title}
                onClick={() => sendMessage(t.title)}
                disabled={creating}
                data-testid="suggested-topic-card"
                className="group flex min-h-16 cursor-pointer flex-col rounded-lg border border-border bg-card px-3.5 py-2.5 text-left transition-[border-color,background-color,box-shadow,transform] duration-200 hover:-translate-y-0.5 hover:border-primary/40 hover:bg-primary/[0.03] hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <span className="flex w-full items-center justify-between">
                  <span className="text-[11px] font-medium text-muted-foreground transition-colors group-hover:text-primary">
                    {t.meta}
                  </span>
                  <ArrowUpRight className="h-3.5 w-3.5 text-muted-foreground/50 transition-[color,transform] duration-200 group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-primary" />
                </span>
                <span className="mt-1 block text-[13px] font-medium leading-snug text-foreground">
                  {t.title}
                </span>
              </button>
            ))}
          </div>
        </section>

        {/* 三阶段闭环示意 */}
        <div className="mt-9 flex items-center justify-center gap-2 text-xs text-muted-foreground">
          <span className="rounded-lg bg-card px-3 py-2">🌱 学习</span>
          <span className="text-muted-foreground/40">→</span>
          <span className="rounded-lg bg-card px-3 py-2">🔁 复习</span>
          <span className="text-muted-foreground/40">→</span>
          <span className="rounded-lg bg-card px-3 py-2">🔥 面试</span>
        </div>
      </div>
    </div>
  );
}

interface NodeInfo {
  id: string;
  index: number;
  title: string;
  description: string;
  status: string;
  masteryScore: number;
}

type JsonValue = string | number | boolean | null | JsonObject | JsonValue[];

interface JsonObject {
  [key: string]: JsonValue;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function getAssessmentFromMetadata(metadata: unknown) {
  if (!isObject(metadata) || !Array.isArray(metadata.toolResults)) {
    return undefined;
  }

  for (const toolResult of metadata.toolResults) {
    if (!isObject(toolResult) || toolResult.toolName !== "generateAssessment") {
      continue;
    }

    if (isAssessmentCardData(toolResult.result)) {
      return toolResult.result;
    }
  }

  return undefined;
}

function toAssessmentAnnotation(assessment: AssessmentCardProps): JsonObject {
  return {
    assessment: {
      summary: assessment.summary,
      reviewTable: assessment.reviewTable.map((row) => ({
        points: row.points,
        yourAnswer: row.yourAnswer,
        accuracy: row.accuracy,
      })),
      coreTags: [...assessment.coreTags],
      nextNodeTitle: assessment.nextNodeTitle,
    },
  };
}

function getCodePushFromMetadata(
  metadata: unknown,
): { code: string; language: string; instruction?: string } | undefined {
  if (!isObject(metadata) || !Array.isArray(metadata.toolResults)) {
    return undefined;
  }

  for (const toolResult of metadata.toolResults) {
    if (!isObject(toolResult) || toolResult.toolName !== "pushCode") {
      continue;
    }
    const result = toolResult.result;
    if (isObject(result) && typeof result.code === "string") {
      return {
        code: result.code as string,
        language: (result.language as string) ?? "javascript",
        instruction: result.instruction as string | undefined,
      };
    }
  }

  return undefined;
}

function getUIBlocksFromMetadata(metadata: unknown): unknown[] | undefined {
  if (!isObject(metadata) || !Array.isArray(metadata.toolResults)) {
    return undefined;
  }

  for (const toolResult of metadata.toolResults) {
    if (!isObject(toolResult) || toolResult.toolName !== "renderUI") {
      continue;
    }
    const result = toolResult.result;
    if (
      isObject(result) &&
      Array.isArray(result.uiBlocks) &&
      result.uiBlocks.length > 0
    ) {
      return result.uiBlocks as unknown[];
    }
  }

  return undefined;
}

function isProgrammingTopic(topic: string, nodes: NodeInfo[]): boolean {
  const text = `${topic} ${nodes.map((node) => `${node.title} ${node.description}`).join(" ")}`.toLowerCase();
  return [
    "code",
    "coding",
    "program",
    "javascript",
    "typescript",
    "react",
    "python",
    "java",
    "node",
    "sql",
    "api",
    "css",
    "html",
    "算法",
    "编程",
    "代码",
    "函数",
    "组件",
    "前端",
    "后端",
  ].some((keyword) => text.includes(keyword));
}

function getDiagnosticQuestionsFromMetadata(
  metadata: unknown,
): DiagnosticQuestionsData | undefined {
  if (!isObject(metadata)) return undefined;

  if (Array.isArray((metadata as Record<string, unknown>).annotations)) {
    for (const ann of (metadata as Record<string, unknown>)
      .annotations as Record<string, unknown>[]) {
      if (
        isObject(ann) &&
        "diagnosticQuestions" in ann &&
        ann.diagnosticQuestions
      ) {
        const dq = ann.diagnosticQuestions as Record<string, unknown>;
        if (Array.isArray(dq.questions) && dq.questions.length > 0) {
          return dq as unknown as DiagnosticQuestionsData;
        }
      }
    }
  }

  if (Array.isArray((metadata as Record<string, unknown>).toolResults)) {
    for (const tr of (metadata as Record<string, unknown>)
      .toolResults as Record<string, unknown>[]) {
      if (
        isObject(tr) &&
        tr.toolName === "askQuestion" &&
        isObject(tr.result)
      ) {
        const result = tr.result as Record<string, unknown>;
        if (Array.isArray(result.questions)) {
          return result as unknown as DiagnosticQuestionsData;
        }
      }
    }
  }

  return undefined;
}

function hasToolResult(metadata: unknown, toolName: string): boolean {
  if (!isObject(metadata) || !Array.isArray(metadata.toolResults)) {
    return false;
  }

  return metadata.toolResults.some(
    (toolResult) => isObject(toolResult) && toolResult.toolName === toolName,
  );
}

function shouldHideLegacyDiagnosticRoadmapMessage(message: {
  role: string;
  metadata: unknown;
}) {
  if (message.role !== "tutor") return false;
  return (
    hasToolResult(message.metadata, "generateRoadmap") &&
    hasToolResult(message.metadata, "askQuestion")
  );
}

// ─── ChatView：聊天态（有 sessionId），现有 learn 主体逻辑 ───
function ChatView({ sessionId }: { sessionId: string }) {
  const navigate = useNavigate();
  const { setSessions, refreshSessions, setStreamingSessionIds } = useSession();
  const location = useLocation();

  const [nodes, setNodes] = useState<NodeInfo[]>([]);
  const [sessionTopic, setSessionTopic] = useState("当前课程");
  const [currentLesson, setCurrentLesson] = useState<LessonArtifact | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [isNewSession, setIsNewSession] = useState(false);
  const prevSessionRef = useRef<string | null>(null);
  const [teachingMode, setTeachingMode] = useState<"warm" | "strict">(
    () =>
      (location.state as { teachingMode?: "warm" | "strict" } | null)
        ?.teachingMode ?? "warm",
  );
  const [chatError, setChatError] = useState<string | null>(null);
  const [diagnosticSubmitted, setDiagnosticSubmitted] = useState(false);
  const [diagnosticAnalyzing, setDiagnosticAnalyzing] = useState(false);
  const [diagnosticError, setDiagnosticError] = useState<string | null>(null);
  const [firstLessonPreparing, setFirstLessonPreparing] = useState(false);
  const [interactiveResponding, setInteractiveResponding] = useState(false);

  const [masteryTransitionPending, setMasteryTransitionPending] =
    useState(false);
  const [nextNodeTitle, setNextNodeTitle] = useState<string | undefined>(
    undefined,
  );
  const streamErrorRef = useRef(false);
  const nextLessonRef = useRef<string | null>(null);
  const nextLessonSubmittingRef = useRef(false);

  const [isSuggesting, setIsSuggesting] = useState(false);
  const [suggestion, setSuggestion] = useState<string | undefined>(undefined);

  const [llmConfigs, setLlmConfigs] = useState<LlmConfig[]>([]);
  const [selectedConfigId, setSelectedConfigId] = useState<string | undefined>(
    () => (location.state as { llmConfigId?: string } | null)?.llmConfigId,
  );
  const [hasEnvConfig, setHasEnvConfig] = useState(true);
  const [sessionStatus, setSessionStatus] = useState<string>("active");

  const [codePanel, setCodePanel] = useState<{
    code: string;
    language: string;
    instruction?: string;
  } | null>(null);

  const [rightCollapsed, setRightCollapsed] = useState(false);
  const [rightTab, setRightTab] = useState<"roadmap" | "code">("roadmap");
  // 路线图节点点击选中（默认高亮当前 in_progress 节点，点击后切换）
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [activeMode, setActiveMode] = useState<ActiveMode>("learning");
  // 落地页发首条消息后传入：新会话进入时立即发起 chat 流（首条即触发诊断），无空态闪烁
  const [firstMessage, setFirstMessage] = useState<string | undefined>(
    () => (location.state as { firstMessage?: string } | null)?.firstMessage,
  );
  // 首条消息待发送标志：抑制 ChatArea 空态 fallback，避免「开始你的学习之旅吧」闪烁
  const [pendingFirstMessage, setPendingFirstMessage] = useState(
    () => !!(location.state as { firstMessage?: string } | null)?.firstMessage,
  );
  const pendingFirstMessages = useMemo<UIMessage<MessageMetadata>[]>(
    () =>
      pendingFirstMessage && firstMessage
        ? [
            {
              id: PENDING_FIRST_USER_ID,
              role: "user",
              parts: [{ type: "text" as const, text: firstMessage }],
            },
            {
              id: PENDING_FIRST_ASSISTANT_ID,
              role: "assistant",
              parts: [{ type: "text" as const, text: "" }],
              metadata: { annotations: [] },
            },
          ]
        : [],
    [firstMessage, pendingFirstMessage],
  );
  const [reviewDueNodes, setReviewDueNodes] = useState<
    Array<{
      id: string;
      index: number;
      title: string;
      memoryStrength: number;
      isOverdue: boolean;
    }>
  >([]);
  // Phase 1：当前复习 attempt（右侧栏优先消费此状态，而非全局到期队列）
  const [reviewAttempt, setReviewAttempt] = useState<ReviewAttemptOutput | null>(
    null,
  );
  const [interviewResult, setInterviewResult] = useState<{
    status: "in_progress" | "completed";
    totalScore: number;
    difficulty: "easy" | "medium" | "hard";
    questionCount: number;
    weakPoints?: string[];
    improvement?: string;
  } | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [rightWidth, setRightWidth] = useState<number>(320);

  useEffect(() => {
    const containerWidth = containerRef.current?.clientWidth ?? 0;
    if (containerWidth > 0) {
      const maxWidth = containerWidth * 0.7;
      if (codePanel) {
        setRightWidth(Math.min(Math.floor(containerWidth * 0.5), maxWidth));
      } else {
        setRightWidth(Math.min(320, maxWidth));
      }
    }
  }, [codePanel]);

  const handleRightResize = useCallback((delta: number) => {
    setRightWidth((prev) => {
      const containerWidth = containerRef.current?.clientWidth ?? 0;
      const minW = 280;
      const maxW = containerWidth > 0 ? Math.floor(containerWidth * 0.7) : 800;
      return Math.max(minW, Math.min(prev - delta, maxW));
    });
  }, []);

  const chat = useChatStream(sessionId, {
    teachingMode,
    llmConfigId: selectedConfigId,
    onFinish: () => {
      if (streamErrorRef.current) {
        streamErrorRef.current = false;
        return;
      }

      if (isNewSession) {
        setIsNewSession(false);
        refreshSessions();
      }
      setFirstLessonPreparing(false);
      setInteractiveResponding(false);
      if (nextLessonRef.current && !nextLessonSubmittingRef.current) {
        const title = nextLessonRef.current;
        nextLessonRef.current = null;
        nextLessonSubmittingRef.current = true;
        setTimeout(() => {
          void chat
            .submitHiddenMessage(
              `[Continue] 开始教学知识点：${title ?? "下一个知识点"}`,
              { assistantId: `assistant-next-${Date.now()}` },
            )
            .finally(() => {
              nextLessonSubmittingRef.current = false;
              setMasteryTransitionPending(false);
              setNextNodeTitle(undefined);
            });
        }, 1500);
        return;
      }
      fetchSession(sessionId)
        .then((data) => {
          if (data) {
            setNodes(data.session.roadmap?.nodes ?? []);
            setCurrentLesson(data.session.currentLesson ?? data.session.lesson ?? null);
          }
        })
        .catch(console.error);
    },
    onError: (error) => {
      streamErrorRef.current = true;
      setChatError(error);
      setFirstLessonPreparing(false);
      setInteractiveResponding(false);
      setMasteryTransitionPending(false);
      setNextNodeTitle(undefined);
      nextLessonRef.current = null;
      nextLessonSubmittingRef.current = false;
      setTimeout(() => setChatError(null), 5000);
    },
    onRoadmapUpdate: (updatedNodes) => {
      setNodes(updatedNodes as NodeInfo[]);
    },
    onSessionUpdate: (data) => {
      if (data.masteredNodes !== undefined && data.totalNodes !== undefined) {
        setSessions((prev) =>
          prev.map((s) =>
            s.id === sessionId
              ? {
                  ...s,
                  progress: {
                    ...s.progress,
                    masteredNodes: data.masteredNodes!,
                    totalNodes: data.totalNodes!,
                  },
                }
              : s,
          ),
        );
      }
    },
    onMasteryTransition: (title) => {
      nextLessonRef.current = title ?? "下一个知识点";
      setMasteryTransitionPending(true);
      setNextNodeTitle(title);
    },
    onTitleUpdate: (title) => {
      setSessions((prev) =>
        prev.map((s) => (s.id === sessionId ? { ...s, topic: title } : s)),
      );
    },
  });

  useEffect(() => {
    for (let i = chat.messages.length - 1; i >= 0; i--) {
      const msg = chat.messages[i];
      if (msg.role === "assistant" && msg.metadata?.annotations) {
        for (const ann of [...msg.metadata.annotations].reverse()) {
          if (ann.codePush) {
            setCodePanel(ann.codePush);
            return;
          }
        }
      }
    }
  }, [chat.messages]);

  useEffect(() => {
    if (codePanel && isProgrammingTopic(sessionTopic, nodes)) {
      setRightTab("code");
    }
  }, [codePanel, nodes, sessionTopic]);

  useEffect(() => {
    if (!sessionId) return;

    if (prevSessionRef.current && prevSessionRef.current !== sessionId) {
      chat.setMessages([]);
      setNodes([]);
      setSessionTopic("当前课程");
      setCurrentLesson(null);
      setCodePanel(null);
      setLoaded(false);
      setPageError(null);
      setIsNewSession(false);
      setDiagnosticSubmitted(false);
      setDiagnosticAnalyzing(false);
      setFirstLessonPreparing(false);
      setInteractiveResponding(false);
      setMasteryTransitionPending(false);
      setNextNodeTitle(undefined);
      streamErrorRef.current = false;
      setSuggestion(undefined);
      setActiveMode("learning");
      setReviewDueNodes([]);
      setReviewAttempt(null);
      setInterviewResult(null);
      setRightTab("roadmap");
      setFirstMessage(undefined);
      setPendingFirstMessage(false);
    }
    prevSessionRef.current = sessionId;

    // 拉取今日复习到期清单（有 mastered 节点时）
    fetchReviewDue();
    // Phase 1：拉取当前复习 attempt（右侧栏优先消费）
    fetchCurrentReviewAttempt();
    // 拉取最新面试结果（评分卡/复盘）
    fetchInterviewResult();

    getLlmConfigs(USER_ID)
      .then((data) => setLlmConfigs(data.configs))
      .catch(() => setLlmConfigs([]));

    fetch(`/api/llm/env-status`)
      .then((r) => r.json())
      .then((data: { hasEnvConfig?: boolean; hasDefaultDbConfig?: boolean }) =>
        setHasEnvConfig(
          Boolean(data.hasDefaultDbConfig) || Boolean(data.hasEnvConfig),
        ),
      )
      .catch(() => setHasEnvConfig(false));

    fetchSessions(USER_ID)
      .then((data) => {
        const sessionsList = data.sessions;
        const exists = sessionsList.some((s) => s.id === sessionId);

        if (!exists) {
          return fetchSession(sessionId).then((sessionData) => {
            if (sessionData) {
              const fetchedNodes = sessionData.session.roadmap?.nodes ?? [];
              setSessionTopic(sessionData.session.topic || "当前课程");
              setCurrentLesson(sessionData.session.currentLesson ?? sessionData.session.lesson ?? null);
              setSessionStatus(sessionData.session.status || "active");
              const virtualSession = {
                id: sessionId,
                topic: sessionData.session.topic || "新对话",
                status: sessionData.session.status || "active",
                activeMode: sessionData.session.activeMode,
                course: sessionData.session.course,
                progress: {
                  totalNodes: fetchedNodes.length,
                  masteredNodes: fetchedNodes.filter(
                    (n: NodeInfo) => n.status === "mastered",
                  ).length,
                  currentNodeId:
                    fetchedNodes.find(
                      (n: NodeInfo) => n.status === "in_progress",
                    )?.id ?? null,
                },
              };
              setSessions([virtualSession, ...sessionsList]);
              setNodes(fetchedNodes);
              const hasVisibleMessages = sessionData.session.messages.some(
                (m) =>
                  (m.role === "learner" || m.role === "tutor") &&
                  !m.hidden &&
                  !shouldHideLegacyDiagnosticRoadmapMessage(m),
              );
              setIsNewSession(!hasVisibleMessages);
              if (hasVisibleMessages) {
                setPendingFirstMessage(false);
                setFirstMessage(undefined);
              }
            } else {
              // session 不存在（DB 也无）—— 改造后落地页已先建，此处为异常路径
              // 不再创建空占位会话，显示错误提示
              setPageError("会话不存在，请返回首页重新开始");
              setSessions(sessionsList);
            }
            setLoaded(true);
          });
        }

        return fetchSession(sessionId).then((sessionData) => {
          if (!sessionData) {
            setSessions(sessionsList);
            setIsNewSession(false);
            setLoaded(true);
            return;
          }

          if (sessionData.session.status === "archived") {
            setPageError("该学习会话已被归档");
            setLoaded(true);
            return;
          }

          setSessions(sessionsList);
          setSessionTopic(sessionData.session.topic || "当前课程");
          const loadedNodes = sessionData.session.roadmap?.nodes ?? [];
          setNodes(loadedNodes);
          setCurrentLesson(sessionData.session.currentLesson ?? sessionData.session.lesson ?? null);
          // isNewSession 判定：无可见消息（落地页刚建的空会话）→ true，触发首屏 + 自动诊断
          const hasVisibleMessages = sessionData.session.messages.some(
            (m) =>
              (m.role === "learner" || m.role === "tutor") &&
              !m.hidden &&
              !shouldHideLegacyDiagnosticRoadmapMessage(m),
          );
          setIsNewSession(!hasVisibleMessages);
          setSelectedConfigId(
            (sessionData.session as Record<string, unknown>).llmConfigId as
              | string
              | undefined,
          );
          setActiveMode(sessionData.session.activeMode);
          setSessionStatus(sessionData.session.status || "active");

          if (loadedNodes.length > 0) {
            setDiagnosticSubmitted(true);
          }

          const historyMessages: UIMessage<MessageMetadata>[] =
            sessionData.session.messages
              .filter(
                (m) =>
                  (m.role === "learner" || m.role === "tutor") &&
                  !m.hidden &&
                  !shouldHideLegacyDiagnosticRoadmapMessage(m),
              )
              .map((m, i) => {
                const assessment =
                  m.type === "assessment"
                    ? getAssessmentFromMetadata(m.metadata)
                    : undefined;
                const diagnosticQuestions = getDiagnosticQuestionsFromMetadata(
                  m.metadata,
                );
                const uiBlocks = getUIBlocksFromMetadata(m.metadata);
                const codePush = getCodePushFromMetadata(m.metadata);
                const annotations: AnnotationData[] = [];
                if (assessment)
                  annotations.push(
                    toAssessmentAnnotation(
                      assessment,
                    ) as unknown as AnnotationData,
                  );
                if (diagnosticQuestions)
                  annotations.push({ diagnosticQuestions });
                if (uiBlocks) annotations.push({ uiBlocks });
                if (codePush)
                  annotations.push({ codePush } as unknown as AnnotationData);

                return {
                  id: `init-${i}`,
                  role: (m.role === "learner" ? "user" : "assistant") as
                    | "user"
                    | "assistant",
                  parts: [{ type: "text" as const, text: m.content || "" }],
                  metadata:
                    annotations.length > 0 ? { annotations } : undefined,
                } satisfies UIMessage<MessageMetadata>;
              });
          if (historyMessages.length > 0 || !pendingFirstMessage) {
            chat.setMessages(historyMessages);
          }
          if (historyMessages.length > 0) {
            setPendingFirstMessage(false);
            setFirstMessage(undefined);
          }

          const hasActiveProcessing = sessionData.session.messages.some(
            (m) => m.status === "sending" || m.status === "processing",
          );
          if (hasActiveProcessing) {
            chat.resumeStream();
          }

          setLoaded(true);
        });
      })
      .catch((err) => {
        console.error("Failed to load session:", err);
        setPageError("加载会话失败，请稍后重试");
        setLoaded(true);
      });
  }, [sessionId]);

  useEffect(() => {
    if (!sessionId || !loaded || currentLesson) return;
    fetchCurrentLesson(sessionId)
      .then((data) => {
        const lesson = data?.lesson ?? data?.currentLesson ?? null;
        if (lesson) setCurrentLesson(lesson);
      })
      .catch(() => {});
  }, [sessionId, loaded, currentLesson]);

  const handleCodePanelChange = useCallback((code: string) => {
    setCodePanel((prev) => (prev ? { ...prev, code } : null));
  }, []);

  // 路线图节点点击：已掌握/进行中节点 → 切换选中高亮；未开始 → 不跳转（留 TODO：拉取节点 lesson）
  const handleNodeClick = useCallback((nodeId: string) => {
    const node = nodes.find((n) => n.id === nodeId);
    if (!node) return;
    if (node.status === "not_started") return;
    setSelectedNodeId((prev) => (prev === nodeId ? null : nodeId));
  }, [nodes]);

  function optimisticUpdateTopic(topic: string) {
    if (!isNewSession) return;
    setSessions((prev) =>
      prev.map((s) =>
        s.id === sessionId ? { ...s, topic, status: "active" } : s,
      ),
    );
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setChatError(null);
    if (chat.input.trim()) {
      optimisticUpdateTopic(chat.input.trim());
      if (activeMode === "review" || activeMode === "interview") {
        chat.handleSubmit(
          e,
          undefined,
          undefined,
          attemptOnlyRequest(chat.input),
        );
      } else {
        chat.handleSubmit(e);
      }
    }
  }

  // 复习模式：拉取今日到期清单（spec §3.1）
  const fetchReviewDue = useCallback(async () => {
    if (!sessionId) return;
    try {
      const res = await fetch(`/api/sessions/${sessionId}/review/due`);
      if (!res.ok) return;
      const data = await res.json();
      setReviewDueNodes(data.dueNodes ?? []);
    } catch {
      /* ignore */
    }
  }, [sessionId]);

  // 开始复习：切 activeMode=review + 发消息触发考官 agent
  async function handleStartReview() {
    if (!sessionId) return;
    try {
      // Phase 1：先建复习 attempt（幂等），右侧栏立即显示 attempt 状态而非全局到期队列
      const startRes = await fetch(
        `/api/sessions/${sessionId}/review/start`,
        { method: "POST" },
      );
      if (startRes.ok) {
        const data = await startRes.json();
        setReviewAttempt(data.attempt ?? null);
        if (!data.attempt) {
          setActiveMode("learning");
          setSessions((prev) =>
            prev.map((s) =>
              s.id === sessionId ? { ...s, activeMode: "learning" } : s,
            ),
          );
          fetchReviewDue();
          return;
        }
      }
      await fetch(`/api/sessions/${sessionId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ activeMode: "review" }),
      });
      setActiveMode("review");
      chat.submitMessage(
        "开始复习吧",
        undefined,
        attemptOnlyRequest("开始复习吧"),
      );
    } catch {
      /* ignore */
    }
  }

  // Phase 1：拉取当前进行中的复习 attempt（右侧栏优先消费）
  const fetchCurrentReviewAttempt = useCallback(async () => {
    if (!sessionId) return;
    try {
      const res = await fetch(
        `/api/sessions/${sessionId}/review/attempt/current`,
      );
      if (!res.ok) return;
      const data = await res.json();
      setReviewAttempt(data.attempt ?? null);
    } catch {
      /* ignore */
    }
  }, [sessionId]);

  // Phase 1：显式结束面试事件——sentinel 触发 worker finalize（含安全网兜底，保证 completed + 复盘卡）
  async function handleEndInterview() {
    if (!sessionId) return;
    setActiveMode("interview"); // 确保面试模式
    void chat.submitHiddenMessage("[finalize-interview]", {
      assistantId: `assistant-finalize-${Date.now()}`,
    });
  }

  // 面试模式：拉取最新面试结果（评分卡/复盘，spec §4）
  const fetchInterviewResult = useCallback(async () => {
    if (!sessionId) return;
    try {
      const res = await fetch(`/api/sessions/${sessionId}/interview/result`);
      if (!res.ok) return;
      const data = await res.json();
      const r = data.result;
      if (!r) {
        setInterviewResult(null);
        return;
      }
      const log = (r.questionLog ?? []) as unknown[];
      setInterviewResult({
        status: r.status,
        totalScore: r.totalScore ?? 0,
        difficulty: r.difficulty ?? "medium",
        questionCount: log.length,
        weakPoints: (r.weakPoints as string[] | null) ?? undefined,
        improvement: (r.improvement as string | null) ?? undefined,
      });
    } catch {
      /* ignore */
    }
  }, [sessionId]);

  // 开始面试：切 activeMode=interview + 发消息触发面试官 agent
  async function handleStartInterview() {
    if (!sessionId) return;
    try {
      await fetch(`/api/sessions/${sessionId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ activeMode: "interview" }),
      });
      setActiveMode("interview");
      chat.submitMessage(
        "开始面试吧",
        undefined,
        attemptOnlyRequest("开始面试吧"),
      );
    } catch {
      /* ignore */
    }
  }

  // 顶部 Tab 切模式（spec §5.1）：切 activeMode + 触发对应模式首轮；切回 learning 不发消息
  async function handleModeChange(mode: ActiveMode) {
    if (mode === activeMode) return;
    // 乐观更新左栏模式图标（spec §5.3③）
    setSessions((prev) =>
      prev.map((s) => (s.id === sessionId ? { ...s, activeMode: mode } : s)),
    );
    if (mode === "review") {
      handleStartReview();
    } else if (mode === "interview") {
      handleStartInterview();
    } else {
      // Phase 1：切回 learning 时结束进行中的复习 attempt
      if (activeMode === "review") {
        fetch(`/api/sessions/${sessionId}/review/complete`, {
          method: "POST",
        })
          .then(() => fetchCurrentReviewAttempt())
          .catch(() => {});
      }
      try {
        await fetch(`/api/sessions/${sessionId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ activeMode: "learning" }),
        });
        setActiveMode("learning");
      } catch {
        /* ignore */
      }
    }
  }

  // 抽认卡自评事件：POST /review/answer 更新记忆强度 + attempt item + 发消息推进对话（Phase 1 attempt 生命周期）
  useEffect(() => {
    if (!sessionId) return;
    const revealHandler = async (e: Event) => {
      const { nodeId, recallText, forgotten } = (
        e as CustomEvent<{
          nodeId: string;
          recallText?: string;
          forgotten?: boolean;
        }>
      ).detail;
      try {
        await fetch(`/api/sessions/${sessionId}/review/item/reveal`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ nodeId }),
        });
      } catch {
        /* ignore */
      }
      if (recallText) {
        const reviewRecall = forgotten
          ? "这题我想不起来，先看答案"
          : `我的回忆：${recallText}`;
        chat.submitMessage(
          reviewRecall,
          undefined,
          attemptOnlyRequest(reviewRecall),
        );
      }
      fetchCurrentReviewAttempt();
    };
    const handler = async (e: Event) => {
      const { nodeId, correct } = (
        e as CustomEvent<{ nodeId: string; correct: boolean }>
      ).detail;
      try {
        await fetch(`/api/sessions/${sessionId}/review/item/answered`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ nodeId, correct }),
        });
        await fetch(`/api/sessions/${sessionId}/review/answer`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ nodeId, correct }),
        });
      } catch {
        /* ignore */
      }
      const reviewReply = correct ? "答对" : "答错";
      chat.submitMessage(
        reviewReply,
        undefined,
        attemptOnlyRequest(reviewReply),
      );
      // 刷新当前 attempt 进度（右侧栏）+ 全局到期清单（已答项移出）
      fetchCurrentReviewAttempt();
      fetchReviewDue();
    };
    window.addEventListener("review-flashcard-reveal", revealHandler);
    window.addEventListener("review-flashcard-answer", handler);
    return () => {
      window.removeEventListener("review-flashcard-reveal", revealHandler);
      window.removeEventListener("review-flashcard-answer", handler);
    };
  }, [sessionId, chat, fetchReviewDue, fetchCurrentReviewAttempt]);

  // Phase 1：复习模式下每轮对话后刷新当前 attempt（考官出卡/记录结果会更新 item 状态）
  useEffect(() => {
    if (activeMode !== "review" || !sessionId) return;
    fetchCurrentReviewAttempt();
  }, [activeMode, sessionId, chat.messages, fetchCurrentReviewAttempt]);

  // 面试模式：每轮对话后刷新面试结果（scoreAnswer/finalizeInterview 可能已更新，spec §4）
  useEffect(() => {
    if (activeMode !== "interview" || !sessionId) return;
    fetchInterviewResult();
  }, [activeMode, sessionId, chat.messages, fetchInterviewResult]);

  // 落地页发首条消息后自动接续流：新会话且带 firstMessage 时立即发起 chat 流
  // submitMessage 同步 setMessages（user+assistant），messages 立即非空，空态 fallback 不触发
  useEffect(() => {
    if (!isNewSession || !firstMessage || chat.isLoading) return;
    if (chat.messages.length > 0) {
      setFirstMessage(undefined);
      setPendingFirstMessage(false);
      return;
    }
    chat.submitMessage(firstMessage, {
      userId: PENDING_FIRST_USER_ID,
      assistantId: PENDING_FIRST_ASSISTANT_ID,
    });
    setFirstMessage(undefined);
    setPendingFirstMessage(false);
  }, [isNewSession, firstMessage, chat.isLoading, chat.messages.length]);

  // 流式响应转圈：当前会话正在 AI 响应时，把 sessionId 纳入左栏 streamingSessionIds
  useEffect(() => {
    const streaming = chat.isLoading || pendingFirstMessage;
    setStreamingSessionIds((prev) => {
      const without = prev.filter((id) => id !== sessionId);
      return streaming ? [...without, sessionId] : without;
    });
    return () => {
      setStreamingSessionIds((prev) => prev.filter((id) => id !== sessionId));
    };
  }, [chat.isLoading, pendingFirstMessage, sessionId, setStreamingSessionIds]);

  function getLastAssistantMessage() {
    for (let i = chat.messages.length - 1; i >= 0; i--) {
      if (chat.messages[i].role === "assistant") {
        const parts = chat.messages[i].parts;
        if (parts) {
          return parts
            .filter(
              (p): p is { type: "text"; text: string } => p.type === "text",
            )
            .map((p) => p.text)
            .join("");
        }
        return "";
      }
    }
    return "";
  }

  async function handleSuggest() {
    const lastAssistantMsg = getLastAssistantMessage();
    if (!lastAssistantMsg) return;

    setIsSuggesting(true);
    setSuggestion(undefined);

    try {
      const response = await fetch("/api/suggest-reply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          currentQuestion: lastAssistantMsg,
        }),
      });

      if (!response.ok) {
        setSuggestion("获取提示失败，请重试");
        return;
      }

      const data = await response.json();
      setSuggestion(data.suggestion);
    } catch {
      setSuggestion("获取提示失败，请重试");
    } finally {
      setIsSuggesting(false);
    }
  }

  function handleApplySuggestion() {
    if (!suggestion) return;
    const syntheticEvent = {
      target: { value: suggestion },
    } as React.ChangeEvent<HTMLTextAreaElement>;
    chat.handleInputChange(syntheticEvent);
    setSuggestion(undefined);
  }

  function handleDismissSuggestion() {
    setSuggestion(undefined);
  }

  async function handleDiagnosticSubmit(
    answers: Array<{
      questionId: string;
      optionId: string;
      optionText: string;
    }>,
  ) {
    setDiagnosticSubmitted(true);
    setDiagnosticAnalyzing(true);
    setDiagnosticError(null);

    const answerLines = answers.map(
      (a) => `${a.questionId}: ${a.optionId} (${a.optionText})`,
    );
    const hiddenContent = `[Quiz Response] ${answerLines.join(" | ")}`;

    let roadmapGenerated = false;
    let diagnosticFailed = false;
    let firstNodeTitle: string | undefined;

    try {
      const postRes = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          messages: [
            ...chat.messages
              .filter((m) => m.role === "user" || m.role === "assistant")
              .map((m) => ({
                role: m.role as "user" | "assistant",
                content:
                  m.parts
                    ?.filter(
                      (p): p is { type: "text"; text: string } =>
                        p.type === "text",
                    )
                    .map((p) => p.text)
                    .join("") ?? "",
              })),
            { role: "user" as const, content: hiddenContent },
          ],
          hidden: true,
        }),
      });

      if (!postRes.ok) throw new Error(`Failed: ${postRes.status}`);

      const reader = postRes.body?.getReader();
      if (!reader) throw new Error("No stream body");

      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const sseParts = buffer.split("\n\n");
        buffer = sseParts.pop() || "";

        for (const part of sseParts) {
          const lines = part.split("\n");
          for (const line of lines) {
            if (!line.startsWith("data: ")) continue;
            const jsonStr = line.slice(6);
            if (jsonStr === "[DONE]") continue;

            let event: {
              type: string;
              content?: string;
              data?: unknown;
              message?: string;
            };
            try {
              event = JSON.parse(jsonStr);
            } catch {
              continue;
            }

            if (event.type === "tool-result" && event.data) {
              const data = event.data as {
                toolName?: string;
                result?: {
                  success?: boolean;
                  error?: string;
                  firstNode?: { title?: string };
                  roadmapUpdate?: { nodes?: NodeInfo[] };
                  sessionUpdate?: {
                    masteredNodes?: number;
                    totalNodes?: number;
                  };
                };
              };
              if (data.toolName === "generateRoadmap") {
                const result = data.result;
                if (result && result.success === false) {
                  setDiagnosticError(result.error ?? "路线图生成失败，请重试");
                  setTimeout(() => setDiagnosticError(null), 5000);
                  setDiagnosticAnalyzing(false);
                  setDiagnosticSubmitted(false);
                  diagnosticFailed = true;
                  break;
                }
                if (
                  result?.success !== false &&
                  Array.isArray(result?.roadmapUpdate?.nodes) &&
                  result.roadmapUpdate.nodes.length > 0
                ) {
                  roadmapGenerated = true;
                  setNodes(result.roadmapUpdate.nodes);
                  firstNodeTitle = result.firstNode?.title ?? firstNodeTitle;
                  if (result.sessionUpdate?.totalNodes !== undefined) {
                    const sessionUpdate = result.sessionUpdate;
                    setSessions((prev) =>
                      prev.map((s) =>
                        s.id === sessionId
                          ? {
                              ...s,
                              progress: {
                                ...s.progress,
                                totalNodes: sessionUpdate.totalNodes!,
                                masteredNodes: sessionUpdate.masteredNodes ?? 0,
                              },
                            }
                          : s,
                      ),
                    );
                  }
                }
              }
            }

            if (event.type === "roadmap-updated" && event.data) {
              const data = event.data as { nodes: NodeInfo[] };
              if (data.nodes && data.nodes.length > 0) {
                roadmapGenerated = true;
                setNodes(data.nodes);
                firstNodeTitle =
                  data.nodes.find((node) => node.status === "in_progress")
                    ?.title ??
                  data.nodes[0]?.title ??
                  firstNodeTitle;
              }
            }

            if (event.type === "session-updated" && event.data) {
              const data = event.data as {
                masteredNodes?: number;
                totalNodes?: number;
              };
              if (data.totalNodes !== undefined) {
                setSessions((prev) =>
                  prev.map((s) =>
                    s.id === sessionId
                      ? {
                          ...s,
                          progress: {
                            ...s.progress,
                            totalNodes: data.totalNodes!,
                            masteredNodes: data.masteredNodes ?? 0,
                          },
                        }
                      : s,
                  ),
                );
              }
            }

            if (event.type === "error") {
              throw new Error(event.message ?? "诊断分析失败，请稍后重试");
            }
          }
          if (diagnosticFailed) break;
        }
        if (diagnosticFailed) break;
      }

      if (!diagnosticFailed) {
        setDiagnosticAnalyzing(false);
        setDiagnosticSubmitted(true);
      }
      if (roadmapGenerated) {
        setFirstLessonPreparing(true);
        void chat
          .submitHiddenMessage(
            `[Continue] 开始教学知识点：${firstNodeTitle ?? "第一个知识点"}`,
            { assistantId: `assistant-first-lesson-${Date.now()}` },
          )
          .finally(() => setFirstLessonPreparing(false));
      }
    } catch (err) {
      console.error("Diagnostic submit error:", err);
      setDiagnosticAnalyzing(false);
      setFirstLessonPreparing(false);
      setDiagnosticSubmitted(true);
      setChatError(
        err instanceof Error ? err.message : "诊断分析失败，请稍后重试",
      );
      setTimeout(() => setChatError(null), 5000);
    }

    fetchSession(sessionId)
      .then((data) => {
        if (data) {
          const fetchedNodes = data.session.roadmap?.nodes ?? [];
          if (fetchedNodes.length > 0) {
            setNodes(fetchedNodes);
          } else if (roadmapGenerated) {
            setTimeout(() => {
              fetchSession(sessionId)
                .then((d) => {
                  if (d?.session.roadmap?.nodes?.length) {
                    setNodes(d.session.roadmap.nodes);
                  }
                })
                .catch(console.error);
            }, 500);
          }
        }
        return fetchSessions(USER_ID);
      })
      .then((data) => {
        if (data) setSessions(data.sessions);
      })
      .catch(console.error);
  }

  function handleInteractiveSubmit(payload: InteractiveSubmitPayload) {
    // 重复提交由卡片自身 submitted 态 + interactiveResponding 双重拦截。
    // 不再用 chat.isLoading 拦截——它会吞掉首轮合法提交（提交后流未结束前的正常等待被误判）。
    if (interactiveResponding) return;
    const answer = payload.answer
      ? `答案：${payload.answer}`
      : "用户已完成互动课自测";
    const feedback = payload.feedback ? `；互动反馈：${payload.feedback}` : "";
    const currentNodeId =
      nodes.find((node) => node.status === "in_progress")?.id ?? null;
    if (payload.nodeId && currentNodeId && payload.nodeId !== currentNodeId) {
      return;
    }
    setInteractiveResponding(true);
    const nodeHint = payload.nodeId ? `nodeId: ${payload.nodeId}；` : "";
    return chat.submitHiddenMessage(
      `[Interactive Response] ${nodeHint}${answer}${feedback}`,
      {
        assistantId: `assistant-interactive-${Date.now()}`,
      },
    );
  }

  const currentNodeId =
    nodes.find((node) => node.status === "in_progress")?.id ?? null;

  // lesson 产物经 renderUI 工具以卡片形式出现在对话流（buildFallbackLesson 占位已移除）

  const chatAreaProps = {
    messages: pendingFirstMessage ? pendingFirstMessages : chat.messages,
    input: chat.input,
    isLoading: pendingFirstMessage || chat.isLoading,
    onInputChange: chat.handleInputChange,
    onSubmit: handleSubmit,
    onStop: chat.stop,
    isSuggesting,
    suggestion,
    onSuggest: handleSuggest,
    onApplySuggestion: handleApplySuggestion,
    onDismissSuggestion: handleDismissSuggestion,
    onDiagnosticSubmit: handleDiagnosticSubmit,
    onInteractiveSubmit: handleInteractiveSubmit,
    currentNodeId,
    loadingLabelOverride: firstLessonPreparing
      ? "路线已生成，正在准备第一节互动练习…"
      : interactiveResponding
        ? "老师正在根据你的互动结果继续…"
        : activeMode === "review"
          ? "正在推进复习…"
          : activeMode === "interview"
            ? "正在准备下一道面试题…"
            : undefined,
    diagnosticSubmitted,
    diagnosticAnalyzing,
    teachingMode,
    onTeachingModeChange: setTeachingMode,
    error: diagnosticError ?? chatError,
    currentModel: llmConfigs.find((c) => c.id === selectedConfigId)
      ?.defaultModel,
    llmConfigs: llmConfigs.map((c) => ({
      id: c.id,
      provider: c.provider,
      defaultModel: c.defaultModel,
      isDefault: c.isDefault,
    })),
    selectedConfigId,
    onModelChange: setSelectedConfigId,
    disabled: llmConfigs.length === 0 && !hasEnvConfig,
    masteryTransitionPending,
    nextNodeTitle,
    tokenUsage: chat.tokenUsage,
    contextInfo: chat.contextInfo,
  };

  const showRight = nodes.length > 0 || codePanel;

  if (!loaded && !pendingFirstMessage) {
    return (
      <div className="flex h-full items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="h-8 w-8 animate-pulse-soft rounded-full bg-roadmap-fill" />
          <p className="text-sm text-muted-foreground">加载中...</p>
        </div>
      </div>
    );
  }

  if (pageError) {
    return (
      <div className="flex h-full items-center justify-center">
        <div className="flex flex-col items-center gap-4 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-muted">
            <GraduationCap className="h-7 w-7 text-muted-foreground" />
          </div>
          <div>
            <h2 className="text-lg font-medium text-foreground">加载失败</h2>
            <p className="mt-1 text-sm text-muted-foreground">{pageError}</p>
          </div>
          <button
            type="button"
            onClick={() => navigate("/learn")}
            className="mt-2 rounded-xl bg-primary px-6 py-2.5 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            返回首页
          </button>
        </div>
      </div>
    );
  }

  return (
    <SandboxProvider>
      <div ref={containerRef} className="flex h-full min-w-0">
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          {showRight && (
            <div className="absolute right-3 top-3 z-10 hidden lg:block">
              {rightCollapsed ? (
                <button
                  onClick={() => setRightCollapsed(false)}
                  className="flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-xs text-muted-foreground shadow-sm transition-colors hover:bg-secondary hover:text-foreground"
                >
                  <MapPin className="h-3.5 w-3.5" />
                  <span>
                    路线 {nodes.filter((n) => n.status === "mastered").length}/
                    {nodes.length}
                  </span>
                </button>
              ) : (
                <button
                  onClick={() => setRightCollapsed(true)}
                  className="rounded-lg border border-border bg-card p-2 shadow-sm transition-colors hover:bg-secondary"
                >
                  <PanelRightClose className="h-4 w-4 text-foreground" />
                </button>
              )}
            </div>
          )}
          <ModeTabs
            activeMode={activeMode}
            masteredCount={nodes.filter((n) => n.status === "mastered").length}
            unlocked={sessionStatus === "completed"}
            onChange={handleModeChange}
          />
          <ChatArea
            {...chatAreaProps}
            welcomeContent={
              pendingFirstMessage ? (
                <div className="flex h-full flex-col items-center justify-center gap-3 text-muted-foreground">
                  <div className="flex gap-1">
                    <span
                      className="h-1.5 w-1.5 rounded-full bg-chat-thinking"
                      style={{
                        animation: "pulse-dot 1.4s ease-in-out infinite",
                        animationDelay: "0s",
                      }}
                    />
                    <span
                      className="h-1.5 w-1.5 rounded-full bg-chat-thinking"
                      style={{
                        animation: "pulse-dot 1.4s ease-in-out infinite",
                        animationDelay: "0.2s",
                      }}
                    />
                    <span
                      className="h-1.5 w-1.5 rounded-full bg-chat-thinking"
                      style={{
                        animation: "pulse-dot 1.4s ease-in-out infinite",
                        animationDelay: "0.4s",
                      }}
                    />
                  </div>
                  <p className="text-sm">正在发送…</p>
                </div>
              ) : undefined
            }
          />
          <QuickQuestion sessionId={sessionId} />
        </div>

        {showRight && !rightCollapsed && (
          <>
            <ResizableDivider
              direction="horizontal"
              onResize={handleRightResize}
              className="w-px cursor-col-resize border-0 bg-border/40 hover:bg-primary/30"
            />
            <div
              className="hidden lg:block shrink-0"
              style={{ width: rightWidth }}
            >
              <RightSidebar
                nodes={nodes}
                activeMode={activeMode}
                codePanel={codePanel}
                onCodePanelChange={handleCodePanelChange}
                activeTab={rightTab}
                onTabChange={setRightTab}
                reviewDueNodes={reviewDueNodes}
                onStartReview={handleStartReview}
                reviewActive={activeMode === "review"}
                reviewAttempt={reviewAttempt}
                interviewResult={interviewResult}
                onStartInterview={handleStartInterview}
                onEndInterview={handleEndInterview}
                interviewActive={activeMode === "interview"}
                currentNodeId={selectedNodeId ?? currentNodeId}
                onNodeClick={handleNodeClick}
              />
            </div>
          </>
        )}
      </div>
    </SandboxProvider>
  );
}
