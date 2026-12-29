// apps/web/src/pages/observability/session-list.tsx
import { useState, useEffect, useCallback } from "react";
import { Link } from "react-router";
import {
  getObservabilitySessions,
  type SessionListItem,
} from "@/lib/observability-api";

export function Component() {
  const [sessions, setSessions] = useState<SessionListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false); // ★ Review P1#5：错误态不伪装成空

  const load = useCallback(async () => {
    try {
      setError(false);
      const r = await getObservabilitySessions();
      setSessions(r.sessions);
    } catch {
      setError(true); // ★ 区分错误与空
      setSessions([]);
    }
  }, []);

  useEffect(() => {
    load().then(() => setLoading(false));
  }, [load]);

  if (loading) return <div className="p-8 text-muted-foreground">加载中…</div>;
  if (error)
    return <div className="p-8 text-destructive">加载失败，请重试</div>; // ★ 错误态

  // 汇总（本页）
  const totalCost = sessions.reduce((s, x) => s + x.knownCostFen, 0) / 100;
  const totalTokens = sessions.reduce(
    (s, x) => s + x.totalInputTokens + x.totalOutputTokens,
    0,
  );
  const cacheAvg = sessions.length
    ? Math.round(
        (sessions.reduce(
          (s, x) =>
            s +
            (x.totalInputTokens
              ? x.totalCacheReadTokens / x.totalInputTokens
              : 0),
          0,
        ) /
          sessions.length) *
          100,
      )
    : 0;
  const lowCacheCount = sessions.filter(
    (s) =>
      s.totalInputTokens > 0 &&
      s.totalCacheReadTokens / s.totalInputTokens < 0.4,
  ).length;

  return (
    <div className="mx-auto max-w-6xl p-6">
      <h1 className="mb-1 text-lg font-semibold">可观测性后台</h1>
      <p className="mb-5 text-xs text-muted-foreground">
        所有对话的成本 / 性能 / 质量总览
      </p>
      {/* 3 汇总卡 */}
      <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <SummaryCard label="本页总成本" value={`¥${totalCost.toFixed(2)}`} />
        <SummaryCard
          label="本页总 Token"
          value={`${(totalTokens / 1000).toFixed(1)}k`}
        />
        <SummaryCard label="平均缓存命中率" value={`${cacheAvg}%`} />
      </div>
      {lowCacheCount > 0 && (
        <p className="mb-4 text-xs text-review">
          {lowCacheCount} 个会话缓存率低于 40%
        </p>
      )}
      {/* 表格 */}
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="min-w-[760px] w-full text-sm">
          <thead className="border-b border-border text-xs uppercase text-muted-foreground">
            <tr>
              <th className="p-3 text-left">对话</th>
              <th className="p-3 text-left">模式</th>
              <th className="p-3 text-left">轮次</th>
              <th className="p-3 text-left">成本</th>
              <th className="p-3 text-left">缓存率</th>
              <th className="p-3 text-left">工具数</th>
              <th className="p-3 text-left">最后活跃</th>
              <th className="p-3 text-left">状态</th>
            </tr>
          </thead>
          <tbody>
            {sessions.map((s) => (
              <tr
                key={s.sessionId}
                className="border-b border-border last:border-0 hover:bg-muted"
              >
                <td className="p-3">
                  <Link
                    to={`/observability/${s.sessionId}`}
                    className="font-medium hover:underline"
                  >
                    {s.topic}
                  </Link>
                </td>
                <td className="p-3">
                  <ModeBadge mode={s.activeMode} />
                </td>
                <td className="p-3">{s.turnCount}</td>
                <td className="p-3">¥{(s.knownCostFen / 100).toFixed(4)}</td>
                <td className="p-3">
                  {s.totalInputTokens
                    ? Math.round(
                        (s.totalCacheReadTokens / s.totalInputTokens) * 100,
                      )
                    : 0}
                  %
                </td>
                <td className="p-3">
                  {s.toolCount}
                  {s.hasFailed && (
                    <span className="ml-1 text-destructive" title="含失败调用">
                      ●
                    </span>
                  )}
                </td>
                <td className="p-3 text-xs text-muted-foreground">
                  {new Date(s.updatedAt).toLocaleString("zh-CN")}
                </td>
                <td className="p-3">
                  <CostBadge status={s.costStatus} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {sessions.length === 0 && (
        <p className="py-8 text-center text-sm text-muted-foreground">
          暂无数据
        </p>
      )}
    </div>
  );
}

function SummaryCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <div className="mb-1 text-xs text-muted-foreground">{label}</div>
      <div className="text-2xl font-semibold">{value}</div>
    </div>
  );
}

function CostBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    "no-data": "无数据",
    "in-progress": "进行中",
    complete: "完整",
    partial: "部分",
    unknown: "未知",
  };
  return (
    <span className="rounded bg-muted px-2 py-0.5 text-xs">
      {map[status] ?? status}
    </span>
  );
}

function ModeBadge({ mode }: { mode?: string | null }) {
  const meta = {
    learning: { label: "学习", className: "bg-primary/10 text-primary" },
    review: { label: "复习", className: "bg-review/10 text-review" },
    interview: {
      label: "面试",
      className: "bg-interview/10 text-interview",
    },
  }[mode ?? "learning"] ?? {
    label: mode ?? "未知",
    className: "bg-muted text-muted-foreground",
  };
  return (
    <span className={`rounded px-2 py-0.5 text-xs ${meta.className}`}>
      {meta.label}
    </span>
  );
}
