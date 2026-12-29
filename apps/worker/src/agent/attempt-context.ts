// 主题课程化 Phase 1：attempt-scoped 请求上下文构造（spec §7 Phase 1 / §3 P0）。
//
// 复习 / 面试必须是独立 attempt：发给 LLM 的 requestMessages 只能包含本轮 attempt 的
// 作答记录 + 当前用户消息，**禁止**默认携带学习聊天的全量历史（那是学习模式的事）。
//
// 这两个纯函数的入参只有 attempt 数据 + 当前消息——结构上无法泄漏学习聊天历史。
// chat-turn 在 review/interview 分支用它们替换 prepareForStream 的入参。

import type { QuestionLogEntry } from "@ai-teacher/shared/services/interview-service";

export type AttemptMessage = { role: "user" | "assistant"; content: string };

/**
 * 面试 attempt transcript：从持久化 questionLog 重建「面试官提问 ↔ 候选人作答」对话，
 * 再追加当前用户消息。不含任何学习聊天内容。
 */
export function buildInterviewAttemptMessages(
  questionLog: QuestionLogEntry[],
  currentUserContent: string,
): AttemptMessage[] {
  const transcript: AttemptMessage[] = [];
  for (const entry of questionLog) {
    transcript.push({ role: "assistant", content: entry.question });
    transcript.push({
      role: "user",
      content: `（候选人作答）${entry.answer}`,
    });
  }
  transcript.push({ role: "user", content: currentUserContent });
  return transcript;
}

export interface ReviewAttemptTranscriptItem {
  nodeId: string;
  title?: string;
  state: "new" | "revealed" | "answered" | "submitted";
  correct: boolean | null;
}

/**
 * 复习 attempt transcript：从本轮已提交的卡片记录重建「考官出卡 ↔ 学习者作答」对话，
 * 再追加当前用户消息。未提交（new/revealed/answered）的卡片不计入，不含学习聊天内容。
 */
export function buildReviewAttemptMessages(
  items: ReviewAttemptTranscriptItem[],
  currentUserContent: string,
): AttemptMessage[] {
  const transcript: AttemptMessage[] = [];
  for (const item of items.filter((i) => i.state === "submitted")) {
    transcript.push({
      role: "assistant",
      content: `复习卡（${item.title ?? item.nodeId}）`,
    });
    transcript.push({
      role: "user",
      content: `（学习者作答）${item.correct ? "答对" : "答错"}`,
    });
  }
  transcript.push({ role: "user", content: currentUserContent });
  return transcript;
}
