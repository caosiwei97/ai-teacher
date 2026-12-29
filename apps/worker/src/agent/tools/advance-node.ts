import type { ToolDefinition } from "../types";
import { z } from "zod";

export const advanceNodeTool: ToolDefinition = {
  name: "advanceNode",
  description: "已废弃：节点推进必须由 assessMastery 的证据矩阵统一处理",
  inputSchema: z.object({
    currentNodeId: z.string().describe("当前知识点 ID"),
    nextNodeId: z.string().describe("下一个知识点 ID"),
    masteryScore: z.number().describe("当前节点掌握度"),
  }),
  execute: async (params, _ctx) => {
    const p = params as {
      currentNodeId: string;
      nextNodeId: string;
      masteryScore: number;
    };

    return {
      success: false,
      ...p,
      error:
        "advanceNode is disabled. Use assessMastery with at least two evidenceTypes; it performs verified mastery and node activation.",
    };
  },
  promptSnippet: `**advanceNode 工具已废弃**：不要调用。节点推进只能由 assessMastery 在 evidenceTypes 至少两类且 score ≥ 80 后自动完成。`,
  promptGuidelines: [
    "不要调用 advanceNode",
    "需要推进时调用 assessMastery，并提供 evidenceTypes/evidenceCount/rationale",
  ],
};
