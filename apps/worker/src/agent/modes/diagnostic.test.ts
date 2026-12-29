import { it, expect } from "vitest";
import { parseDiagnosticHiddenContent, readCalibration } from "./diagnostic";
import { buildTutorSystemPrompt } from "../prompts/tutor";
it("背景和语言的选项与说明不影响定级", () => {
  const raw =
    "[Quiz Response] audience: c (非技术) | lang: d (JavaScript) | d1: a (高级) | d2: a (深入)";
  const parsed = parseDiagnosticHiddenContent(raw);
  expect(parsed?.learnerLevel).toBe("beginner");
  expect(parsed?.startHint).not.toContain("收益");
  expect(
    parseDiagnosticHiddenContent(
      "[Quiz Response] audience: a | lang: a | d1: d | d2: d",
    )?.learnerLevel,
  ).toBe("advanced");
  const calibration = readCalibration(parsed);
  expect(calibration).toEqual({ audience: "non-tech", lang: "JavaScript" });
  const prompt = buildTutorSystemPrompt({
    topic: "生态",
    allNodes: [],
    currentNode: { id: "n", title: "种群", description: "" },
    learnerProfile: "",
    masteredNodes: "",
    calibration,
  });
  expect(prompt).toContain("非技术受众免代码");
  expect(prompt).not.toContain("同构代码");
});
