import type { ToolDefinition } from "../types";
import { z } from 'zod';

const MisconceptionStatusSchema = z.enum(["hypothesis", "confirmed", "resolved"]);

export const recordMisconceptionTool: ToolDefinition = {
  name: "recordMisconception",
  description: "记录学习者的误解与根因，持久化到学习者画像",
  inputSchema: z.object({
    area: z.string().describe("误解领域"),
    misconception: z.string().describe("错误认知"),
    rootCause: z.string().describe("误解根因"),
    source: z
      .enum([
        "choice_answer",
        "open_answer",
        "review_answer",
        "interview_answer",
        "model_inference",
      ])
      .default("model_inference")
      .describe("误解来源。只有用户显式答题/回答证据才能 confirmed"),
    evidence: z.string().default("").describe("可追溯用户原话、错误答案或选择依据"),
    status: MisconceptionStatusSchema.default("hypothesis").describe("误解状态"),
  }),
  execute: async (params, ctx) => {
    const prisma = ctx.prisma as import("@prisma/client").PrismaClient;
    const p = params as {
      area: string;
      misconception: string;
      rootCause: string;
      source?: string;
      evidence?: string;
      status?: z.infer<typeof MisconceptionStatusSchema>;
    };
    const userId = ctx.userId as string;
    const source = p.source ?? "model_inference";
    const evidence = p.evidence ?? "";
    const hasUserEvidence =
      source !== "model_inference" && evidence.trim().length > 0;
    const status =
      p.status === "confirmed" && !hasUserEvidence
        ? "hypothesis"
        : (p.status ?? "hypothesis");

    try {
      const existing = await prisma.learnerProfile.findUnique({ where: { userId } });
      const existingWeaknesses: string[] = Array.isArray(existing?.weaknesses)
        ? (existing.weaknesses as unknown as string[])
        : [];
      const existingPatterns: Array<{
        area: string;
        misconception: string;
        rootCause?: string;
        source?: string;
        evidence?: string;
        status?: z.infer<typeof MisconceptionStatusSchema>;
      }> =
        Array.isArray(existing?.misconceptionPatterns)
          ? (existing.misconceptionPatterns as unknown as Array<{
              area: string;
              misconception: string;
              rootCause?: string;
              source?: string;
              evidence?: string;
              status?: z.infer<typeof MisconceptionStatusSchema>;
            }>)
          : [];

      const newWeaknesses = [...new Set([...existingWeaknesses, p.area])];
      const newPatterns = [
        ...existingPatterns,
        {
          area: p.area,
          misconception: p.misconception,
          rootCause: p.rootCause,
          source,
          evidence,
          status,
          recordedAt: new Date().toISOString(),
        },
      ];

      await prisma.learnerProfile.upsert({
        where: { userId },
        create: {
          userId,
          weaknesses: JSON.parse(JSON.stringify(newWeaknesses)),
          misconceptionPatterns: JSON.parse(JSON.stringify(newPatterns)),
        },
        update: {
          weaknesses: JSON.parse(JSON.stringify(newWeaknesses)),
          misconceptionPatterns: JSON.parse(JSON.stringify(newPatterns)),
        },
      });
    } catch (e) {
      console.error("[recordMisconception] DB error:", e);
    }

    return { success: true, ...p, source, evidence, status };
  },
  promptSnippet: `**recordMisconception 工具**：发现学习者存在误解时调用，记录错误认知、根因、source、evidence、status。只有来自用户显式错误选择、开放回答、复习回答或面试回答且带 evidence 的误解才能标记 confirmed；模型推断或证据不足必须标记 hypothesis。数据会持久化到学习者画像，帮助后续避开同类误区。`,
};
