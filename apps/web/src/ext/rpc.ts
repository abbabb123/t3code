/**
 * ext · Web RPC 客户端。
 * 唯一端点 `POST /ext/rpc`，信封 `{ ok: true, result }` / `{ ok: false, error: { code, message } }`。
 * 传输层可注入：默认走同源 fetch（cookie 凭证），测试可换进程内传输直连真实 service 层。
 * 不新增后端接口，方法名必须与 `apps/server/src/ext/server.ts` 方法表一致。
 */

export type ExtTransport = (
  method: string,
  params: Record<string, unknown>,
) => Promise<unknown>;

export class ExtRpcError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "ExtRpcError";
    this.code = code;
  }
}

interface ExtEnvelope {
  readonly ok?: boolean;
  readonly result?: unknown;
  readonly error?: { readonly code?: string; readonly message?: string };
}

/** 解析 RPC 信封：成功返回 result；失败抛带 code 的 ExtRpcError。纯函数，可单测。 */
export function parseEnvelope(payload: unknown): unknown {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    throw new ExtRpcError("invalid_response", "响应不是 JSON 对象");
  }
  const envelope = payload as ExtEnvelope;
  if (envelope.ok === true) return envelope.result;
  const code = envelope.error?.code ?? "internal_error";
  const message = envelope.error?.message ?? "请求失败";
  throw new ExtRpcError(code, message);
}

export function resolveExtBaseUrl(explicit?: string): string {
  if (explicit && explicit.trim().length > 0) return explicit.replace(/\/+$/u, "");
  const configured = (import.meta.env.VITE_HTTP_URL ?? "").trim();
  if (configured.length > 0) return configured.replace(/\/+$/u, "");
  return typeof window !== "undefined" ? window.location.origin : "";
}

export interface DefaultTransportOptions {
  readonly baseUrl?: string;
  /** 可选 Bearer 令牌来源；缺省走同源 cookie 凭证。 */
  readonly getToken?: () => string | null | undefined;
  readonly fetchImpl?: typeof fetch;
}

/** 默认 HTTP 传输：POST JSON 信封，凭证同源携带，错误统一映射为 ExtRpcError。 */
export function defaultTransport(options: DefaultTransportOptions = {}): ExtTransport {
  const base = resolveExtBaseUrl(options.baseUrl);
  const fetchImpl = options.fetchImpl ?? (typeof fetch === "function" ? fetch : undefined);
  if (!fetchImpl) {
    throw new ExtRpcError("unsupported", "当前环境没有可用的 fetch");
  }

  return async (method, params) => {
    const token = options.getToken?.() ?? null;
    let response: Response;
    try {
      response = await fetchImpl(`${base}/ext/rpc`, {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "content-type": "application/json",
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ method, params }),
      });
    } catch (cause) {
      throw new ExtRpcError(
        "network",
        cause instanceof Error ? cause.message : "网络请求失败",
      );
    }

    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    if (!response.ok && payload === null) {
      throw new ExtRpcError(`http_${response.status}`, `HTTP ${response.status}`);
    }
    return parseEnvelope(payload);
  };
}

/** 经传输层调用一个 ext RPC 方法。 */
export async function invokeExtRpc(
  transport: ExtTransport,
  method: string,
  params: Record<string, unknown> = {},
): Promise<unknown> {
  return transport(method, params);
}

export function errorMessageOf(cause: unknown): string {
  if (cause instanceof ExtRpcError) return cause.message;
  if (cause instanceof Error) return cause.message;
  return "未知错误";
}
