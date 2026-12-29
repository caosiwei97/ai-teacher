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
    const result = entry.result as { success?: boolean; uiBlocks?: UIBlock[] };
    if (result?.success === false) continue;
    const cards = result?.uiBlocks;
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
  const emitted = turn.streamedBlockCount ?? 0;
  const uiBlocks = composeTurnUiBlocks(
    turn.assistantText,
    turn.toolResults,
    nodeId,
  );
  if (!first || !uiBlocks.length) {
    if (emitted) await send(SSEEventType.UiBlocks, { uiBlocks: [] });
    for (const entry of turn.toolResults) {
      if (entry.toolName === "renderUI")
        entry.result = { ...(entry.result as object), uiBlocks: [] };
    }
    return;
  }
  first.result = { ...(first.result as object), uiBlocks };
  // 补卡也走相同的增量协议，最后一次性替换整组内容。
  if (!emitted) await send(SSEEventType.UiStreamStart, {});
  for (let index = emitted; index < uiBlocks.length; index++)
    await send(SSEEventType.UiBlockDelta, { block: uiBlocks[index], index });
  await send(SSEEventType.UiBlocks, { uiBlocks });
}

// 流读取或后处理抛错时仍要清掉已展示的临时块。终态一旦尝试发布就不能重发。
export function createTurnUiPublisher(
  publish: (type: SSEEventType, data: unknown) => Promise<number>,
) {
  let open = false;
  async function send(type: SSEEventType, data: unknown) {
    if (type === SSEEventType.UiBlocks) open = false;
    const count = await publish(type, data);
    if (type === SSEEventType.UiStreamStart) open = true;
    return count;
  }
  return {
    send,
    async clear() {
      if (open) await send(SSEEventType.UiBlocks, { uiBlocks: [] });
    },
  };
}
