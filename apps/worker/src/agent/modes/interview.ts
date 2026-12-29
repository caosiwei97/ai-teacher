import { prisma } from "@ai-teacher/db";
import { SSEEventType, type UIBlock } from "@ai-teacher/shared";
import type { InterviewResult } from "@prisma/client";
import {
  InterviewService,
  type QuestionLogEntry,
} from "@ai-teacher/shared/services/interview-service";
import { buildInterviewAttemptMessages } from "../attempt-context";
import { mapInterviewScopeNodeTitles } from "../attempt-scope";
import { buildInterviewSystemPrompt } from "../prompts/interview";
import { interviewToolDefinitions } from "../tools/create-tools";
import { attemptContext, type ModePolicy, type TurnInput } from "./policy";

export function interview({
  job,
  sessionId,
  topic,
  roadmapNodes,
  send,
  toolCtx,
}: TurnInput): ModePolicy {
  const ending =
    /\[finalize-interview\]|结束(?:本次)?面试|结束并复盘|给我复盘/.test(
      job.userContent,
    );
  let attempt: InterviewResult;
  const history = () =>
    (attempt.questionLog as QuestionLogEntry[] | null) ?? [];
  return {
    async loadState() {
      if (ending) {
        const find = (status: "in_progress" | "completed") =>
          prisma.interviewResult.findFirst({
            where: { sessionId, status },
            orderBy: { createdAt: "desc" },
          });
        const existing =
          (await find("in_progress")) ?? (await find("completed"));
        if (!existing) throw new Error("没有可复盘的面试记录");
        attempt = existing;
      } else attempt = await InterviewService.startOrGet(sessionId);
      toolCtx.interviewId = attempt.id;
    },
    tryShortCircuit: async () => undefined,
    buildPrompt: () =>
      buildInterviewSystemPrompt({
        topic,
        difficulty: attempt.difficulty,
        streak: attempt.streak,
        questionCount: history().length,
        masteredNodes: mapInterviewScopeNodeTitles(
          attempt.scopeNodeIds,
          roadmapNodes,
        ),
      }) +
      (ending
        ? "\n立即结束面试，调用 finalizeInterview 并用 renderUI 展示 interviewScore，不再出题或追问。"
        : ""),
    selectTools: () =>
      interviewToolDefinitions.filter(
        (t) => !ending || t.name !== "scoreAnswer",
      ),
    buildContextMessages: async () =>
      attemptContext(buildInterviewAttemptMessages(history(), job.userContent)),
    async postProcessTurn(turn) {
      if (
        !ending &&
        !turn.toolResults.some((t) => t.toolName === "finalizeInterview")
      )
        return;
      const read = () =>
        prisma.interviewResult.findUniqueOrThrow({ where: { id: attempt.id } });
      attempt = await read();
      if (attempt.status === "in_progress") {
        const weakPoints = history()
          .filter((q) => !q.isCorrect || q.score < 60)
          .map((q) => q.feedback)
          .filter(Boolean);
        await InterviewService.finalize(
          sessionId,
          {
            improvement: "针对薄弱点回顾核心概念，再用新问题检验理解。",
            weakPoints,
          },
          attempt.id,
        );
        attempt = await read();
      }
      const card = {
        type: "interviewScore" as const,
        totalScore: attempt.totalScore,
        difficulty: attempt.difficulty,
        weakPoints: (attempt.weakPoints as string[] | null) ?? [],
        improvement: attempt.improvement ?? "",
        questionCount: history().length,
      };
      let found = false;
      for (const entry of turn.toolResults) {
        if (entry.toolName !== "renderUI") continue;
        const result = entry.result as { uiBlocks?: UIBlock[] };
        if (!result?.uiBlocks) continue;
        result.uiBlocks = result.uiBlocks.flatMap((block): UIBlock[] => {
          if (block.type !== "interviewScore") return [block];
          if (found) return [];
          found = true;
          return [process.env.MOCK_LLM === "true" ? block : card];
        });
      }
      if (!found) {
        const entry = {
          toolName: "renderUI",
          result: { success: true, uiBlocks: [card] },
        };
        turn.toolResults.push(entry);
        await send(SSEEventType.ToolResult, entry);
      }
    },
  };
}
