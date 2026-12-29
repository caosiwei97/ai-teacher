import { describe, it, expect } from "vitest";
import {
  buildInterviewAttemptMessages,
  buildReviewAttemptMessages,
} from "./attempt-context";
import type { QuestionLogEntry } from "@ai-teacher/shared/services/interview-service";

// 主题课程化 Phase 1 硬门禁：attempt-scoped 上下文构造器结构上无法泄漏学习聊天历史。

describe("buildInterviewAttemptMessages", () => {
  it("从 questionLog 重建 attempt 对话 + 追加当前消息，长度 = 2*log + 1", () => {
    const log: QuestionLogEntry[] = [
      { question: "闭包中变量是引用还是拷贝？", answer: "引用", score: 90, isCorrect: true, difficulty: "medium", feedback: "答对核心" },
      { question: "循环里的闭包陷阱是什么？", answer: "共享变量", score: 60, isCorrect: false, difficulty: "medium", feedback: "需补强" },
    ];

    const msgs = buildInterviewAttemptMessages(log, "结束面试，给我复盘");

    expect(msgs).toHaveLength(5); // 2 题 × 2 + 当前消息
    expect(msgs[0]).toEqual({ role: "assistant", content: "闭包中变量是引用还是拷贝？" });
    expect(msgs[1]).toEqual({ role: "user", content: "（候选人作答）引用" });
    expect(msgs[2]).toEqual({ role: "assistant", content: "循环里的闭包陷阱是什么？" });
    expect(msgs[3]).toEqual({ role: "user", content: "（候选人作答）共享变量" });
    expect(msgs[4]).toEqual({ role: "user", content: "结束面试，给我复盘" });
  });

  it("空 questionLog（首轮）→ 仅当前用户消息", () => {
    const msgs = buildInterviewAttemptMessages([], "开始面试吧");
    expect(msgs).toEqual([{ role: "user", content: "开始面试吧" }]);
  });

  it("输出不含学习聊天历史（入参无学习历史，结构上不可能泄漏）", () => {
    const msgs = buildInterviewAttemptMessages(
      [{ question: "q1", answer: "a1", score: 80, isCorrect: true, difficulty: "easy", feedback: "" }],
      "下一题",
    );
    // 断言每条消息都来自 attempt transcript 或当前消息——没有任何学习教学对话
    for (const m of msgs) {
      expect(m.content).not.toContain("苏格拉底");
      expect(m.content).not.toContain("让我们学习");
    }
  });
});

describe("buildReviewAttemptMessages", () => {
  it("只重建已 submitted 卡片的对话，未提交卡片不计入", () => {
    const items = [
      { nodeId: "n1", title: "useState", state: "submitted" as const, correct: true },
      { nodeId: "n2", title: "useEffect", state: "new" as const, correct: null },
      { nodeId: "n3", title: "闭包", state: "submitted" as const, correct: false },
    ];

    const msgs = buildReviewAttemptMessages(items, "答错");

    // 2 张 submitted × 2 + 当前消息
    expect(msgs).toHaveLength(5);
    expect(msgs[0]).toEqual({ role: "assistant", content: "复习卡（useState）" });
    expect(msgs[1]).toEqual({ role: "user", content: "（学习者作答）答对" });
    expect(msgs[2]).toEqual({ role: "assistant", content: "复习卡（闭包）" });
    expect(msgs[3]).toEqual({ role: "user", content: "（学习者作答）答错" });
    expect(msgs[4]).toEqual({ role: "user", content: "答错" });
  });

  it("无已提交卡片（首轮）→ 仅当前用户消息", () => {
    const items = [
      { nodeId: "n1", title: "useState", state: "new" as const, correct: null },
    ];
    const msgs = buildReviewAttemptMessages(items, "开始复习吧");
    expect(msgs).toEqual([{ role: "user", content: "开始复习吧" }]);
  });

  it("缺失 title 时回退用 nodeId", () => {
    const msgs = buildReviewAttemptMessages(
      [{ nodeId: "n9", state: "submitted" as const, correct: true }],
      "答对",
    );
    expect(msgs[0]).toEqual({ role: "assistant", content: "复习卡（n9）" });
  });
});
