// apps/web/src/pages/observability/session-detail.tsx
import { useState, useEffect, useCallback } from "react";
import { useParams, Link } from "react-router";
import {
  getSessionDetail,
  getSessionSummary,
  type TurnGroup,
  type TimelineItem,
  type SessionSummary,
  type SessionDetail,
  type CostStatus,
} from "@/lib/observability-api";

export function Component() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const [detail, setDetail] = useState<SessionDetail | null>(null);
  const [summary, setSummary] = useState<SessionSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false); // ★ Review P1#5：错误态不伪装成空

  const load = useCallback(async () => {
    if (!sessionId) return;
    try {
      setError(false);
      const [d, s] = await Promise.all([
        getSessionDetail(sessionId),
        getSessionSummary(sessionId),
      ]);
      setDetail(d);
      setSummary(s);
    } catch {
      setError(true);
      setDetail(null);
      setSummary(null);
    }
  }, [sessionId]);

  useEffect(() => {
    load().then(() => setLoading(false));
  }, [load]);

  if (loading) return <div className="p-8 text-muted-foreground">加载中…</div>;
  if (error)
    return <div className="p-8 text-destructive">加载失败，请重试</div>; // ★ 错误态
  if (!summary || !detail)
    return <div className="p-8 text-muted-foreground">无数据</div>; // ★ 空态

  return (
    <div className="mx-auto max-w-5xl p-6">
      <Link
        to="/observability"
        className="mb-4 inline-block text-xs text-muted-foreground hover:underline"
      >
        ← 返回列表
      </Link>
      <div className="mb-3">
        <CostBadge status={summary.costStatus} />
      </div>
      {/* 汇总卡 */}
      <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Stat
          label="总成本"
          value={`¥${(summary.knownCostFen / 100).toFixed(2)}（≈$${summary.approxUsd.toFixed(2)}）`}
        />
        <Stat
          label="总 Token"
          value={`入 ${(summary.totalInputTokens / 1000).toFixed(1)}k / 出 ${(summary.totalOutputTokens / 1000).toFixed(1)}k`}
        />
        <Stat
          label="缓存率"
          value={
            summary.totalInputTokens
              ? `${Math.round((summary.totalCacheReadTokens / summary.totalInputTokens) * 100)}%`
              : "—"
          }
        />
        <Stat
          label="总耗时"
          value={`${(summary.totalDurationMs / 1000).toFixed(1)}s`}
        />
        <Stat label="工具调用" value={`${summary.toolCount}`} />
      </div>
      {/* 成本分布 */}
      <h3 className="mb-2 text-xs font-semibold uppercase text-muted-foreground">
        成本分布（按调用类型）
      </h3>
      <div className="mb-6">
        {summary.phaseCost.map((p) => {
          const max = Math.max(...summary.phaseCost.map((x) => x.cost), 1);
          return (
            <div key={p.phase} className="mb-2 flex items-center gap-3 text-sm">
              <div className="w-32">{p.phase}</div>
              <div className="h-4 flex-1 overflow-hidden rounded bg-muted">
                <div
                  className="h-full rounded bg-primary"
                  style={{ width: `${(p.cost / max) * 100}%` }}
                />
              </div>
              <div className="w-16 text-right">
                ¥{(p.cost / 100).toFixed(4)}
              </div>
            </div>
          );
        })}
      </div>
      {/* 时间线：按 turn 分组 */}
      <h3 className="mb-2 text-xs font-semibold uppercase text-muted-foreground">
        链路时间线
      </h3>
      <div>
        {detail.turns.map((turn) => (
          <TurnBlock key={turn.turnTraceId} turn={turn} />
        ))}
        {/* ★ session-level 组（title/compaction 等 turnTraceId=null 的调用） */}
        {detail.sessionLevel.items.length > 0 && (
          <div className="mb-4">
            <div className="mb-1 text-xs text-muted-foreground">会话级调用</div>
            {detail.sessionLevel.items.map((item) => (
              <SpanRow key={item.id} item={item} indented />
            ))}
          </div>
        )}
        {detail.turns.length === 0 &&
          detail.sessionLevel.items.length === 0 && (
            <p className="py-4 text-center text-sm text-muted-foreground">
              无链路数据
            </p>
          )}
      </div>
    </div>
  );
}

function TurnBlock({ turn }: { turn: TurnGroup }) {
  return (
    <div
      className="mb-4 border-l-2 border-border pl-5"
      style={{ marginLeft: 8 }}
    >
      <div className="mb-1.5 flex items-center gap-2 text-sm">
        <span
          className="h-3 w-3 rounded-full"
          style={{
            background:
              turn.status === "error"
                ? "var(--color-interview)"
                : "var(--color-primary)",
          }}
        />
        <strong>轮次</strong>
        <span className="text-xs text-muted-foreground">
          {turn.durationMs ? `${(turn.durationMs / 1000).toFixed(1)}s` : ""} · ¥
          {(turn.knownCostFen / 100).toFixed(4)}
        </span>
      </div>
      {turn.items.map((item) => (
        <SpanRow key={item.id} item={item} indented />
      ))}
    </div>
  );
}

function SpanRow({
  item,
  indented,
}: {
  item: TimelineItem;
  indented?: boolean;
}) {
  const failed = item.status === "error" || item.status === "aborted";
  const icon =
    item.type === "tool" ? "🔧" : item.phase === "delegate-task" ? "🌀" : "🤖";
  const tokenFlow =
    item.type === "generation"
      ? `${item.inputTokens ?? 0} → ${item.outputTokens ?? 0}`
      : null;
  const inputTokens = item.inputTokens ?? 0;
  const cacheRate =
    item.type === "generation" && inputTokens > 0
      ? Math.round(((item.cacheReadTokens ?? 0) / inputTokens) * 100)
      : null;
  return (
    <div
      className={`flex items-center gap-3 rounded px-2 py-1.5 text-sm hover:bg-muted ${
        failed ? "text-destructive" : ""
      } ${indented ? "ml-6" : ""}`}
    >
      <span>{icon}</span>
      <span className="flex-1">
        {item.type === "generation"
          ? `${item.phase} · ${item.modelId}`
          : item.toolName}
      </span>
      {tokenFlow && (
        <span className="text-xs text-muted-foreground">
          Token {tokenFlow}
          {cacheRate != null ? ` · 缓存 ${cacheRate}%` : ""}
        </span>
      )}
      <span
        className={
          failed ? "text-xs text-destructive" : "text-xs text-muted-foreground"
        }
      >
        {item.status}
      </span>
      <span className="text-xs text-muted-foreground">
        {item.durationMs != null ? `${item.durationMs}ms` : ""}
      </span>
      {item.totalCostFen != null && (
        <span className="text-xs">¥{(item.totalCostFen / 100).toFixed(4)}</span>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border bg-card p-3">
      <div className="mb-1 text-xs text-muted-foreground">{label}</div>
      <div className="text-xl font-semibold">{value}</div>
    </div>
  );
}

function CostBadge({ status }: { status: CostStatus }) {
  const labels: Record<CostStatus, string> = {
    "no-data": "无数据",
    "in-progress": "进行中",
    complete: "完整",
    partial: "部分",
    unknown: "未知",
  };
  return (
    <span className="rounded bg-muted px-2 py-0.5 text-xs">
      {labels[status]}
    </span>
  );
}
