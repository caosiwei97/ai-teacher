import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

it.each([
  ["", "http://localhost:39421", "ws://localhost:39421"],
  [undefined, "https://example.test", "wss://example.test"],
  ["https://api.example.test/", "http://localhost", "wss://api.example.test"],
])("沙箱 PTY 地址支持同源代理和直连 %s", async (api, origin, expected) => {
  vi.stubEnv("VITE_API_URL", api);
  vi.stubGlobal("window", { location: { origin } });
  const { getSandboxWsUrl } = await import("./use-sandbox-api");
  expect(getSandboxWsUrl("id")).toBe(`${expected}/api/sandbox/pty/id/ws`);
});

vi.mock("react", () => ({
  useMemo: (create: () => unknown) => create(),
  useCallback: (fn: unknown) => fn,
  useState: (initial: unknown) => [initial, vi.fn()],
}));

it.each(["", "http://localhost:39422"])(
  "文件和代码执行使用同一 API 地址 %s",
  async (api) => {
    vi.stubEnv("VITE_API_URL", api);
    const request = vi.fn(async (_url: string) => Response.json({}));
    vi.stubGlobal("fetch", request);
    const { useSandboxApi } = await import("./use-sandbox-api");
    const { useCodeExec } = await import("./use-code-exec");
    await useSandboxApi().getFileContent("a");
    await useCodeExec().execute("print(1)", 71);
    expect(request.mock.calls.map(([url]) => url)).toEqual([
      `${api}/api/sandbox/files/content?path=a`,
      `${api}/api/sandbox/execute`,
    ]);
  },
);
