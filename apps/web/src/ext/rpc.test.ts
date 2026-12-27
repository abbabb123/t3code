/**
 * ext · RPC 客户端单测：信封解析、错误码映射、默认传输的 URL / 方法 / 凭证 / 请求体。
 * fetch 为传输缝（测试替身），不替代数据层；信封与错误映射是真实代码。
 */

import { describe, expect, it, vi } from "vite-plus/test";

import { defaultTransport, ExtRpcError, parseEnvelope, resolveExtBaseUrl } from "./rpc";

describe("parseEnvelope", () => {
  it("成功信封透传 result", () => {
    expect(parseEnvelope({ ok: true, result: { worktrees: [] } })).toEqual({ worktrees: [] });
  });

  it("失败信封抛带 code 的 ExtRpcError", () => {
    const cause = () =>
      parseEnvelope({ ok: false, error: { code: "approval_invalid_state", message: "已审批" } });
    expect(cause).toThrow(ExtRpcError);
    try {
      cause();
    } catch (error) {
      expect(error).toBeInstanceOf(ExtRpcError);
      expect((error as ExtRpcError).code).toBe("approval_invalid_state");
      expect((error as Error).message).toBe("已审批");
    }
  });

  it("非对象 / 数组 / 空信封抛 invalid_response", () => {
    expect(() => parseEnvelope(null)).toThrow(ExtRpcError);
    expect(() => parseEnvelope([1, 2])).toThrow(ExtRpcError);
    try {
      parseEnvelope("nope");
      throw new Error("should have thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(ExtRpcError);
      expect((error as ExtRpcError).code).toBe("invalid_response");
    }
  });
});

describe("resolveExtBaseUrl", () => {
  it("显式地址优先并去掉尾斜杠", () => {
    expect(resolveExtBaseUrl("http://127.0.0.1:3999/")).toBe("http://127.0.0.1:3999");
  });
});

describe("defaultTransport", () => {
  it("POST 到 /ext/rpc，携带 JSON 信封与同源凭证", async () => {
    const fetchStub = vi.fn(
      async () =>
        ({
          ok: true,
          status: 200,
          json: async () => ({ ok: true, result: { bots: [] } }),
        }) as Response,
    );
    const transport = defaultTransport({
      baseUrl: "http://127.0.0.1:3999",
      fetchImpl: fetchStub,
    });

    await transport("bot.list", { scope: "all" });

    expect(fetchStub).toHaveBeenCalledTimes(1);
    const [url, init] = fetchStub.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://127.0.0.1:3999/ext/rpc");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("same-origin");
    expect(init.headers).toMatchObject({ "content-type": "application/json" });
    expect(init.body).toBe(JSON.stringify({ method: "bot.list", params: { scope: "all" } }));
  });

  it("getToken 提供时带 Bearer 头", async () => {
    const fetchStub = vi.fn(
      async () =>
        ({ ok: true, status: 200, json: async () => ({ ok: true, result: null }) }) as Response,
    );
    const transport = defaultTransport({
      baseUrl: "http://127.0.0.1:3999",
      getToken: () => "secret-token",
      fetchImpl: fetchStub,
    });

    await transport("worktree.list", {});
    const init = fetchStub.mock.calls[0][1] as RequestInit;
    expect(init.headers).toMatchObject({ authorization: "Bearer secret-token" });
  });

  it("HTTP 非 2xx 且无 JSON 体时映射 http_<status>", async () => {
    const fetchStub = vi.fn(
      async () =>
        ({
          ok: false,
          status: 500,
          json: async () => {
            throw new Error("empty");
          },
        }) as Response,
    );
    const transport = defaultTransport({ baseUrl: "http://127.0.0.1:3999", fetchImpl: fetchStub });
    await expect(transport("worktree.list", {})).rejects.toMatchObject({ code: "http_500" });
  });

  it("网络异常映射 network", async () => {
    const fetchStub = vi.fn(async () => Promise.reject(new Error("socket down")));
    const transport = defaultTransport({ baseUrl: "http://127.0.0.1:3999", fetchImpl: fetchStub });
    await expect(transport("worktree.list", {})).rejects.toMatchObject({
      code: "network",
      message: "socket down",
    });
  });
});
