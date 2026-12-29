import { expect, it } from "vitest";
import { resolvePorts } from "./port-config";

it("外部 Web 端口优先于根目录配置", () => {
  const file = { WEB_PORT: "39421", SERVER_PORT: "39422" };
  expect(resolvePorts({}).WEB_PORT).toBe(38421);
  expect(resolvePorts({}, file).WEB_PORT).toBe(39421);
  expect(resolvePorts({ PORT: "40421" }, file).WEB_PORT).toBe(40421);
  expect(resolvePorts({ WEB_PORT: "40421", PORT: "40421" }, file)).toEqual({
    WEB_PORT: 40421,
    SERVER_PORT: 39422,
    WORKER_PORT: 38423,
  });
});

it.each([
  { WEB_PORT: "40421", PORT: "41421" },
  { WORKER_PORT: "38421" },
  { SERVER_PORT: "65536" },
  { PORT: "1.2" },
  { WEB_PORT: "0" },
  { WEB_PORT: "" },
  { PORT: "" },
  { WEB_PORT: "39421", PORT: "" },
  { SERVER_PORT: "abc" },
])("拒绝冲突或非法端口 %o", (env) => {
  expect(() => resolvePorts(env)).toThrow();
});
