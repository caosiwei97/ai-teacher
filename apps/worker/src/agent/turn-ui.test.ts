import { it, expect } from "vitest";
import { composeTurnUiBlocks } from "./turn-ui";
const render = (textOffset?: number) => ({
  toolName: "renderUI",
  textOffset,
  result: { uiBlocks: [{ type: "interactive" }] },
});
it("多步前文、卡片、补充和兜底按出现顺序合成", () => {
  expect(
    composeTurnUiBlocks("甲乙丙", [render(1), render(2), render()], "n"),
  ).toEqual(
    ["甲", "乙", "丙"].flatMap((content) => [
      { type: "text", content },
      { type: "interactive", nodeId: "n" },
    ]),
  );
});
it("只有卡片时无空正文，纯文本时不构造卡片", () => {
  expect(composeTurnUiBlocks(" ", [render()])).toEqual([
    { type: "interactive" },
  ]);
  expect(composeTurnUiBlocks("文字", [])).toEqual([]);
});

it("补卡前先发布正文，唯一终态与首条工具结果一致且保留原文", async () => {
  const { finishTurnUi } = await import("./turn-ui");
  const turn = { assistantText: "讲解", toolResults: [render()] };
  const events: Array<{ type: string; data: unknown }> = [];
  await finishTurnUi(turn, "n", async (type, data) =>
    events.push({ type, data }),
  );
  expect(events.map((e) => e.type)).toEqual([
    "ui-stream-start",
    "ui-block-delta",
    "ui-block-delta",
    "ui-blocks",
  ]);
  expect(events[1].data).toMatchObject({
    block: { type: "text", content: "讲解" },
  });
  expect(events[3].data).toEqual(turn.toolResults[0].result);
  expect(turn.assistantText).toBe("讲解");
});

it.each([
  [],
  [{ toolName: "renderUI", result: { uiBlocks: [] } }],
  [
    {
      toolName: "renderUI",
      result: { success: false, uiBlocks: [{ type: "heading" }] },
    },
  ],
])("已开始但没有可展示的卡片时只发空终态 %#", async (...entries) => {
  const { finishTurnUi } = await import("./turn-ui");
  const events: unknown[] = [];
  await finishTurnUi(
    { assistantText: "正文", toolResults: entries, streamedBlockCount: 2 },
    undefined,
    async (type, data) => events.push({ type, data }),
  );
  expect(events).toEqual([{ type: "ui-blocks", data: { uiBlocks: [] } }]);
});
it("未开始的纯文本不发布卡片终态", async () => {
  const { finishTurnUi } = await import("./turn-ui");
  const events: string[] = [];
  await finishTurnUi(
    { assistantText: "正文", toolResults: [] },
    undefined,
    async (type) => events.push(type),
  );
  expect(events).toEqual([]);
});
