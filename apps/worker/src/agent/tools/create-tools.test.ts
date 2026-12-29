import { describe, expect, it } from "vitest";
import { tutorToolDefinitions } from "./create-tools";

describe("tool definitions", () => {
  it("学习模式不暴露已废弃的 advanceNode", () => {
    expect(tutorToolDefinitions.map((tool) => tool.name)).not.toContain(
      "advanceNode",
    );
  });
});
