import { SSEEventType, type UIBlock } from "@ai-teacher/shared";

export interface TurnEntry {
  toolName: string;
  result: unknown;
  textOffset?: number;
}

export function bindNode(block: UIBlock, nodeId?: string): UIBlock {
  return nodeId && block.type === "interactive" ? { ...block, nodeId } : block;
}

export function composeTurnUiBlocks(
  text: string,
  entries: TurnEntry[],
  nodeId?: string,
) {
  const blocks: UIBlock[] = [];
  let cursor = 0;
  function appendText(end: number) {
    const content = text.slice(cursor, end);
    if (content.trim()) blocks.push({ type: "text", content });
    cursor = end;
  }
  // 并行工具的完成顺序可能和正文中的调用顺序不同。
  const ordered = entries
    .filter((entry) => entry.toolName === "renderUI")
    .sort(
      (a, b) => (a.textOffset ?? text.length) - (b.textOffset ?? text.length),
    );
  for (const entry of ordered) {
    const cards = (entry.result as { uiBlocks?: UIBlock[] })?.uiBlocks;
    if (!Array.isArray(cards) || !cards.length) continue;
    appendText(entry.textOffset ?? text.length);
    blocks.push(...cards.map((block) => bindNode(block, nodeId)));
  }
  if (blocks.length) appendText(text.length);
  return blocks;
}

export async function finishTurnUi(
  turn: {
    assistantText: string;
    toolResults: TurnEntry[];
    streamedBlockCount?: number;
  },
  nodeId: string | undefined,
  send: (type: SSEEventType, data: unknown) => Promise<number>,
) {
  const first = turn.toolResults.find((t) => t.toolName === "renderUI");
  if (!first) return;
  const uiBlocks = composeTurnUiBlocks(
    turn.assistantText,
    turn.toolResults,
    nodeId,
  );
  if (!uiBlocks.length) return;
  first.result = { ...(first.result as object), uiBlocks };
  // 补卡也走相同的增量协议，最后一次性替换整组内容。
  const emitted = turn.streamedBlockCount ?? 0;
  if (!emitted) await send(SSEEventType.UiStreamStart, {});
  for (let index = emitted; index < uiBlocks.length; index++)
    await send(SSEEventType.UiBlockDelta, { block: uiBlocks[index], index });
  await send(SSEEventType.UiBlocks, { uiBlocks });
}
