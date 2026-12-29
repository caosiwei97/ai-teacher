import { describe, it, expect } from "vitest";
import { buildInterviewSystemPrompt, type InterviewPromptContext } from "./interview";

const baseCtx: InterviewPromptContext = {
  topic: "React Hooks",
  difficulty: "medium",
  streak: 1,
  questionCount: 2,
  masteredNodes: ["useState", "useEffect"],
};

describe("buildInterviewSystemPrompt", () => {
  it("含面试官角色 + 核心 section", () => {
    const prompt = buildInterviewSystemPrompt(baseCtx);
    expect(prompt).toContain("# 角色");
    expect(prompt).toContain("面试官");
    expect(prompt).toContain("# 核心规则");
    expect(prompt).toContain("# 难度档位");
    expect(prompt).toContain("# 当前面试状态");
    expect(prompt).toContain("# 工具调用规则");
  });

  it("全程不讲解只追问（spec §4.3 关键区别）", () => {
    const prompt = buildInterviewSystemPrompt(baseCtx);
    expect(prompt).toContain("不讲解");
    expect(prompt).toContain("追问");
  });

  it("三档难度说明（初级/中级/高级）", () => {
    const prompt = buildInterviewSystemPrompt(baseCtx);
    expect(prompt).toContain("初级");
    expect(prompt).toContain("中级");
    expect(prompt).toContain("高级");
  });

  it("注入当前难度 + 已掌握知识点（范围）+ 题数", () => {
    const prompt = buildInterviewSystemPrompt(baseCtx);
    expect(prompt).toContain("medium");
    expect(prompt).toContain("useState");
    expect(prompt).toContain("useEffect");
    expect(prompt).toContain("2"); // questionCount 或 masteredNodes 数量
  });

  it("工具规则提及 scoreAnswer + finalizeInterview", () => {
    const prompt = buildInterviewSystemPrompt(baseCtx);
    expect(prompt).toContain("scoreAnswer");
    expect(prompt).toContain("finalizeInterview");
  });

  it("理财主题使用领域身份，不显示技术面试官", () => {
    const prompt = buildInterviewSystemPrompt({
      ...baseCtx,
      topic: "个人投资理财入门",
      masteredNodes: ["风险收益权衡"],
    });
    expect(prompt).toContain("理财教练");
    expect(prompt).toContain("投资顾问面试官");
    expect(prompt).not.toContain("技术面试官");
  });

  it("明确默认只考已掌握范围，探索题要标记 exploratory", () => {
    const prompt = buildInterviewSystemPrompt(baseCtx);
    expect(prompt).toContain("默认只考");
    expect(prompt).toContain("已掌握范围");
    expect(prompt).toContain("exploratory=true");
    expect(prompt).toContain("nodeId");
    expect(prompt).toContain("rationale");
  });

  it("P1-2/P1-3：prompt 含服务端硬约束（禁止 placeholder answer / 禁止复用 question / scope 服务端判定）", () => {
    const prompt = buildInterviewSystemPrompt(baseCtx);
    expect(prompt).toContain("服务端硬约束");
    expect(prompt).toContain("暂无回答");
    expect(prompt).toContain("不要复用上一题");
    expect(prompt).toContain("服务端据持久化面试范围判定");
  });
});
