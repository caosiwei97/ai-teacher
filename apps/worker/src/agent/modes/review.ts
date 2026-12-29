import type { ReviewAttemptOutput } from "@ai-teacher/shared";
import { ReviewService } from "@ai-teacher/shared/services/review-service";
import { buildReviewAttemptMessages } from "../attempt-context";
import { mapReviewAttemptScopeNodes } from "../attempt-scope";
import { buildReviewSystemPrompt } from "../prompts/review";
import { reviewToolDefinitions } from "../tools/create-tools";
import { attemptContext, type ModePolicy, type TurnInput } from "./policy";

export function review(input: TurnInput): ModePolicy {
  let attempt: ReviewAttemptOutput | null;
  return {
    async loadState() {
      attempt = await ReviewService.getCurrentAttempt(input.sessionId);
    },
    tryShortCircuit: async () => undefined,
    buildPrompt: () =>
      buildReviewSystemPrompt({
        topic: input.topic,
        learnerProfile: input.learnerProfile,
        dueNodes: mapReviewAttemptScopeNodes(attempt, input.roadmapNodes),
      }),
    selectTools: () => [...reviewToolDefinitions],
    buildContextMessages: async () =>
      attemptContext(
        buildReviewAttemptMessages(attempt?.items ?? [], input.job.userContent),
      ),
    async postProcessTurn() {},
  };
}
