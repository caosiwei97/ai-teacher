import { cn } from "@/lib/utils";
import { ChevronRight, ChevronLeft, Plus, Archive, Settings, MessageSquare, Activity } from "lucide-react";
import { Logo } from "@/components/logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { Link } from "react-router";
import type { ActiveLearningMode, SessionProgress } from "@/lib/api-client";

interface Session {
  id: string;
  topic: string;
  status: string;
  activeMode?: ActiveLearningMode;
  progress: SessionProgress;
  updatedAt?: string;
}

// 模式图标 + 主色（spec §5.3③ 会话前模式图标 + §5.5 进度条颜色随模式）
function modeIcon(activeMode?: string): string {
  if (activeMode === "review") return "🔁";
  if (activeMode === "interview") return "🔥";
  return "🌱";
}
function modeColorVar(activeMode?: string): string {
  if (activeMode === "review") return "var(--color-review)";
  if (activeMode === "interview") return "var(--color-interview)";
  return "var(--color-primary)";
}

// 三分类（按 session.status）：新对话(诊断中) / 学习中 / 已完成
interface SessionGroup {
  key: "diagnosing" | "active" | "completed";
  label: string;
  dotColor: string;
  sessions: Session[];
}

function groupSessionsByStatus(sessions: Session[]): SessionGroup[] {
  const buckets: Record<SessionGroup["key"], Session[]> = {
    diagnosing: [],
    active: [],
    completed: [],
  };
  for (const s of sessions) {
    if (s.status === "diagnosing") buckets.diagnosing.push(s);
    else if (s.status === "completed") buckets.completed.push(s);
    else if (s.status === "active") buckets.active.push(s);
  }
  const byRecent = (a: Session, b: Session) =>
    (b.updatedAt ?? "").localeCompare(a.updatedAt ?? "");
  return [
    { key: "diagnosing", label: "新对话", dotColor: "var(--color-primary)", sessions: buckets.diagnosing.sort(byRecent) },
    { key: "active", label: "学习中", dotColor: "var(--color-primary)", sessions: buckets.active.sort(byRecent) },
    { key: "completed", label: "已完成", dotColor: "var(--color-accent)", sessions: buckets.completed.sort(byRecent) },
  ];
}

// 相对时间（"刚刚 / N 分钟前 / N 小时前 / N 天前 / N 周前"），updatedAt 缺失返回空串
function relativeTime(updatedAt?: string): string {
  if (!updatedAt) return "";
  const diff = Date.now() - new Date(updatedAt).getTime();
  const min = Math.floor(diff / 60000);
  if (min < 1) return "刚刚";
  if (min < 60) return `${min} 分钟前`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} 小时前`;
  const day = Math.floor(hr / 24);
  if (day < 7) return `${day} 天前`;
  return `${Math.floor(day / 7)} 周前`;
}

interface LeftSidebarProps {
  sessions: Session[];
  currentSessionId?: string;
  onSelect: (id: string) => void;
  collapsed?: boolean;
  onToggle?: () => void;
  onNewSession?: () => void;
  onArchiveSession?: (id: string) => void;
  onNavigate?: () => void;
  /** 正在流式响应的会话 ID 集合（标题右侧显示转圈） */
  streamingSessionIds?: string[];
}

export function LeftSidebar({
  sessions,
  currentSessionId,
  onSelect,
  collapsed,
  onToggle,
  onNewSession,
  onArchiveSession,
  onNavigate,
  streamingSessionIds = [],
}: LeftSidebarProps) {
  const groups = groupSessionsByStatus(sessions);
  const streamingSet = new Set(streamingSessionIds);

  // 统一会话卡片（三分类共用）：图标 + 标题 + 副标 + 进度条 + 时间戳 + 流式转圈
  function renderSessionRow(s: Session) {
    const isActive = s.id === currentSessionId;
    const isStreaming = streamingSet.has(s.id);
    const progress = s.progress.totalNodes > 0
      ? Math.round((s.progress.masteredNodes / s.progress.totalNodes) * 100)
      : 0;
    const subText = s.status === "diagnosing"
      ? "诊断中…"
      : s.progress.currentNodeTitle
        ? `当前：${s.progress.currentNodeTitle}`
        : s.status === "completed"
          ? "可复习 · 可面试"
          : "";
    return (
      <div key={s.id} className="group relative mb-1">
        <button
          onClick={() => onSelect(s.id)}
          data-testid="session-item"
          className={cn(
            "w-full rounded-lg px-3 py-2.5 text-left transition-all duration-150",
            isActive
              ? "bg-sidebar-active text-sidebar-accent-foreground border-l-2 border-sidebar-accent"
              : "text-sidebar-foreground hover:bg-sidebar-hover",
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <p className="truncate text-[13px] font-medium leading-snug">
              <span className="mr-1.5">{modeIcon(s.activeMode)}</span>
              {s.topic}
            </p>
            {isStreaming && (
              <span
                aria-label="AI 响应中"
                className="inline-block h-3 w-3 shrink-0 animate-spin rounded-full border-[1.5px] border-primary/20 border-t-primary"
              />
            )}
          </div>
          {subText && (
            <p className={cn("mt-1 truncate pr-6 text-[10px]", isActive ? "text-sidebar-accent-foreground/70" : "text-sidebar-muted")}>
              {subText}
            </p>
          )}
          {/* 进度条：有节点时显示真实进度，否则显示空轨道（统一卡片结构） */}
          <div className="mt-1.5 flex items-center gap-2">
            <div className="h-1 flex-1 rounded-full bg-sidebar-hover">
              <div
                className="h-1 rounded-full transition-all"
                style={{ width: `${progress}%`, background: modeColorVar(s.activeMode) }}
              />
            </div>
            <span className={cn("text-[10px]", isActive ? "text-sidebar-accent-foreground/70" : "text-sidebar-muted")}>
              {s.progress.totalNodes > 0 ? `${s.progress.masteredNodes}/${s.progress.totalNodes}` : "—"}
            </span>
          </div>
          {s.updatedAt && (
            <p className="mt-1 text-[9px] text-sidebar-muted/60">{relativeTime(s.updatedAt)}</p>
          )}
        </button>
        {onArchiveSession && (
          <button
            onClick={(e) => { e.stopPropagation(); onArchiveSession(s.id); }}
            className="absolute right-2 top-2.5 rounded p-1 text-sidebar-muted opacity-0 transition-opacity group-hover:opacity-100 hover:text-destructive"
            aria-label={`归档 ${s.topic}`}
          >
            <Archive className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    );
  }

  if (collapsed) {
    return (
      <div className="flex h-full w-14 shrink-0 flex-col items-center border-r border-sidebar-border bg-sidebar py-4 transition-all duration-300">
        <div className="flex h-8 w-8 items-center justify-center" title="AI Teacher">
          <Logo size={28} />
        </div>

        {onNewSession && (
          <button
            onClick={onNewSession}
            className="mt-4 flex h-8 w-8 items-center justify-center rounded-md text-sidebar-muted transition-colors hover:bg-sidebar-hover hover:text-sidebar-foreground"
            title="新建会话"
          >
            <Plus className="h-4 w-4" />
          </button>
        )}

        <button
          onClick={onToggle}
          className="mt-2 flex h-8 w-8 items-center justify-center rounded-md text-sidebar-muted transition-colors hover:bg-sidebar-hover hover:text-sidebar-foreground"
          title="展开会话列表"
        >
          <MessageSquare className="h-4 w-4" />
        </button>

        <div className="flex-1" />

        <div className="mb-2">
          <ThemeToggle />
        </div>

        <Link
          to="/observability"
          onClick={onNavigate}
          className="mb-2 flex h-8 w-8 items-center justify-center rounded-md text-sidebar-muted transition-colors hover:bg-sidebar-hover hover:text-sidebar-foreground"
          title="可观测性"
        >
          <Activity className="h-4 w-4" />
        </Link>

        <Link
          to="/settings"
          onClick={onNavigate}
          className="mb-2 flex h-8 w-8 items-center justify-center rounded-md text-sidebar-muted transition-colors hover:bg-sidebar-hover hover:text-sidebar-foreground"
          title="模型设置"
        >
          <Settings className="h-4 w-4" />
        </Link>

        <button
          onClick={onToggle}
          className="flex h-8 w-8 items-center justify-center rounded-md text-sidebar-muted transition-colors hover:bg-sidebar-hover hover:text-sidebar-foreground"
          title="展开侧栏"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
    );
  }

  return (
    <div className="flex h-full w-[280px] shrink-0 flex-col bg-sidebar text-sidebar-foreground">
      <div className="flex items-center justify-between px-5 py-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center">
            <Logo size={28} />
          </div>
          <h1 className="text-sm font-semibold tracking-tight">AI Teacher</h1>
        </div>
        <div className="flex items-center gap-1">
          <ThemeToggle />
          <button
            onClick={onToggle}
            aria-label="收起侧栏"
            className="rounded-md p-1 text-sidebar-muted transition-colors hover:bg-sidebar-hover hover:text-sidebar-foreground"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
        </div>
      </div>

      {onNewSession && (
        <div className="px-3 pb-6">
          <button
            onClick={onNewSession}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-sidebar-accent/40 bg-sidebar-accent/10 px-3 py-2 text-sm font-medium text-sidebar-accent transition-colors hover:bg-sidebar-accent/20"
          >
            <Plus className="h-4 w-4" />
            新对话
          </button>
        </div>
      )}

      <div className="flex-1 overflow-y-auto px-3 pb-4">
        {groups.map((group) => (
          <div key={group.key} className="mb-5" data-testid={`session-group-${group.key}`}>
            <div className="mb-2 flex items-center gap-1.5 px-2 text-[11px] font-semibold text-sidebar-muted">
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: group.dotColor }} />
              {group.label}
              <span className="ml-auto rounded-full bg-sidebar-hover/80 px-1.5 py-0.5 text-[10px] font-medium text-sidebar-muted/80">
                {group.sessions.length}
              </span>
            </div>
            {group.sessions.length > 0 ? (
              group.sessions.map((s) => renderSessionRow(s))
            ) : (
              <p className="px-3 py-1.5 text-[11px] text-sidebar-muted/40">暂无</p>
            )}
          </div>
        ))}
      </div>

      <div className="border-t border-sidebar-border px-3 py-3">
        <Link
          to="/observability"
          onClick={onNavigate}
          className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] text-sidebar-muted transition-colors hover:bg-sidebar-hover hover:text-sidebar-foreground"
        >
          <Activity className="h-4 w-4" />
          可观测性
        </Link>
        <Link
          to="/settings"
          onClick={onNavigate}
          className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] text-sidebar-muted transition-colors hover:bg-sidebar-hover hover:text-sidebar-foreground"
        >
          <Settings className="h-4 w-4" />
          模型设置
        </Link>
      </div>
    </div>
  );
}
