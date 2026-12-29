import type { ToolDefinition } from "../types";
import { z } from 'zod';

const MasteryEvidenceTypeSchema = z.enum([
  "choice",
  "open_explanation",
  "transfer",
  "practice",
  "active_recall",
  "self_assessment_calibration",
]);

export const assessMasteryTool: ToolDefinition = {
  name: "assessMastery",
  description: "评估学习者对当前知识点的掌握程度",
  inputSchema: z.object({
    conceptId: z.string().describe("知识点 ID"),
    score: z.number().min(0).max(100).describe("掌握度分数"),
    evidenceTypes: z
      .array(MasteryEvidenceTypeSchema)
      .min(1)
      .describe("本次掌握判断依据的证据类型，至少包含实际观察到的一类"),
    rationale: z.string().min(1).describe("为什么给出该分数与掌握判断，需引用用户表现"),
    strengths: z.array(z.string()).describe("展示的理解亮点"),
    gaps: z.array(z.string()).describe("盲区"),
    misconceptions: z
      .array(
        z.object({
          belief: z.string().describe("错误认知"),
          rootCause: z.string().describe("根因"),
          resolved: z.boolean().describe("是否已纠正"),
        }),
      )
      .describe("误解列表"),
  }),
  execute: async (params, ctx) => {
    const prisma = ctx.prisma as import("@prisma/client").PrismaClient;
    const p = params as {
      conceptId: string;
      score: number;
      evidenceTypes: Array<z.infer<typeof MasteryEvidenceTypeSchema>>;
      rationale: string;
      strengths: string[];
      gaps: string[];
      misconceptions: Array<{
        belief: string;
        rootCause: string;
        resolved: boolean;
      }>;
    };

    const targetNode = await prisma.node.findUnique({
      where: { id: p.conceptId },
      include: {
        roadmap: {
          include: {
            session: true,
            nodes: { orderBy: { index: "asc" } },
          },
        },
      },
    });

    if (!targetNode || targetNode.roadmap.sessionId !== ctx.sessionId) {
      return {
        success: false,
        error: "Knowledge node not found for current session",
      };
    }

    if (targetNode.status === "mastered") {
      const refreshedNodes = await prisma.node.findMany({
        where: { roadmapId: targetNode.roadmapId },
        orderBy: { index: "asc" },
      });
      const plainNodes = JSON.parse(JSON.stringify(refreshedNodes));
      const masteredCount = refreshedNodes.filter((n) => n.status === "mastered").length;
      return {
        success: true,
        skipped: true,
        reason: "already_mastered",
        conceptId: p.conceptId,
        score: targetNode.masteryScore,
        roadmapUpdate: { nodes: plainNodes },
        sessionUpdate: {
          masteredNodes: masteredCount,
          totalNodes: refreshedNodes.length,
        },
        instruction: `节点「${targetNode.title}」已经掌握，不要重复评估或推进。请继续当前未完成知识点。`,
      };
    }

    const currentNode = targetNode.roadmap.nodes.find(
      (node) => node.status === "in_progress",
    );
    if (currentNode && currentNode.id !== targetNode.id) {
      return {
        success: false,
        error: `Cannot assess non-current node. Current node is "${currentNode.title}".`,
        currentNode: { id: currentNode.id, title: currentNode.title },
      };
    }

    const uniqueEvidenceTypes = ctx.currentUserContent?.startsWith("[Interactive Response]")
      ? ["choice"]
      : [...new Set(p.evidenceTypes)];
    const hasSufficientMasteryEvidence = uniqueEvidenceTypes.length >= 2;
    const shouldMaster = p.score >= 80 && hasSufficientMasteryEvidence;
    const storedScore = p.score >= 80 && !hasSufficientMasteryEvidence ? 79 : p.score;
    const masteryEvidence = {
      evidenceTypes: uniqueEvidenceTypes,
      evidenceCount: uniqueEvidenceTypes.length,
      rationale: p.rationale,
      sufficientForMastery: hasSufficientMasteryEvidence,
      assessedAt: new Date().toISOString(),
    };

    await prisma.node.update({
      where: { id: p.conceptId },
      data: {
        masteryScore: storedScore,
        masteryEvidence: JSON.parse(JSON.stringify(masteryEvidence)),
        reviewLog: JSON.parse(JSON.stringify({ ...p, evidenceTypes: uniqueEvidenceTypes, masteryEvidence })),
        status: shouldMaster ? "mastered" : "in_progress",
        masteredAt: shouldMaster ? new Date() : null,
      },
    });

    if (p.score >= 80 && !hasSufficientMasteryEvidence) {
      return {
        success: true,
        ...p,
        score: storedScore,
        masteryDecision: "insufficient_evidence",
        evidenceTypes: uniqueEvidenceTypes,
        evidenceCount: uniqueEvidenceTypes.length,
        rationale: p.rationale,
        instruction:
          "掌握证据不足：不能只凭单一选择题或单类证据判定掌握。请继续追问开放解释、迁移题、实践或主动回忆中的至少一类，再重新评估。",
      };
    }

    if (shouldMaster) {
      const node = targetNode;
        const nextNode = node.roadmap.nodes
          .filter((n) => n.index > node.index)
          .find((n) => n.status === "not_started");
        if (nextNode) {
          await prisma.node.update({
            where: { id: nextNode.id },
            data: { status: "in_progress" },
          });
        }

        const refreshedNodes = await prisma.node.findMany({
          where: { roadmapId: node.roadmapId },
          orderBy: { index: "asc" },
        });
        // Strip Prisma objects to plain JSON (Date → ISO string) to avoid
        // AI SDK ModelMessage[] schema validation errors on subsequent steps.
        const plainNodes = JSON.parse(JSON.stringify(refreshedNodes));
        const masteredCount = refreshedNodes.filter((n) => n.status === "mastered").length;
        if (nextNode) {
          return {
            success: true,
            ...p,
            masteryEvidence,
            roadmapUpdate: { nodes: plainNodes },
            sessionUpdate: {
              masteredNodes: masteredCount,
              totalNodes: refreshedNodes.length,
            },
            instruction: `节点「${node.title}」已掌握。用一句话确认并预告下一节「${nextNode.title}」（例如"✓ 掌握，下一节我们来学 ${nextNode.title}"），然后停止本轮。不要生成掌握总结报告，不要庆祝长文，不要复述已学概念。系统会自动开始下一节教学。`,
            activatedNextNode: { id: nextNode.id, title: nextNode.title },
          };
        }
        if (masteredCount === refreshedNodes.length) {
          await prisma.session.update({
            where: { id: ctx.sessionId },
            data: { status: "completed" },
          });
        }
        return {
          success: true,
          ...p,
          masteryEvidence,
          roadmapUpdate: { nodes: plainNodes },
          sessionUpdate: {
            masteredNodes: masteredCount,
            totalNodes: refreshedNodes.length,
            learningStatus:
              masteredCount === refreshedNodes.length ? "completed" : "active",
          },
          instruction: `全部知识点已掌握！用一句话简短祝贺学习成果，然后结束本轮。不要生成长篇总结报告。`,
        };
    }

    return { success: true, ...p, evidenceTypes: uniqueEvidenceTypes, masteryEvidence };
  },
  promptSnippet: `**assessMastery 工具**：自测后立即调用，评估学习者对当前知识点的掌握程度。传入 conceptId、score(0-100)、evidenceTypes、rationale、strengths/gaps/misconceptions。掌握至少需要两类证据（choice/open_explanation/transfer/practice/active_recall/self_assessment_calibration），单个选择题不能直接 mastered。当分数 ≥ 80 且证据充分时系统会自动推进到下一个知识点并返回 instruction 字段，你需要按 instruction 执行自动过渡。`,
  promptGuidelines: [
    "自测只算 choice，前端未上传 explore 操作。继续追问解释或迁移问题，收到第二类真实证据后再评估",
    "分数要基于学生实际回答质量，不要给虚高分数",
    "不要只凭单选题或单类证据给 mastered；至少需要两类可追溯证据",
    "misconceptions 中的 resolved 字段标记该误解是否已在本轮对话中纠正",
  ],
};
