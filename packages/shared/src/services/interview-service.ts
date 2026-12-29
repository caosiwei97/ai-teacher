// 面试模式数据服务（spec §4）：启动/评分/复盘/查询。
// 算法源用 interview-scoring 纯函数；本服务封装 prisma 读写。
// server（面试 API）与 worker（scoreAnswer/finalizeInterview tool）共用。

import { prisma } from "@ai-teacher/db";
import type { InterviewResult } from "@prisma/client";
import {
  adjustDifficulty,
  computeTotalScore,
  type Difficulty,
} from "./interview-scoring";

export interface QuestionLogEntry {
  question: string;
  answer: string;
  score: number;
  isCorrect: boolean;
  difficulty: Difficulty;
  feedback: string;
  nodeId?: string | null;
  scopeNodeIds?: string[];
  exploratory?: boolean;
  rationale?: string;
}

export interface ScoreAnswerInput {
  question: string;
  answer: string;
  score: number;
  isCorrect: boolean;
  difficulty: Difficulty;
  feedback: string;
  nodeId?: string | null;
  scopeNodeIds?: string[];
  exploratory?: boolean;
  rationale?: string;
}

/**
 * 候选人「待作答」占位符识别（spec 验收：禁止 placeholder 进入最终评分）。
 * 浏览器复验发现 LLM 偶发把未作答题记成「暂无回答（待作答）」并照单评分，导致合理答案被判 0 分。
 * 服务端命中此模式时用当前用户消息强制替代，不信任模型传入的占位 answer。
 */
const PLACEHOLDER_ANSWER_KEYWORDS = [
  "暂无回答",
  "待作答",
  "未作答",
  "无回答",
  "未答",
  "待回答",
];
function isPlaceholderAnswer(answer: string): boolean {
  const trimmed = answer.trim();
  if (trimmed === "") return true;
  // 命中任一占位关键词（不限首尾，兼容「暂无回答（待作答）」等组合写法）
  return PLACEHOLDER_ANSWER_KEYWORDS.some((kw) => trimmed.includes(kw));
}

export interface FinalizeInput {
  improvement: string;
  weakPoints: string[];
}

export interface ScoreAnswerResult {
  difficulty: Difficulty;
  streak: number;
  questionCount: number;
  exploratory: boolean;
}

export interface FinalizeResult {
  totalScore: number;
  weakPoints: string[];
  improvement: string;
  questionCount: number;
}

const clone = (v: unknown) => JSON.parse(JSON.stringify(v));

/** 面试范围 = 已掌握节点 id 快照（只认 status=mastered，避免历史高分但证据不足的节点混入） */
async function loadInterviewScope(sessionId: string): Promise<string[]> {
  const session = await prisma.session.findUnique({
    where: { id: sessionId },
    select: { roadmap: { include: { nodes: { orderBy: { index: "asc" } } } } },
  });
  return (session?.roadmap?.nodes ?? [])
    .filter((n) => n.status === "mastered")
    .map((n) => n.id);
}

const DELEGATE_ERROR_MSG =
  "面试服务未就绪（InterviewResult model 未生成），请运行 pnpm db:generate";

function completedResult(interview: InterviewResult): FinalizeResult {
  return {
    totalScore: interview.totalScore,
    weakPoints: (interview.weakPoints as string[] | null) ?? [],
    improvement: interview.improvement ?? "",
    questionCount:
      (interview.questionLog as QuestionLogEntry[] | null)?.length ?? 0,
  };
}

export const InterviewService = {
  /** 取/建 in_progress 面试记录（设定阶段，幂等）。chat-turn 每轮调用注入 prompt。
   *  主题课程化 Phase 1：创建时快照面试范围 scopeNodeIds（已掌握节点），演进而非新增平行表 */
  async startOrGet(
    sessionId: string,
    difficulty: Difficulty = "medium",
  ): Promise<InterviewResult> {
    if (!prisma.interviewResult) {
      throw new Error(DELEGATE_ERROR_MSG);
    }
    const existing = await prisma.interviewResult.findFirst({
      where: { sessionId, status: "in_progress" },
      orderBy: { createdAt: "desc" },
    });
    if (existing) return existing;
    const scopeNodeIds = await loadInterviewScope(sessionId);
    return prisma.interviewResult.create({
      data: {
        sessionId,
        status: "in_progress",
        difficulty,
        streak: 0,
        totalScore: 0,
        scopeNodeIds,
        startedAt: new Date(),
      },
    });
  },

  /**
   * 每题即时评分：append questionLog + adjustDifficulty 更新难度/streak（spec §4.1）。
   *
   * 主题课程化 Phase 1 修复（浏览器验收 P1）：服务端硬约束，不信任模型传入的关键字段：
   * 1. **scope 硬门控**：始终用持久化 `interview.scopeNodeIds` 判定越界；忽略 `input.scopeNodeIds`。
   *    `exploratory` 由服务端据 nodeId 是否在持久化 scope 内强制计算；外部传 true 可保守保留（探索题），
   *    外部传 false 不能覆盖服务端「越界」判定。
   * 2. **Q/A 配对防御**：`input.answer` 命中「暂无回答/待作答」占位符时，用当前用户消息替代，
   *    防止 placeholder 进入最终评分（浏览器复验：合理答案被判 0 分）。
   * 3. **question 去重**：`input.question` 与已存在 questionLog 重复时抛错，防止追问复用上一题 question。
   *
   * `currentUserContent` 由 chat-turn 注入（当前用户作答消息），用于 placeholder 替代。
   */
  async scoreAnswer(
    sessionId: string,
    input: ScoreAnswerInput,
    currentUserContent?: string,
  ): Promise<ScoreAnswerResult> {
    if (!prisma.interviewResult) {
      throw new Error(DELEGATE_ERROR_MSG);
    }
    const interview = await prisma.interviewResult.findFirst({
      where: { sessionId, status: "in_progress" },
      orderBy: { createdAt: "desc" },
    });
    if (!interview)
      throw new Error(`No in-progress interview for session ${sessionId}`);

    const log = (interview.questionLog as QuestionLogEntry[] | null) ?? [];
    const persistedScopeNodeIds = Array.isArray(interview.scopeNodeIds)
      ? interview.scopeNodeIds
      : [];

    // P1：question 去重——禁止复用已存在题目的 question 文本（追问题必须记录自己的文本）
    if (log.some((q) => q.question === input.question)) {
      throw new Error(
        `Interview question already exists (duplicate question text): "${input.question.slice(0, 40)}…" — 追问题必须使用新的 question 文本，不能复用上一题`,
      );
    }

    // P1：Q/A 配对防御——answer 命中 placeholder 时用当前用户消息强制替代
    const answerIsPlaceholder = isPlaceholderAnswer(input.answer);
    const effectiveAnswer =
      answerIsPlaceholder && currentUserContent && currentUserContent.trim()
        ? currentUserContent.trim()
        : input.answer;

    // P1：scope 硬门控——始终用持久化 scopeNodeIds 判定越界，忽略 input.scopeNodeIds
    const outOfScope = Boolean(
      input.nodeId && !persistedScopeNodeIds.includes(input.nodeId),
    );
    // 服务端判定 exploratory：越界必为探索题；input.exploratory=true 保守保留（标记探索题），
    // input.exploratory=false 不能把越界题拉回主评分
    const exploratory = outOfScope || input.exploratory === true;

    const entry: QuestionLogEntry = {
      ...input,
      answer: effectiveAnswer,
      scopeNodeIds: persistedScopeNodeIds,
      exploratory,
      rationale: input.rationale ?? input.feedback,
    };
    const newLog = [...log, entry];
    const { difficulty: newDifficulty, streak: newStreak } = exploratory
      ? {
          difficulty: interview.difficulty as Difficulty,
          streak: interview.streak,
        }
      : adjustDifficulty(
          interview.difficulty as Difficulty,
          interview.streak,
          input.isCorrect,
        );

    await prisma.interviewResult.update({
      where: { id: interview.id },
      data: {
        questionLog: clone(newLog),
        difficulty: newDifficulty,
        streak: newStreak,
      },
    });

    return {
      difficulty: newDifficulty,
      streak: newStreak,
      questionCount: newLog.length,
      exploratory,
    };
  },

  /** 复盘：computeTotalScore + 薄弱点 + 改进建议，置 completed（spec §4.1 复盘） */
  async finalize(
    sessionId: string,
    input: FinalizeInput,
    attemptId?: string,
  ): Promise<FinalizeResult> {
    if (!prisma.interviewResult) {
      throw new Error(DELEGATE_ERROR_MSG);
    }
    const interview = attemptId
      ? await prisma.interviewResult.findFirst({
          where: { id: attemptId, sessionId },
        })
      : await prisma.interviewResult.findFirst({
          where: { sessionId, status: "in_progress" },
          orderBy: { createdAt: "desc" },
        });
    if (interview?.status === "completed") return completedResult(interview);
    if (!interview)
      throw new Error(`No in-progress interview for session ${sessionId}`);

    const log = (interview.questionLog as QuestionLogEntry[] | null) ?? [];
    const scoredLog = log.filter((q) => !q.exploratory);
    const totalScore = computeTotalScore(scoredLog.map((q) => q.score));

    try {
      await prisma.interviewResult.update({
        where: { id: interview.id, status: "in_progress" },
        data: {
          totalScore,
          weakPoints: clone(input.weakPoints),
          improvement: input.improvement,
          status: "completed",
          endedAt: new Date(),
        },
      });
    } catch (error) {
      if (
        !(
          error &&
          typeof error === "object" &&
          "code" in error &&
          error.code === "P2025"
        )
      )
        throw error;
      const completed = await prisma.interviewResult.findFirst({
        where: { id: interview.id, sessionId, status: "completed" },
      });
      if (!completed) throw error;
      return completedResult(completed);
    }
    return {
      totalScore,
      weakPoints: input.weakPoints,
      improvement: input.improvement,
      questionCount: log.length,
    };
  },

  /** 查询最新面试结果（评分卡/复盘，③ UI 用） */
  async getResult(sessionId: string): Promise<InterviewResult | null> {
    if (!prisma.interviewResult) {
      console.error(DELEGATE_ERROR_MSG);
      return null;
    }
    const interview = await prisma.interviewResult.findFirst({
      where: { sessionId },
      orderBy: { createdAt: "desc" },
    });
    return interview ?? null;
  },
};
