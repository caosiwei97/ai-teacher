import { z } from "zod";

// 面试模式 API schemas（spec §4，迭代 052）

export const InterviewDifficultySchema = z.enum(["easy", "medium", "hard"]);
export type InterviewDifficulty = z.infer<typeof InterviewDifficultySchema>;

export const InterviewStatusSchema = z.enum(["in_progress", "completed"]);
export type InterviewStatus = z.infer<typeof InterviewStatusSchema>;

export const QuestionLogEntrySchema = z.object({
  question: z.string(),
  answer: z.string(),
  score: z.number(),
  isCorrect: z.boolean(),
  difficulty: InterviewDifficultySchema,
  feedback: z.string(),
  nodeId: z.string().nullable().optional(),
  scopeNodeIds: z.array(z.string()).default([]),
  exploratory: z.boolean().default(false),
  rationale: z.string().optional(),
});
export type QuestionLogEntry = z.infer<typeof QuestionLogEntrySchema>;

// GET /interview/result 响应（评分卡/复盘）
export const InterviewResultOutputSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  status: InterviewStatusSchema,
  difficulty: InterviewDifficultySchema,
  streak: z.number(),
  totalScore: z.number(),
  questionLog: z.array(QuestionLogEntrySchema).nullable(),
  weakPoints: z.array(z.string()).nullable(),
  improvement: z.string().nullable(),
  // 主题课程化 Phase 1：attempt 生命周期字段（spec §7 Phase 1）
  startedAt: z.date(),
  endedAt: z.date().nullable(),
  scopeNodeIds: z.array(z.string()).default([]),
  createdAt: z.date(),
});
export type InterviewResultOutput = z.infer<typeof InterviewResultOutputSchema>;
