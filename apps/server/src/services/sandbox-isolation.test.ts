import { expect, it, vi } from "vitest";

it("两个实例分别创建沙箱，退出时只删除自己的沙箱", async () => {
  let count = 0;
  const deleted: string[] = [];
  const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
    if (options?.method === "POST") return Response.json({ id: ++count });
    if (options?.method === "DELETE") deleted.push(url.split("/").pop()!);
    if (url.includes("/endpoints/"))
      return Response.json({ endpoint: url.split("/").at(-3) });
    return Response.json({ status: { state: "Running" } });
  });
  vi.stubGlobal("fetch", fetchMock);
  const on = vi.spyOn(process, "on").mockReturnValue(process);
  vi.spyOn(process, "exit").mockImplementation(() => {
    throw Error("exit");
  });
  try {
    const a = await import("./sandbox");
    expect(await a.ensureSandbox()).toBe("1");
    vi.resetModules();
    const b = await import("./sandbox");
    expect(await b.ensureSandbox()).toBe("2");
    b.registerShutdownHook();
    const shutdown = on.mock.calls.find(([event]) => event === "SIGTERM")![1];
    await expect(shutdown()).rejects.toThrow("exit");
    expect(deleted).toEqual(["2"]);
    expect(await a.ensureSandbox()).toBe("1");
    expect(
      fetchMock.mock.calls.some(
        ([url, opts]) => url.endsWith("/sandboxes") && !opts,
      ),
    ).toBe(false);
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
