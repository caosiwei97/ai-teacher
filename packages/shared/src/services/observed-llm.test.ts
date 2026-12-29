import { it, expect, vi } from "vitest";
import { noopTurnTrace } from "./observability";
import { generateDiagnosticQuestions } from "./diagnostic";
const generateObject = vi.hoisted(() => vi.fn());
vi.mock("ai", () => ({ generateObject }));
vi.mock("./provider-registry", () => ({
  getFallbackModelIdentity: () => ({
    provider: "mock",
    model: "m",
    modelId: "m",
  }),
}));
it("诊断重试逐次记录错误和成功", async () => {
  vi.useFakeTimers();
  try {
    const trace = noopTurnTrace();
    const start = vi.spyOn(trace, "startGeneration");
    const finish = vi.spyOn(trace, "finishGeneration");
    generateObject
      .mockRejectedValueOnce(Error("503"))
      .mockResolvedValueOnce({
        object: { questions: [] },
        usage: { inputTokens: 2 },
      });
    const pending = generateDiagnosticQuestions("主题", [], trace);
    await vi.runAllTimersAsync();
    expect(await pending).toEqual({ questions: [] });
    expect(start).toHaveBeenCalledTimes(2);
    expect(finish.mock.calls.map(([, p]) => p.status)).toEqual([
      "error",
      "success",
    ]);
    expect(generateObject.mock.calls[0][0].model).toBe("m");
  } finally {
    vi.useRealTimers();
  }
});
