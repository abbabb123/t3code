/**
 * ext · 列表资源与写操作的状态契约。
 * 七态：initial / loading / empty / ok / error（成功态由条目内即时态表达，见 DESIGN.md 第 5 节）。
 * 失败时保留既有列表与输入，同屏报错，不整页跳转。
 */

import { useCallback, useEffect, useRef, useState } from "react";

import { errorMessageOf, invokeExtRpc, type ExtTransport } from "./rpc";

export type ResourceStatus = "initial" | "loading" | "empty" | "ok" | "error";

export interface ResourceState<T> {
  readonly status: ResourceStatus;
  readonly items: ReadonlyArray<T>;
  readonly error: string | null;
  readonly isLoading: boolean;
}

/** 从 `{ worktrees: [...] }` / `{ bots: [...] }` 这类信封 result 中取首个数组字段。 */
function readArray<T>(result: unknown): ReadonlyArray<T> {
  if (result === null || typeof result !== "object" || Array.isArray(result)) return [];
  const record = result as Record<string, unknown>;
  for (const value of Object.values(record)) {
    if (Array.isArray(value)) return value as ReadonlyArray<T>;
  }
  return [];
}

export interface ExtListResource<T> extends ResourceState<T> {
  readonly reload: () => void;
}

export function useExtList<T>(
  transport: ExtTransport,
  method: string,
  params?: Record<string, unknown>,
  deps: ReadonlyArray<unknown> = [],
): ExtListResource<T> {
  const [state, setState] = useState<ResourceState<T>>({
    status: "initial",
    items: [],
    error: null,
    isLoading: false,
  });
  const [reloadToken, setReloadToken] = useState(0);
  const paramsRef = useRef(params);
  useEffect(() => {
    paramsRef.current = params;
  }, [params]);

  useEffect(() => {
    let cancelled = false;
    setState((s) => ({ ...s, isLoading: true, error: null }));
    invokeExtRpc(transport, method, paramsRef.current ?? {})
      .then((result) => {
        if (cancelled) return;
        const items = readArray<T>(result);
        setState({
          status: items.length === 0 ? "empty" : "ok",
          items,
          error: null,
          isLoading: false,
        });
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setState((s) => ({
          // 首次加载失败进 error；刷新失败保留旧列表，以 ok + 错误条呈现。
          status: s.items.length === 0 ? "error" : "ok",
          items: s.items,
          error: errorMessageOf(cause),
          isLoading: false,
        }));
      });
    return () => {
      cancelled = true;
    };
  }, [transport, method, reloadToken, ...deps]);

  const reload = useCallback(() => setReloadToken((token) => token + 1), []);
  return { ...state, reload };
}

export interface ExtAction {
  readonly pendingKey: string | null;
  readonly error: string | null;
  readonly run: (
    key: string,
    method: string,
    params: Record<string, unknown>,
    onOk?: (result: unknown) => void,
  ) => Promise<unknown>;
  readonly clearError: () => void;
}

/** 写操作钩子：pending 按条目 key 隔离；失败抛错并保留调用方本地状态，由调用方决定是否刷新。 */
export function useExtAction(transport: ExtTransport): ExtAction {
  const [state, setState] = useState<{ pendingKey: string | null; error: string | null }>({
    pendingKey: null,
    error: null,
  });

  const run = useCallback(
    async (
      key: string,
      method: string,
      params: Record<string, unknown>,
      onOk?: (result: unknown) => void,
    ) => {
      setState({ pendingKey: key, error: null });
      try {
        const result = await invokeExtRpc(transport, method, params);
        setState({ pendingKey: null, error: null });
        onOk?.(result);
        return result;
      } catch (cause) {
        setState({ pendingKey: null, error: errorMessageOf(cause) });
        throw cause;
      }
    },
    [transport],
  );

  const clearError = useCallback(() => setState((s) => ({ ...s, error: null })), []);
  return { ...state, run, clearError };
}
