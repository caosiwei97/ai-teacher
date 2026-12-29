// 复习模式数据服务（spec §3）：到期清单 / 提交结果更新记忆强度 / 薄弱点汇总。
// 算法源用 spaced-repetition 纯函数；本服务封装 prisma 读写。
// server（review API）与 worker（recordReviewResult tool）共用，单一更新入口。

import { prisma } from "@ai-teacher/db";
import {
  applyReviewResult,
  selectDueReviewNodes,
  type ReviewOutcome,
  type ReviewableNode,
} from "./spaced-repetition";
import type {
  ReviewAttemptOutput,
  ReviewAttemptItem,
  ReviewItemState,
} from "../schemas/review";

// 薄弱点阈值：memoryStrength 低于此值视为衰退需重学（spec §3.3 薄弱点清单）
const WEAK_STRENGTH_THRESHOLD = 0.6;

export class ReviewAttemptConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReviewAttemptConflictError";
  }
}

export interface ReviewDueItem {
  id: string;
  index: number;
  title: string;
  description: string;
  memoryStrength: number;
  lastReviewedAt: Date | null;
  nextReviewAt: Date | null;
  reviewInterval: number;
  isOverdue: boolean;
}

export interface ReviewSubmitResult extends ReviewOutcome {
  nodeId: string;
  title: string;
}

export interface ReviewSummary {
  totalMastered: number;
  weakNodes: Array<{
    id: string;
    title: string;
    memoryStrength: number;
    reviewInterval: number;
    lastReviewedAt: Date | null;
  }>;
}

export const ReviewService = {
  /** 今日到期复习清单（spec §3.1 智能推荐）：mastered + 间隔重复到期 */
  async getDueNodes(sessionId: string, now: Date = new Date()): Promise<ReviewDueItem[]> {
    const session = await prisma.session.findUnique({
      where: { id: sessionId },
      include: { roadmap: { include: { nodes: { orderBy: { index: "asc" } } } } },
    });
    if (!session?.roadmap) return [];
    const due = selectDueReviewNodes(
      session.roadmap.nodes as ReviewableNode[],
      now,
    );
    return due.map((n) => ({
      id: n.id,
      index: n.index,
      title: n.title,
      description: n.description,
      memoryStrength: n.memoryStrength,
      lastReviewedAt: n.lastReviewedAt,
      nextReviewAt: n.nextReviewAt,
      reviewInterval: n.reviewInterval,
      isOverdue: n.isOverdue,
    }));
  },

  /** 提交复习结果，更新记忆强度与下次复习时间（spec §3.3）。抽认卡/回忆测验共用入口 */
  async submitResult(
    nodeId: string,
    correct: boolean,
    now: Date = new Date(),
  ): Promise<ReviewSubmitResult> {
    const node = await prisma.node.findUnique({
      where: { id: nodeId },
      select: { id: true, title: true, memoryStrength: true, reviewInterval: true },
    });
    if (!node) throw new Error(`Review node not found: ${nodeId}`);

    const outcome = applyReviewResult(
      { memoryStrength: node.memoryStrength, reviewInterval: node.reviewInterval },
      correct,
      now,
    );
    await prisma.node.update({
      where: { id: nodeId },
      data: {
        memoryStrength: outcome.memoryStrength,
        lastReviewedAt: outcome.lastReviewedAt,
        nextReviewAt: outcome.nextReviewAt,
        reviewInterval: outcome.reviewInterval,
      },
    });
    return { ...outcome, nodeId: node.id, title: node.title };
  },

  /** 薄弱点汇总（spec §3.3 错题本 + 薄弱点清单）：低记忆强度 mastered 节点，可一键转回学习模式重学 */
  async getSummary(sessionId: string): Promise<ReviewSummary> {
    const session = await prisma.session.findUnique({
      where: { id: sessionId },
      include: { roadmap: { include: { nodes: { orderBy: { index: "asc" } } } } },
    });
    const nodes = (session?.roadmap?.nodes ?? []) as ReviewableNode[];
    const mastered = nodes.filter((n) => n.status === "mastered");
    const weakNodes = mastered
      .filter((n) => n.memoryStrength < WEAK_STRENGTH_THRESHOLD)
      .sort((a, b) => a.memoryStrength - b.memoryStrength)
      .map((n) => ({
        id: n.id,
        title: n.title,
        memoryStrength: n.memoryStrength,
        reviewInterval: n.reviewInterval,
        lastReviewedAt: n.lastReviewedAt,
      }));
    return { totalMastered: mastered.length, weakNodes };
  },

  // ─── 主题课程化 Phase 1：复习 attempt 生命周期（spec §7 Phase 1 / §3.3） ───

  /** 开始一轮复习 attempt（幂等）：范围 = 当前到期节点快照，逐卡建 new 状态 item */
  async startAttempt(
    sessionId: string,
    now: Date = new Date(),
  ): Promise<ReviewAttemptOutput | null> {
    const due = await ReviewService.getDueNodes(sessionId, now);
    const existing = await prisma.reviewAttempt.findFirst({
      where: { sessionId, status: "in_progress" },
      orderBy: { createdAt: "desc" },
      include: { items: true },
    });
    if (existing) return buildAttemptOutput(existing);
    if (due.length === 0) return null;

    const scopeNodeIds = due.map((n) => n.id);
    const attempt = await prisma.reviewAttempt.create({
      data: {
        sessionId,
        status: "in_progress",
        scopeNodeIds,
        startedAt: now,
        items: {
          create: scopeNodeIds.map((id) => ({ nodeId: id, state: "new" as const })),
        },
      },
      include: { items: true },
    });
    return buildAttemptOutput(attempt);
  },

  /**
   * 当前复习 attempt（右侧栏优先消费此状态）。
   * 主题课程化 Phase 1 修复：无 in_progress 时回退到最近一次 completed，
   * 让右栏在复习完成后能稳定渲染复盘态（spec 验收：答完最后一题后右栏显示完成/复盘，不再显示「进行中」）。
   */
  async getCurrentAttempt(
    sessionId: string,
  ): Promise<ReviewAttemptOutput | null> {
    const inProgress = await prisma.reviewAttempt.findFirst({
      where: { sessionId, status: "in_progress" },
      orderBy: { createdAt: "desc" },
      include: { items: true },
    });
    if (inProgress) return buildAttemptOutput(inProgress);
    const lastCompleted = await prisma.reviewAttempt.findFirst({
      where: { sessionId, status: "completed" },
      orderBy: { completedAt: "desc" },
      include: { items: true },
    });
    if (!lastCompleted) return null;
    return buildAttemptOutput(lastCompleted);
  },

  /** 翻面时写 revealed 中间态，避免 ReviewAttemptItem 状态机只停留在 schema */
  async revealItem(
    sessionId: string,
    nodeId: string,
  ): Promise<ReviewAttemptOutput | null> {
    return updateAttemptItemState(sessionId, nodeId, "revealed");
  },

  /** 学习者已自评但尚未完成记忆强度提交时写 answered 中间态 */
  async markItemAnswered(
    sessionId: string,
    nodeId: string,
    correct: boolean,
    note?: string,
  ): Promise<ReviewAttemptOutput | null> {
    return updateAttemptItemState(sessionId, nodeId, "answered", correct, note);
  },

  /** 记录一张复习卡的作答：更新 Node 间隔重复 + attempt item 状态机 + 进度计数（幂等） */
  async recordAnswer(
    sessionId: string,
    nodeId: string,
    correct: boolean,
    note?: string,
    now: Date = new Date(),
  ): Promise<{
    outcome: ReviewSubmitResult;
    attempt: ReviewAttemptOutput | null;
  }> {
    const { outcome, attempt } = await prisma.$transaction(async (tx) => {
      const attempt = await tx.reviewAttempt.findFirst({
        where: { sessionId, status: "in_progress" },
        orderBy: { createdAt: "desc" },
        include: { items: true },
      });
      if (!attempt) {
        throw new ReviewAttemptConflictError("No active review attempt");
      }

      const item = attempt.items.find((it) => it.nodeId === nodeId);
      if (!attempt.scopeNodeIds.includes(nodeId) || !item) {
        throw new ReviewAttemptConflictError(
          "Review node is outside current attempt scope",
        );
      }
      if (item.state === "submitted") {
        throw new ReviewAttemptConflictError(
          "Review item has already been submitted",
        );
      }

      const node = await tx.node.findUnique({
        where: { id: nodeId },
        select: {
          id: true,
          title: true,
          memoryStrength: true,
          reviewInterval: true,
        },
      });
      if (!node) throw new Error(`Review node not found: ${nodeId}`);

      const outcome = applyReviewResult(
        { memoryStrength: node.memoryStrength, reviewInterval: node.reviewInterval },
        correct,
        now,
      );
      await tx.node.update({
        where: { id: nodeId },
        data: {
          memoryStrength: outcome.memoryStrength,
          lastReviewedAt: outcome.lastReviewedAt,
          nextReviewAt: outcome.nextReviewAt,
          reviewInterval: outcome.reviewInterval,
        },
      });

      await tx.reviewAttemptItem.update({
        where: { id: item.id },
        data: { state: "submitted", correct, note: note ?? null },
      });

      const refreshed = await tx.reviewAttempt.findUnique({
        where: { id: attempt.id },
        include: { items: true },
      });
      const submitted = (refreshed?.items ?? []).filter(
        (it) => it.state === "submitted",
      );
      // 主题课程化 Phase 1 修复（spec 验收：复习答完最后一题后 attempt 必定 completed）：
      // 当本轮 scope 全部 submitted 时，原子置 completed + completedAt + summary，
      // 不再依赖 mode 切回 learning 才完成。右栏据 status=completed 切复盘态。
      const allDone =
        refreshed !== null &&
        submitted.length === attempt.scopeNodeIds.length &&
        attempt.scopeNodeIds.length > 0;
      if (allDone) {
        const correct = submitted.filter((it) => it.correct).length;
        await tx.reviewAttempt.update({
          where: { id: attempt.id },
          data: {
            answeredCount: submitted.length,
            correctCount: correct,
            status: "completed",
            completedAt: now,
            summary: buildReviewAttemptSummary(
              submitted.length,
              correct,
              attempt.scopeNodeIds.length,
            ),
          },
        });
      } else {
        await tx.reviewAttempt.update({
          where: { id: attempt.id },
          data: {
            answeredCount: submitted.length,
            correctCount: submitted.filter((it) => it.correct).length,
          },
        });
      }

      const finalAttempt = await tx.reviewAttempt.findUnique({
        where: { id: attempt.id },
        include: { items: true },
      });
      return {
        outcome: { ...outcome, nodeId: node.id, title: node.title },
        attempt: finalAttempt,
      };
    });
    return {
      outcome,
      attempt: attempt ? await buildAttemptOutput(attempt) : null,
    };
  },

  /** 结束复习 attempt：置 completed + completedAt + 总结（mode 切回 learning 或复习完成时调用） */
  async completeAttempt(
    sessionId: string,
    summary?: string,
    now: Date = new Date(),
  ): Promise<ReviewAttemptOutput | null> {
    const attempt = await prisma.reviewAttempt.findFirst({
      where: { sessionId, status: "in_progress" },
      orderBy: { createdAt: "desc" },
      include: { items: true },
    });
    if (!attempt) return null;
    await prisma.reviewAttempt.update({
      where: { id: attempt.id },
      data: { status: "completed", completedAt: now, summary },
    });
    const finalAttempt = await prisma.reviewAttempt.findUnique({
      where: { id: attempt.id },
      include: { items: true },
    });
    return finalAttempt ? await buildAttemptOutput(finalAttempt) : null;
  },
};

/** 复习 attempt 完成时的总结文案（写 completedAt 时一并写 summary） */
function buildReviewAttemptSummary(
  answered: number,
  correct: number,
  total: number,
): string {
  const rate = total > 0 ? Math.round((correct / total) * 100) : 0;
  const trend = rate >= 80 ? "记忆稳固" : rate >= 50 ? "部分需要巩固" : "建议重学薄弱点";
  return `本轮复习完成：答对 ${correct}/${answered}（正确率 ${rate}%），${trend}。可返回学习或再开一轮。`;
}

async function updateAttemptItemState(
  sessionId: string,
  nodeId: string,
  nextState: Extract<ReviewItemState, "revealed" | "answered">,
  correct?: boolean,
  note?: string,
): Promise<ReviewAttemptOutput | null> {
  const attempt = await prisma.reviewAttempt.findFirst({
    where: { sessionId, status: "in_progress" },
    orderBy: { createdAt: "desc" },
    include: { items: true },
  });
  if (!attempt) {
    throw new ReviewAttemptConflictError("No active review attempt");
  }

  const item = attempt.items.find((it) => it.nodeId === nodeId);
  if (!attempt.scopeNodeIds.includes(nodeId) || !item) {
    throw new ReviewAttemptConflictError(
      "Review node is outside current attempt scope",
    );
  }
  if (item.state === "submitted") {
    throw new ReviewAttemptConflictError(
      "Review item has already been submitted",
    );
  }
  if (nextState === "revealed" && item.state !== "new") {
    return buildAttemptOutput(attempt);
  }
  if (nextState === "answered" && item.state === "answered") {
    return buildAttemptOutput(attempt);
  }

  await prisma.reviewAttemptItem.update({
    where: { id: item.id },
    data:
      nextState === "answered"
        ? { state: nextState, correct, note: note ?? null }
        : { state: nextState },
  });

  const refreshed = await prisma.reviewAttempt.findUnique({
    where: { id: attempt.id },
    include: { items: true },
  });
  return refreshed ? buildAttemptOutput(refreshed) : null;
}

/**
 * 把持久化的 ReviewAttempt（含 items）映射为 API 输出。
 * 节点 title/memoryStrength 从 roadmap 节点加载（已答节点会移出 due 队列，故取全量节点）。
 */
async function buildAttemptOutput(attempt: {
  id: string;
  sessionId: string;
  status: "in_progress" | "completed" | "abandoned";
  scopeNodeIds: string[];
  answeredCount: number;
  correctCount: number;
  startedAt: Date;
  completedAt: Date | null;
  summary: string | null;
  items: Array<{
    id: string;
    nodeId: string;
    state: "new" | "revealed" | "answered" | "submitted";
    correct: boolean | null;
    note: string | null;
  }>;
}): Promise<ReviewAttemptOutput> {
  const session = await prisma.session.findUnique({
    where: { id: attempt.sessionId },
    include: {
      roadmap: { include: { nodes: { orderBy: { index: "asc" } } } },
    },
  });
  const meta = new Map(
    (session?.roadmap?.nodes ?? []).map((n) => [
      n.id,
      { id: n.id, index: n.index, title: n.title, memoryStrength: n.memoryStrength },
    ]),
  );
  const items: ReviewAttemptItem[] = attempt.items.map((it) => ({
    id: it.id,
    nodeId: it.nodeId,
    title: meta.get(it.nodeId)?.title,
    state: it.state,
    correct: it.correct,
    note: it.note,
  }));
  return {
    id: attempt.id,
    sessionId: attempt.sessionId,
    status: attempt.status,
    scopeNodeIds: attempt.scopeNodeIds,
    scopeNodes: attempt.scopeNodeIds
      .map((id) => meta.get(id))
      .filter((m): m is { id: string; index: number; title: string; memoryStrength: number } => !!m),
    answeredCount: attempt.answeredCount,
    correctCount: attempt.correctCount,
    startedAt: attempt.startedAt,
    completedAt: attempt.completedAt,
    summary: attempt.summary,
    items,
  };
}
