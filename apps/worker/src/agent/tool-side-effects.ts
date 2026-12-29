import { createSSEEvent, SSEEventType } from "@ai-teacher/shared";
export async function publishToolSideEffects(
  publisher: { publish: (channel: string, message: string) => Promise<number> },
  channel: string,
  toolEvent: { toolName: string; output: unknown },
) {
  const output = toolEvent.output as Record<string, unknown>;

  if (!output) return;
  if (toolEvent.toolName === "pushCode") {
    if (output.code) {
      await publisher.publish(
        channel,
        createSSEEvent(SSEEventType.CodePush, {
          data: {
            code: output.code,
            language: output.language,
            instruction: output.instruction,
          },
        }),
      );
    }
  } else if (toolEvent.toolName === "askQuestion") {
    if (output.questions && Array.isArray(output.questions)) {
      await publisher.publish(
        channel,
        createSSEEvent(SSEEventType.AskQuestion, {
          data: {
            questions: output.questions,
            question: output.question,
            nodeId: output.nodeId,
          },
        }),
      );
    }
  } else if (
    toolEvent.toolName === "assessMastery" ||
    toolEvent.toolName === "generateRoadmap"
  ) {
    if (output.roadmapUpdate) {
      await publisher.publish(
        channel,
        createSSEEvent(SSEEventType.RoadmapUpdated, {
          data: { nodes: (output.roadmapUpdate as { nodes: unknown[] }).nodes },
        }),
      );
    }
    if (output.sessionUpdate) {
      await publisher.publish(
        channel,
        createSSEEvent(SSEEventType.SessionUpdated, {
          data: output.sessionUpdate,
        }),
      );
    }
  }
}
