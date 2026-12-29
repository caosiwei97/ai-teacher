import { prisma } from "@ai-teacher/db";

export const NodeService = {
  async updateMastery(nodeId: string, score: number, reviewLog: unknown) {
    // Phase 3: mastery promotion must go through assessMastery evidence matrix.
    await prisma.node.update({
      where: { id: nodeId },
      data: {
        masteryScore: score,
        reviewLog: JSON.parse(JSON.stringify(reviewLog)),
        status: "in_progress",
        masteredAt: null,
      },
    });
  },

  async autoAdvance(currentNodeId: string) {
    const node = await prisma.node.findUnique({
      where: { id: currentNodeId },
      include: {
        roadmap: { include: { nodes: { orderBy: { index: "asc" } } } },
      },
    });
    if (!node) return;
    const nextNode = node.roadmap.nodes
      .filter((n) => n.index > node.index)
      .find((n) => n.status === "not_started");
    if (nextNode) {
      await prisma.node.update({
        where: { id: nextNode.id },
        data: { status: "in_progress" },
      });
    }
  },

  async advanceNode(
    currentNodeId: string,
    nextNodeId: string,
    masteryScore: number,
  ) {
    throw new Error(
      `NodeService.advanceNode is disabled for ${currentNodeId}->${nextNodeId} (${masteryScore}). Use assessMastery evidence matrix instead.`,
    );
  },
};
