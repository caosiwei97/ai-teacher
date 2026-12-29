
import { RoadmapNode } from "@/components/roadmap/roadmap-node";
import { CodePanel } from "@/components/sidebar/code-panel";
import { type ActiveMode } from "./mode-tabs";
import type { ReviewAttemptOutput } from "@ai-teacher/shared";
import { MapPin, Code2, RefreshCw, Flame } from "lucide-react";

interface Node {
  id: string;
  index: number;
  title: string;
  description: string;
  status: string;
  masteryScore: number;
}

export interface ReviewDueItem {
  id: string;
  index: number;
  title: string;
  memoryStrength: number;
  isOverdue: boolean;
}

export interface InterviewSummary {
  status: "in_progress" | "completed";
  totalScore: number;
  difficulty: "easy" | "medium" | "hard";
  questionCount: number;
  weakPoints?: string[];
  improvement?: string;
}

interface RightSidebarProps {
  nodes: Node[];
  activeMode: ActiveMode;
  codePanel?: {
    code: string;
    language: string;
    instruction?: string;
  } | null;
  onCodePanelChange?: (code: string) => void;
  activeTab: "roadmap" | "code";
  onTabChange: (tab: "roadmap" | "code") => void;
  reviewDueNodes?: ReviewDueItem[];
  onStartReview?: () => void;
  reviewActive?: boolean;
  reviewAttempt?: ReviewAttemptOutput | null;
  interviewResult?: InterviewSummary | null;
  onStartInterview?: () => void;
  onEndInterview?: () => void;
  interviewActive?: boolean;
  /** 当前选中节点 ID（路线图高亮） */
  currentNodeId?: string | null;
  /** 点击路线图节点回调 */
  onNodeClick?: (nodeId: string) => void;
}

export function RightSidebar({
  nodes,
  activeMode,
  codePanel,
  onCodePanelChange,
  activeTab,
  onTabChange,
  reviewDueNodes = [],
  onStartReview,
  reviewActive = false,
  reviewAttempt = null,
  interviewResult = null,
  onStartInterview,
  onEndInterview,
  interviewActive = false,
  currentNodeId,
  onNodeClick,
}: RightSidebarProps) {
  const hasCode = !!codePanel;
  const mastered = nodes.filter((n) => n.status === "mastered").length;
  const hasReview = mastered > 0;

  const total = nodes.length;
  const progress = total > 0 ? Math.round((mastered / total) * 100) : 0;

  // 学习模式：tab bar 切 roadmap/code/interactive（spec §5.1 决策1）
  const showLearningTabs = activeMode === "learning" && hasCode;
  const isIdeMode = activeTab === "code" && hasCode && activeMode === "learning";
  const codeActive = activeTab === "code";
  const roadmapActive = activeTab === "roadmap";

  const tabBtnStyle = (active: boolean) =>
    isIdeMode
      ? {
          color: active ? "#cdd6f4" : "#6c7086",
          borderBottom: active ? "2px solid #89b4fa" : "2px solid transparent",
        }
      : {
          color: active ? "var(--color-foreground)" : "var(--color-muted-foreground)",
          borderBottom: active ? "2px solid var(--color-primary)" : "2px solid transparent",
        };

  return (
    <div
      className={`flex h-full w-full flex-col${isIdeMode ? "" : " bg-sidebar"}`}
      style={isIdeMode ? { background: "#1e1e2e" } : undefined}
    >
      {/* 学习模式 tab bar（roadmap/code）；复习/面试模式无 tab bar，固定 panel */}
      {showLearningTabs && (
        <div
          className="flex shrink-0 px-2 py-0"
          style={isIdeMode
            ? { background: "#181825", borderBottom: "1px solid #313244" }
            : { borderBottom: "1px solid var(--color-border)" }
          }
        >
          {hasCode && (
            <button
              onClick={() => onTabChange("code")}
              className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium transition-colors"
              style={tabBtnStyle(codeActive)}
            >
              <Code2 className="h-3.5 w-3.5" />
              代码
            </button>
          )}
          <button
            onClick={() => onTabChange("roadmap")}
            className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium transition-colors"
            style={tabBtnStyle(roadmapActive)}
          >
            <MapPin className="h-3.5 w-3.5" />
            学习路线
          </button>
        </div>
      )}

      {/* Tab content：复习/面试模式固定 panel，学习模式按 activeTab */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {activeMode === "review" && hasReview && (
          <ReviewList
            dueNodes={reviewDueNodes}
            onStartReview={onStartReview}
            reviewActive={reviewActive}
            reviewAttempt={reviewAttempt}
          />
        )}

        {activeMode === "interview" && hasReview && (
          <InterviewPanel
            result={interviewResult}
            onStartInterview={onStartInterview}
            onEndInterview={onEndInterview}
            interviewActive={interviewActive}
          />
        )}

        {activeMode === "learning" && activeTab === "roadmap" && (
          <>
            <div className="border-b border-border px-5 py-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold text-foreground">
                    学习路线
                  </h2>
                </div>
                <span className="text-xs text-muted-foreground">
                  {mastered}/{total}
                </span>
              </div>
              {total > 0 && (
                <div className="mt-3">
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="text-[11px] text-muted-foreground">
                      总进度
                    </span>
                    <span className="text-[11px] font-medium text-sidebar-accent">
                      {progress}%
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-roadmap-track">
                    <div
                      className="h-1.5 rounded-full bg-roadmap-fill transition-all duration-500"
                      style={{ width: `${progress}%` }}
                    />
                  </div>
                </div>
              )}
            </div>
            <div className="flex-1 overflow-y-auto p-3">
              {nodes.length === 0 && (
                <div className="flex flex-col items-center justify-center py-12 text-center">
                  <MapPin className="mb-3 h-8 w-8 text-muted-foreground/30" />
                  <p className="text-xs text-muted-foreground">
                    诊断完成后将生成学习路线
                  </p>
                </div>
              )}
              {nodes.map((node, i) => (
                <RoadmapNode
                  key={node.id}
                  index={i + 1}
                  title={node.title}
                  status={
                    node.status as
                      | "mastered"
                      | "in_progress"
                      | "not_started"
                  }
                  masteryScore={node.masteryScore}
                  isLast={i === nodes.length - 1}
                  isSelected={node.id === currentNodeId}
                  onClick={onNodeClick ? () => onNodeClick(node.id) : undefined}
                />
              ))}
            </div>
          </>
        )}

        {activeMode === "learning" && activeTab === "code" && hasCode && (
          <CodePanel
            code={codePanel!.code}
            language={codePanel!.language}
            instruction={codePanel!.instruction}
            onCodeChange={onCodePanelChange ?? (() => {})}
          />
        )}
      </div>
    </div>
  );
}

// 复习清单（spec §3.1 智能推荐 + §5.1 右栏复习态，黄色基调 --color-review）
// Phase 1：有进行中的 attempt 时优先显示 attempt 状态（进度/对错/当前卡），
// 不再显示「今日无到期 / 复习已完成」——那只在无 attempt 时作为全局到期队列呈现。
function ReviewList({
  dueNodes,
  onStartReview,
  reviewActive,
  reviewAttempt,
}: {
  dueNodes: ReviewDueItem[];
  onStartReview?: () => void;
  reviewActive: boolean;
  reviewAttempt?: ReviewAttemptOutput | null;
}) {
  const attemptActive = reviewAttempt?.status === "in_progress";
  const attemptDone = reviewAttempt?.status === "completed";

  return (
    <>
      <div className="border-b border-border px-5 py-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-foreground">今日复习</h2>
          {attemptActive && reviewAttempt ? (
            <span className="text-xs text-muted-foreground">
              {reviewAttempt.answeredCount}/{reviewAttempt.scopeNodeIds.length} 题
            </span>
          ) : (
            <span className="text-xs text-muted-foreground">
              到期 {dueNodes.length} 项
            </span>
          )}
        </div>
        <p className="mt-1 text-[11px] text-muted-foreground">
          {attemptActive
            ? "本轮复习进行中，在对话区逐卡作答"
            : "基于间隔重复算法，到期知识点在此呈现"}
        </p>
        {/* 无 attempt 且未激活 → 开始复习按钮 */}
        {!reviewActive && !attemptActive && dueNodes.length > 0 && onStartReview && (
          <button
            onClick={onStartReview}
            className="mt-3 w-full rounded-lg bg-review/15 px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-review/25"
          >
            🔁 开始复习
          </button>
        )}
        {/* attempt 进行中 → 进度条 + 对错统计 */}
        {attemptActive && reviewAttempt && (
          <div className="mt-3 space-y-2">
            <div className="h-1.5 rounded-full bg-roadmap-track">
              <div
                className="h-1.5 rounded-full bg-review transition-all duration-500"
                style={{
                  width: `${
                    reviewAttempt.scopeNodeIds.length > 0
                      ? Math.round(
                          (reviewAttempt.answeredCount /
                            reviewAttempt.scopeNodeIds.length) *
                            100,
                        )
                      : 0
                  }%`,
                }}
              />
            </div>
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span>✓ 答对 {reviewAttempt.correctCount}</span>
              <span>
                ✗ 答错{" "}
                {reviewAttempt.answeredCount - reviewAttempt.correctCount}
              </span>
            </div>
          </div>
        )}
        {/* attempt 已完成 → 完成总结（替代「复习已完成」空态） */}
        {attemptDone && (
          <p className="mt-3 rounded-lg bg-review/10 px-3 py-2 text-[11px] text-muted-foreground">
            {reviewAttempt?.summary ?? "本轮复习已完成，可返回学习或再开一轮"}
          </p>
        )}
      </div>
      <div className="flex-1 overflow-y-auto p-3">
        {attemptActive && reviewAttempt ? (
          // attempt 进行中：列出本轮 scope 卡片状态（不显示「今日无到期」）
          reviewAttempt.items.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <RefreshCw className="mb-3 h-8 w-8 text-muted-foreground/30" />
              <p className="text-xs text-muted-foreground">
                等待考官出第一张复习卡…
              </p>
            </div>
          ) : (
            reviewAttempt.items.map((it) => {
              const node = reviewAttempt.scopeNodes.find(
                (n) => n.id === it.nodeId,
              );
              return (
                <div
                  key={it.id}
                  className="mb-2 rounded-lg border border-border bg-card p-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium text-foreground">
                      {it.title ?? node?.title ?? "复习卡"}
                    </span>
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                        it.state === "submitted"
                          ? it.correct
                            ? "bg-roadmap-mastered/20 text-roadmap-mastered"
                            : "bg-accent/20 text-accent"
                          : "bg-review/20 text-review"
                      }`}
                    >
                      {it.state === "submitted"
                        ? it.correct
                          ? "答对"
                          : "答错"
                        : "待复习"}
                    </span>
                  </div>
                </div>
              );
            })
          )
        ) : dueNodes.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12 text-center">
            <RefreshCw className="mb-3 h-8 w-8 text-muted-foreground/30" />
            <p className="text-xs text-muted-foreground">
              今日无到期知识点，复习已完成
            </p>
          </div>
        ) : (
          dueNodes.map((n) => (
            <div
              key={n.id}
              className="mb-2 rounded-lg border border-border bg-card p-3"
            >
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-foreground">
                  {n.title}
                </span>
                {n.isOverdue && (
                  <span className="rounded-full bg-review/20 px-1.5 py-0.5 text-[10px] font-semibold text-review">
                    逾期
                  </span>
                )}
              </div>
              <div className="mt-1.5 flex items-center gap-2">
                <div className="h-1 flex-1 rounded-full bg-roadmap-track">
                  <div
                    className="h-1 rounded-full bg-review"
                    style={{ width: `${Math.round(n.memoryStrength * 100)}%` }}
                  />
                </div>
                <span className="text-[10px] text-muted-foreground">
                  {(n.memoryStrength * 100).toFixed(0)}%
                </span>
              </div>
            </div>
          ))
        )}
      </div>
    </>
  );
}

// 面试入口 + 结果摘要（spec §4.1 + §5.1 右栏面试态，红色基调 --color-interview）
const DIFFICULTY_LABEL: Record<InterviewSummary["difficulty"], string> = {
  easy: "🟢 初级",
  medium: "🟡 中级",
  hard: "🔴 高级",
};

function InterviewPanel({
  result,
  onStartInterview,
  onEndInterview,
  interviewActive,
}: {
  result: InterviewSummary | null;
  onStartInterview?: () => void;
  onEndInterview?: () => void;
  interviewActive: boolean;
}) {
  const completed = result?.status === "completed";
  return (
    <>
      <div className="border-b border-border px-5 py-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-foreground">面试模式</h2>
          {result && (
            <span className="text-xs text-muted-foreground">
              {completed ? "已复盘" : "进行中"}
            </span>
          )}
        </div>
        <p className="mt-1 text-[11px] text-muted-foreground">
          全程不讲解只追问，高压检验已学知识
        </p>
        {!interviewActive && onStartInterview && (
          <button
            onClick={onStartInterview}
            className="mt-3 w-full rounded-lg bg-interview/20 px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-interview/30"
          >
            🔥 开始面试
          </button>
        )}
        {interviewActive && !result && (
          <p className="mt-3 rounded-lg bg-interview/10 px-3 py-2 text-[11px] text-muted-foreground">
            面试进行中，在对话区作答
          </p>
        )}
      </div>
      <div className="flex-1 overflow-y-auto p-3">
        {result ? (
          completed ? (
            // Phase 1：已完成 → 复盘态（分数 + 薄弱点），不再显示「面试进行中」
            <div className="rounded-lg border border-border bg-card p-4">
              <div className="flex items-baseline justify-center gap-1">
                <span className="text-3xl font-bold text-interview">
                  {result.totalScore}
                </span>
                <span className="text-xs text-muted-foreground">/ 100</span>
              </div>
              <div className="mt-3 space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">难度</span>
                  <span className="text-foreground">
                    {DIFFICULTY_LABEL[result.difficulty]}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">题数</span>
                  <span className="text-foreground">{result.questionCount}</span>
                </div>
              </div>
              {result.weakPoints && result.weakPoints.length > 0 && (
                <div className="mt-3 border-t border-border pt-3">
                  <p className="mb-1.5 text-[11px] font-medium text-muted-foreground">
                    薄弱点
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {result.weakPoints.map((w, i) => (
                      <span
                        key={i}
                        className="rounded-full bg-interview/10 px-2 py-0.5 text-[10px] text-interview"
                      >
                        {w}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              <p className="mt-3 text-center text-[11px] text-muted-foreground">
                详细复盘见对话区评分卡
              </p>
            </div>
          ) : (
            // Phase 1：进行中 → 显示「待评分」（不显示 0/100）+「结束并复盘」按钮
            <div className="rounded-lg border border-border bg-card p-4">
              <div className="flex items-center justify-center">
                <span className="text-sm font-medium text-muted-foreground">
                  待评分
                </span>
              </div>
              <div className="mt-3 space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">难度</span>
                  <span className="text-foreground">
                    {DIFFICULTY_LABEL[result.difficulty]}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">已答题数</span>
                  <span className="text-foreground">{result.questionCount}</span>
                </div>
              </div>
              {onEndInterview && (
                <button
                  onClick={onEndInterview}
                  className="mt-4 w-full rounded-lg bg-interview/20 px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-interview/30"
                >
                  🏁 结束并复盘
                </button>
              )}
            </div>
          )
        ) : (
          <div className="flex flex-col items-center justify-center py-12 text-center">
            <Flame className="mb-3 h-8 w-8 text-muted-foreground/30" />
            <p className="text-xs text-muted-foreground">
              点击"开始面试"进入高压检验
            </p>
          </div>
        )}
      </div>
    </>
  );
}
