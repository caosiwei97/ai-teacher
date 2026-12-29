import { describe, expect, it, vi } from "vitest";
import { advanceNodeTool } from "./advance-node";
import type { ToolExecutionContext } from "../types";

const mockUpdate = vi.fn();
const ctx: ToolExecutionContext = {
  sessionId: "s1",
  userId: "u1",
  provider: "mock",
  modelId: "deepseek-v4-flash",
  prisma: {
    node: { update: mockUpdate },
  },
};

describe("advanceNode tool", () => {
  it("已禁用：返回失败且不写数据库", async () => {
    const result = await advanceNodeTool.execute(
      { currentNodeId: "n1", nextNodeId: "n2", masteryScore: 95 },
      ctx,
    );

    expect(result).toMatchObject({
      success: false,
      currentNodeId: "n1",
      nextNodeId: "n2",
    });
    expect(String(result.error)).toContain("advanceNode is disabled");
    expect(mockUpdate).not.toHaveBeenCalled();
  });
});
