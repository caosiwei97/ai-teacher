import { z } from "zod";

const calibrationSchema = z.object({
  audience: z.enum(["frontend", "tech", "non-tech", "unknown"]),
  lang: z.string().max(50).optional(),
});
export type Calibration = z.infer<typeof calibrationSchema>;
export function readCalibration(metadata: unknown): Calibration {
  const parsed = z
    .object({ diagnosticCalibration: calibrationSchema })
    .safeParse(metadata);
  return parsed.success
    ? parsed.data.diagnosticCalibration
    : { audience: "unknown" };
}

export function parseDiagnosticHiddenContent(content: string) {
  if (!content.startsWith("[Quiz Response]")) return null;
  const answers = new Map<string, { option: string; label: string }>();
  for (const part of content.slice("[Quiz Response]".length).split("|")) {
    const match = part
      .trim()
      .match(/^([\w-]+)\s*[:：]\s*([^\s(（]+)\s*(?:[(（](.*)[)）])?$/);
    if (match)
      answers.set(match[1].toLowerCase(), {
        option: match[2].toLowerCase(),
        label: match[3]?.trim() ?? "",
      });
  }
  const audience = answers.get("audience");
  const lang = answers.get("lang");
  const background = audience?.label || audience?.option || "";
  const diagnosticCalibration: Calibration = {
    audience: /前端|frontend/i.test(background)
      ? "frontend"
      : /非技术|无编程|non-tech/i.test(background)
        ? "non-tech"
        : /开发|技术|编程|tech/i.test(background)
          ? "tech"
          : (({ a: "frontend", b: "tech", c: "non-tech" } as const)[
              audience?.option as "a" | "b" | "c"
            ] ?? "unknown"),
    ...(lang ? { lang: (lang.label || lang.option).slice(0, 50) } : {}),
  };
  answers.delete("audience");
  answers.delete("lang");
  const levels = [...answers.values()].map((a) => a.option);
  const advanced = levels.filter(
    (id) => id === "d" || id === "advanced",
  ).length;
  const middle = levels.filter(
    (id) => id === "c" || id === "intermediate",
  ).length;
  const basic = levels.length - advanced - middle;
  const learnerLevel =
    basic >= Math.max(advanced, middle)
      ? "beginner"
      : advanced >= 2 && advanced >= middle
        ? "advanced"
        : "intermediate";
  return {
    learnerLevel,
    diagnosticCalibration,
    diagnosticSummary: `定级题选项：${levels.join("、")}。受众与语言偏好仅用于选择示例：${JSON.stringify(diagnosticCalibration)}`,
    startHint: {
      beginner: "从主题背景和基础概念开始",
      intermediate: "从核心机制和应用条件开始",
      advanced: "从机制边界与综合实践开始",
    }[learnerLevel],
  };
}
