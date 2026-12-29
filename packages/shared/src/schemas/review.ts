import { z } from "zod";

// 复习模式 API schemas（spec §3，迭代 051）

// GET /review/due 返回的到期复习项
export const ReviewDueItemSchema = z.object({
  id: z.string(),
  index: z.number().int(),
  title: z.string(),
  description: z.string(),
  memoryStrength: z.number(),
  lastReviewedAt: z.date().nullable(),
  nextReviewAt: z.date().nullable(),
  reviewInterval: z.number().int(),
  isOverdue: z.boolean(),
});
export type ReviewDueItem = z.infer<typeof ReviewDueItemSchema>;

// POST /review/result 请求体
export const SubmitReviewResultInputSchema = z.object({
  nodeId: z.string().min(1),
  correct: z.boolean(),
});
export type SubmitReviewResultInput = z.infer<typeof SubmitReviewResultInputSchema>;

// POST /review/result 响应
export const ReviewResultOutputSchema = z.object({
  nodeId: z.string(),
  title: z.string(),
  memoryStrength: z.number(),
  lastReviewedAt: z.date(),
  nextReviewAt: z.date(),
  reviewInterval: z.number().int(),
  trend: z.enum(["强化", "维持", "衰退"]),
});
export type ReviewResultOutput = z.infer<typeof ReviewResultOutputSchema>;

// GET /review/summary 薄弱点项
export const ReviewWeakNodeSchema = z.object({
  id: z.string(),
  title: z.string(),
  memoryStrength: z.number(),
  reviewInterval: z.number().int(),
  lastReviewedAt: z.date().nullable(),
});
export type ReviewWeakNode = z.infer<typeof ReviewWeakNodeSchema>;

export const ReviewSummarySchema = z.object({
  totalMastered: z.number().int(),
  weakNodes: z.array(ReviewWeakNodeSchema),
});
export type ReviewSummary = z.infer<typeof ReviewSummarySchema>;

// ─── 主题课程化 Phase 1：复习 attempt 生命周期（spec §7 Phase 1 / §3.3） ───

// 复习 attempt 状态：in_progress / completed / abandoned
export const ReviewAttemptStatusSchema = z.enum([
  "in_progress",
  "completed",
  "abandoned",
]);
export type ReviewAttemptStatus = z.infer<typeof ReviewAttemptStatusSchema>;

// 复习卡片状态机：new → revealed → answered → submitted
export const ReviewItemStateSchema = z.enum([
  "new",
  "revealed",
  "answered",
  "submitted",
]);
export type ReviewItemState = z.infer<typeof ReviewItemStateSchema>;

// 单张复习卡片在本轮 attempt 中的稳定状态
export const ReviewAttemptItemSchema = z.object({
  id: z.string(),
  nodeId: z.string(),
  title: z.string().optional(),
  state: ReviewItemStateSchema,
  correct: z.boolean().nullable(),
  note: z.string().nullable(),
});
export type ReviewAttemptItem = z.infer<typeof ReviewAttemptItemSchema>;

// 复习 attempt（GET /attempt/current、POST /start 响应）
export const ReviewAttemptOutputSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  status: ReviewAttemptStatusSchema,
  scopeNodeIds: z.array(z.string()),
  scopeNodes: z
    .array(
      z.object({
        id: z.string(),
        index: z.number().int(),
        title: z.string(),
        memoryStrength: z.number(),
      }),
    )
    .default([]),
  answeredCount: z.number().int(),
  correctCount: z.number().int(),
  startedAt: z.date(),
  completedAt: z.date().nullable(),
  summary: z.string().nullable(),
  items: z.array(ReviewAttemptItemSchema).default([]),
});
export type ReviewAttemptOutput = z.infer<typeof ReviewAttemptOutputSchema>;

// POST /answer 请求体：记录一张卡的作答（抽认卡自评 / 回忆测验考官判定共用）
export const RecordReviewAnswerInputSchema = z.object({
  nodeId: z.string().min(1),
  correct: z.boolean(),
  note: z.string().optional(),
});
export type RecordReviewAnswerInput = z.infer<
  typeof RecordReviewAnswerInputSchema
>;

// POST /item/reveal 请求体：翻面时把当前卡片持久化为 revealed
export const RevealReviewItemInputSchema = z.object({
  nodeId: z.string().min(1),
});
export type RevealReviewItemInput = z.infer<
  typeof RevealReviewItemInputSchema
>;

// POST /item/answered 请求体：自评点击后、提交记忆强度前写 answered 中间态
export const MarkReviewItemAnsweredInputSchema = z.object({
  nodeId: z.string().min(1),
  correct: z.boolean(),
  note: z.string().optional(),
});
export type MarkReviewItemAnsweredInput = z.infer<
  typeof MarkReviewItemAnsweredInputSchema
>;
