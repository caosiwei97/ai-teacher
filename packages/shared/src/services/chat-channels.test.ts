import { expect, it } from "vitest";
import { chatChannels } from "./chat-channels";

it("按 Redis DB 同时隔离消息和中止信号", () => {
  const names = ["", "/1", "/2"].flatMap((path) =>
    Object.values(chatChannels("same", "redis://localhost" + path, "")),
  );
  expect(new Set(names).size).toBe(6);
  expect(names).toContain("db0:chat:same:control");
  expect(chatChannels("same", "redis://localhost/1", "demo")).toEqual({
    stream: "demo:chat:same",
    control: "demo:chat:same:control",
  });
});

it("按 ioredis 的优先级读取 DB，路径优先于查询参数", () => {
  expect(chatChannels("id", "redis://localhost/2?db=1", "").stream).toBe(
    "db2:chat:id",
  );
  expect(chatChannels("id", "redis://localhost?db=1", "").control).toBe(
    "db1:chat:id:control",
  );
});
