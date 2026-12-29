import type { ReviewAttemptOutput } from "@ai-teacher/shared";

export interface AttemptScopeRoadmapNode {
  id: string;
  index: number;
  title: string;
  description: string;
  memoryStrength: number;
}

export function mapReviewAttemptScopeNodes(
  attempt: ReviewAttemptOutput | null,
  roadmapNodes: AttemptScopeRoadmapNode[],
): Array<{
  id: string;
  index: number;
  title: string;
  description: string;
  memoryStrength: number;
  isOverdue: boolean;
}> {
  if (!attempt) return [];
  const byId = new Map(roadmapNodes.map((node) => [node.id, node]));
  return attempt.scopeNodeIds
    .map((id, fallbackIndex) => {
      const node = byId.get(id);
      const scopeNode = attempt.scopeNodes.find((n) => n.id === id);
      if (!node && !scopeNode) return null;
      return {
        id,
        index: node?.index ?? scopeNode?.index ?? fallbackIndex,
        title: node?.title ?? scopeNode?.title ?? id,
        description: node?.description ?? "",
        memoryStrength: node?.memoryStrength ?? scopeNode?.memoryStrength ?? 0,
        isOverdue: false,
      };
    })
    .filter((node): node is {
      id: string;
      index: number;
      title: string;
      description: string;
      memoryStrength: number;
      isOverdue: boolean;
    } => node !== null);
}

export function mapInterviewScopeNodeTitles(
  scopeNodeIds: string[] | null | undefined,
  roadmapNodes: AttemptScopeRoadmapNode[],
): string[] {
  const byId = new Map(roadmapNodes.map((node) => [node.id, node]));
  return (scopeNodeIds ?? []).map((id) => byId.get(id)?.title ?? id);
}
