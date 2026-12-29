import { z } from "zod";
import { beforeEach, it, expect, vi } from "vitest";
import { runAgentLoop, type AgentLoopOptions } from "./run-agent-loop";
import { noopTurnTrace } from "@ai-teacher/shared/services/observability";
import type { ToolExecutionContext } from "./types";

const { stream, generate } = vi.hoisted(() => ({
  stream: vi.fn(),
  generate: vi.fn(),
}));
vi.mock("ai", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  streamText: stream,
  generateText: generate,
}));
beforeEach(() => vi.resetAllMocks());
function setup() {
  const events: Array<{ type: string; data?: Record<string, unknown> }> = [];
  const publish = vi.fn(async (_channel: string, raw: string) => {
    events.push(JSON.parse(raw));
    return 1;
  });
  const identity = {
    provider: "mock" as const,
    modelId: "main",
    model: "main",
  };
  const toolCtx: ToolExecutionContext = {
    ...identity,
    sessionId: "s",
    userId: "u",
    prisma: {},
  };
  const obsCtx = noopTurnTrace();
  const start = obsCtx.startGeneration;
  let index = 0;
  obsCtx.startGeneration = vi.fn(async (input) => ({
    ...(await start(input)),
    generationId: String(++index),
  }));
  obsCtx.finishGeneration = vi.fn();
  const execute = vi.fn(async () => ({ success: true }));
  const opts: AgentLoopOptions = {
    system: "",
    messages: [],
    tools: { write: { execute, inputSchema: z.object({}) } },
    identity,
    fallback: { ...identity, model: "backup", modelId: "backup" },
    toolCtx,
    obsCtx,
    publisher: { publish },
    channel: "c",
  };
  return { opts, events, publish, execute, toolCtx, obsCtx };
}
function result(...parts: unknown[]) {
  return {
    fullStream: (async function* () {
      yield* parts;
    })(),
    response: { messages: [] },
  };
}
const failure = { type: "error", error: new Error("模型中断") };
const text = { type: "text-delta", text: "正文" };
const generated = {
  text: "恢复",
  toolCalls: [],
  toolResults: [],
  response: { messages: [] },
};
it("两级降级逐次绑定生成，调用与记录共用身份", async () => {
  const { opts, events, toolCtx, obsCtx } = setup();
  const ids: string[] = [];
  stream.mockImplementation(() => {
    ids.push(toolCtx.currentGenerationId!);
    return result(failure);
  });
  generate.mockImplementation(async ({ model }) => {
    ids.push(toolCtx.currentGenerationId!);
    if (model === "main") throw Error("不可用");
    return generated;
  });
  expect(await runAgentLoop(opts)).toMatchObject({
    assistantText: "恢复",
    stopReason: "no-tool-call",
  });
  expect(ids).toEqual(["1", "2", "3"]);
  expect(toolCtx.currentGenerationId).toBeUndefined();
  expect(
    vi.mocked(obsCtx.startGeneration).mock.calls.map(([x]) => x.modelId),
  ).toEqual(["main", "main", "backup"]);
  expect(obsCtx.finishGeneration).toHaveBeenCalledTimes(3);
  expect(
    events.filter((e) => e.type === "failover").map((e) => e.data?.to),
  ).toEqual(["non-stream", "fallback-model"]);
});
it.each([
  text,
  { type: "reasoning-delta", text: "推理" },
  { type: "tool-input-start", toolName: "renderUI", id: "r" },
])("输出 $type 后不重试", async (part) => {
  const { opts, toolCtx } = setup();
  stream.mockReturnValue(result(part, failure));
  await expect(runAgentLoop(opts)).rejects.toThrow("模型中断");
  expect(generate).not.toHaveBeenCalled();
  expect(toolCtx.currentGenerationId).toBeUndefined();
});
it("工具先于流事件执行后不重放", async () => {
  const { opts, execute } = setup();
  stream.mockImplementation(({ tools }) => {
    void tools.write.execute({}, {});
    return result(failure);
  });
  await expect(runAgentLoop(opts)).rejects.toThrow("模型中断");
  expect(execute).toHaveBeenCalledTimes(1);
  expect(generate).not.toHaveBeenCalled();
});
it("非流式工具已启动时不调用备选", async () => {
  const { opts, execute } = setup();
  stream.mockReturnValue(result(failure));
  generate.mockImplementation(async ({ tools }) => {
    await tools.write.execute({}, {});
    throw Error("中断");
  });
  await expect(runAgentLoop(opts)).rejects.toThrow("中断");
  expect(execute).toHaveBeenCalledTimes(1);
  expect(generate).toHaveBeenCalledTimes(1);
});
it.each(["failover", "text-delta", "step-end"])(
  "发布 %s 失败不触发额外生成",
  async (type) => {
    const { opts, publish } = setup();
    stream.mockReturnValue(result(type === "step-end" ? text : failure));
    generate.mockResolvedValue(generated);
    publish.mockImplementation(async (_, raw) => {
      if (JSON.parse(raw).type === type) throw Error("发布失败");
      return 1;
    });
    await expect(runAgentLoop(opts)).rejects.toThrow("发布失败");
    expect(generate).toHaveBeenCalledTimes(type === "text-delta" ? 1 : 0);
  },
);
it("主动中止在途流并保留超时原因", async () => {
  const { opts } = setup();
  stream.mockImplementation(({ abortSignal }) => ({
    fullStream: (async function* () {
      await new Promise((resolve) =>
        abortSignal.addEventListener("abort", resolve, { once: true }),
      );
      yield failure;
    })(),
  }));
  expect(
    await runAgentLoop({ ...opts, timeoutMs: 10, maxSteps: 1 }),
  ).toMatchObject({ stopReason: "timeout" });
  expect(generate).not.toHaveBeenCalled();
});
it("执行前拦截循环，终态由处理器统一发出", async () => {
  const { opts, execute, events } = setup();
  stream.mockImplementation(({ tools }) => ({
    response: { messages: [] },
    fullStream: (async function* () {
      await tools.write.execute({}, {});
      yield { type: "tool-call", toolName: "write" };
    })(),
  }));
  expect((await runAgentLoop(opts)).stopReason).toBe("circuit-broken");
  expect(execute).toHaveBeenCalledTimes(1);
  expect(events.filter((e) => e.type === "loop-warning")).toHaveLength(3);
  expect(
    events.every((e) => e.data && !["error", "done"].includes(e.type)),
  ).toBe(true);
});
it("先流出正文再流出卡片，最后一步仍优先判定终止工具", async () => {
  const { opts, events } = setup();
  const block = { type: "interactive", title: "练习" };
  stream.mockReturnValue(
    result(
      { type: "reasoning-delta", text: "准备" },
      text,
      { type: "tool-input-start", toolName: "renderUI", id: "r" },
      {
        type: "tool-input-delta",
        id: "r",
        delta: JSON.stringify({ blocks: [block] }),
      },
      { type: "tool-input-end", id: "r" },
      { type: "tool-call", toolName: "renderUI", toolCallId: "r" },
      {
        type: "tool-result",
        toolName: "renderUI",
        toolCallId: "r",
        output: { uiBlocks: [block] },
      },
      { ...text, text: "补充" },
    ),
  );
  const turn = await runAgentLoop({
    ...opts,
    currentNodeId: "n",
    maxSteps: 1,
    stopTools: ["renderUI"],
  });
  expect(turn.stopReason).toBe("stop-tool");
  expect(
    events.filter((e) => e.type === "ui-block-delta").map((e) => e.data?.block),
  ).toEqual([
    { type: "text", content: "正文" },
    { ...block, nodeId: "n" },
    { type: "text", content: "补充" },
  ]);
  expect(events.find((e) => e.type === "reasoning-delta")?.data?.text).toBe(
    "准备",
  );
});

it("提供方忽略取消时仍按时退出，迟到的工具无法执行", async () => {
  const { opts, execute } = setup();
  let late: () => Promise<unknown>;
  stream.mockImplementation(({ tools }) => {
    late = () => tools.write.execute({}, {});
    return {
      fullStream: (async function* () {
        await new Promise(() => {});
        yield failure;
      })(),
    };
  });
  expect((await runAgentLoop({ ...opts, timeoutMs: 15 })).stopReason).toBe(
    "timeout",
  );
  await expect(late!()).rejects.toThrow();
  expect(execute).not.toHaveBeenCalled();
}, 1000);
it("非流式同样在工具启动前检测重复", async () => {
  const { opts, execute } = setup();
  stream.mockReturnValue(result(failure));
  generate.mockImplementation(async ({ tools }) => {
    for (let n = 0; n < 5; n++) await tools.write.execute({}, {});
    return generated;
  });
  expect((await runAgentLoop(opts)).stopReason).toBe("circuit-broken");
  expect(execute).toHaveBeenCalledTimes(1);
  expect(generate).toHaveBeenCalledTimes(1);
});

it("并行复盘时评分卡及后文等待数据库结果确认", async () => {
  const { opts, events } = setup();
  stream.mockReturnValue(
    result(
      { type: "tool-call", toolName: "renderUI", toolCallId: "r" },
      {
        type: "tool-result",
        toolName: "renderUI",
        toolCallId: "card",
        output: { uiBlocks: [{ type: "interviewScore", totalScore: 25 }] },
      },
      text,
    ),
  );
  const turn = await runAgentLoop({ ...opts, maxSteps: 1 });
  expect(events.filter((e) => e.type === "ui-block-delta")).toHaveLength(0);
  expect(turn.toolResults).toHaveLength(1);
  expect(turn.assistantText).toBe("正文");
});

for (const mode of ["stream", "generate"]) {
  it.each(["error", "absent", "mismatch", "complete"])(
    "%s 仅按本步完成的终止工具结果结束（" + mode + "）",
    async (state) => {
      const { opts } = setup();
      const call = {
        type: "tool-call",
        toolName: "askQuestion",
        toolCallId: "a",
      };
      const output = {
        ...call,
        type: "tool-result",
        toolCallId: state === "mismatch" ? "b" : "a",
        output: { success: true },
      };
      const results = state === "error" || state === "absent" ? [] : [output];
      if (mode === "stream")
        stream.mockReturnValue(
          result(
            call,
            ...results,
            ...(state === "error" ? [{ ...call, type: "tool-error" }] : []),
          ),
        );
      else {
        stream.mockReturnValue(result(failure));
        generate.mockResolvedValue({
          ...generated,
          toolCalls: [call],
          toolResults: results,
        });
      }
      expect((await runAgentLoop({ ...opts, maxSteps: 1 })).stopReason).toBe(
        state === "complete" ? "stop-tool" : "max-steps",
      );
    },
  );
}

it.each(["abort", "error", "empty", "circuit"])(
  "卡片流异常 %s 只清理一次且保留正文",
  async (state) => {
    const { createTurnUiPublisher, finishTurnUi } = await import("./turn-ui");
    const { opts, events } = setup();
    const controller = new AbortController();
    const ui = createTurnUiPublisher(async (type, data) =>
      events.push({ type, data: data as Record<string, unknown> }),
    );
    stream.mockImplementation(({ tools }) => ({
      response: { messages: [] },
      fullStream: (async function* () {
        yield text;
        yield { type: "tool-input-start", toolName: "renderUI", id: "r" };
        yield {
          type: "tool-input-delta",
          id: "r",
          delta: JSON.stringify({
            blocks: [{ type: "heading", text: "临时" }],
          }),
        };
        const call = {
          type: "tool-call",
          toolCallId: "r",
          toolName: "renderUI",
        };
        yield call;
        if (state === "abort") controller.abort();
        if (state === "circuit")
          for (let n = 0; n < 5; n++) await tools.write.execute({}, {});
        yield state === "empty"
          ? { ...call, type: "tool-result", output: { uiBlocks: [] } }
          : { ...call, type: "tool-error" };
      })(),
    }));
    const turn = await runAgentLoop({
      ...opts,
      maxSteps: 1,
      abortSignal: controller.signal,
      sendUi: ui.send,
    });
    expect(turn.assistantText).toBe("正文");
    expect(turn.incompleteUi).toBe(true);
    expect(turn.stopReason).toBe(
      state === "abort"
        ? "aborted"
        : state === "circuit"
          ? "circuit-broken"
          : "max-steps",
    );
    if (state !== "circuit") await finishTurnUi(turn, undefined, ui.send);
    await ui.clear();
    await ui.clear();
    expect(events.filter((e) => e.type === "ui-blocks")).toEqual([
      { type: "ui-blocks", data: { uiBlocks: [] } },
    ]);
  },
);

it("未完成的终止工具允许下一步继续回答，临时结果不算完成", async () => {
  const { opts } = setup();
  const call = { type: "tool-call", toolCallId: "a", toolName: "askQuestion" };
  stream
    .mockReturnValueOnce(result(call, { ...call, type: "tool-result", preliminary: true, output: {} }))
    .mockReturnValueOnce(result(text));
  expect(await runAgentLoop({ ...opts, maxSteps: 2 })).toMatchObject({
    assistantText: "正文",
    steps: 2,
    toolResults: [],
    stopReason: "no-tool-call",
  });
});
