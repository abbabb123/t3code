/**
 * ext-host：扩展层 RPC 单端点 `POST /ext/rpc`。
 * 只做 HTTP body 解析、RPC 信封与 params 结构 / 必填类型校验、认证与 scope 调用、方法分发、错误码映射；
 * 路径规范化、域校验、幂等与默认 label 等业务规则全部复用 worktree-service，本层不直接读写 store。
 */
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  type AuthEnvironmentScope,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import * as ServerConfig from "../config.ts";
import * as ServerHttp from "../http.ts";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import {
  createWorktree,
  getWorktree,
  listWorktrees,
  removeWorktree,
  setWorktreeProtected,
  updateWorktree,
  WorktreeNotFoundError,
  WorktreeValidationError,
} from "../../../../packages/ext/src/service/worktree.ts";

type ParamKind = "string" | "boolean" | "stringNull";

interface ParamSpec {
  readonly kind: ParamKind;
  readonly optional?: boolean;
}

interface MethodEntry {
  readonly scope: AuthEnvironmentScope;
  readonly params: Readonly<Record<string, ParamSpec>>;
}

const METHOD_TABLE: Readonly<Record<string, MethodEntry>> = {
  "worktree.list": { scope: AuthOrchestrationReadScope, params: {} },
  "worktree.get": {
    scope: AuthOrchestrationReadScope,
    params: { path: { kind: "string" } },
  },
  "worktree.create": {
    scope: AuthOrchestrationOperateScope,
    params: {
      path: { kind: "string" },
      label: { kind: "string", optional: true },
      projectId: { kind: "stringNull", optional: true },
      parentId: { kind: "stringNull", optional: true },
      owner: { kind: "stringNull", optional: true },
    },
  },
  "worktree.update": {
    scope: AuthOrchestrationOperateScope,
    params: {
      path: { kind: "string" },
      label: { kind: "string", optional: true },
      projectId: { kind: "stringNull", optional: true },
      parentId: { kind: "stringNull", optional: true },
      owner: { kind: "stringNull", optional: true },
    },
  },
  "worktree.protect": {
    scope: AuthOrchestrationOperateScope,
    params: { path: { kind: "string" }, protected: { kind: "boolean" } },
  },
  "worktree.remove": {
    scope: AuthOrchestrationOperateScope,
    params: { path: { kind: "string" } },
  },
};

function validateParams(
  entry: MethodEntry,
  params: Record<string, unknown>,
): string[] {
  const errors: string[] = [];
  for (const [key, spec] of Object.entries(entry.params)) {
    const value = params[key];
    if (value === undefined) {
      if (!spec.optional) errors.push(`${key} is required`);
      continue;
    }
    if (spec.kind === "boolean" && typeof value !== "boolean") {
      errors.push(`${key} must be a boolean`);
    } else if (spec.kind === "string" && typeof value !== "string") {
      errors.push(`${key} must be a string`);
    } else if (
      spec.kind === "stringNull" &&
      value !== null &&
      typeof value !== "string"
    ) {
      errors.push(`${key} must be a string or null`);
    }
  }
  return errors;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asStringOrNull(value: unknown): string | null {
  return value === null ? null : typeof value === "string" ? value : null;
}

function asOptionalString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function callService(
  method: string,
  stateDir: string,
  params: Record<string, unknown>,
): unknown {
  switch (method) {
    case "worktree.list":
      return { worktrees: listWorktrees(stateDir) };
    case "worktree.get":
      return getWorktree(stateDir, asString(params.path));
    case "worktree.create": {
      const projectId = asOptionalString(params.projectId);
      const parentId = asOptionalString(params.parentId);
      const owner = asOptionalString(params.owner);
      return createWorktree(stateDir, {
        path: asString(params.path),
        ...(params.label !== undefined ? { label: asString(params.label) } : {}),
        ...(projectId !== undefined ? { projectId } : {}),
        ...(parentId !== undefined ? { parentId } : {}),
        ...(owner !== undefined ? { owner } : {}),
      });
    }
    case "worktree.update":
      return updateWorktree(stateDir, asString(params.path), {
        ...(params.label !== undefined ? { label: asString(params.label) } : {}),
        ...(params.projectId !== undefined
          ? { projectId: asStringOrNull(params.projectId) }
          : {}),
        ...(params.parentId !== undefined
          ? { parentId: asStringOrNull(params.parentId) }
          : {}),
        ...(params.owner !== undefined
          ? { owner: asStringOrNull(params.owner) }
          : {}),
      });
    case "worktree.protect":
      return setWorktreeProtected(
        stateDir,
        asString(params.path),
        params.protected === true,
      );
    case "worktree.remove":
      removeWorktree(stateDir, asString(params.path));
      return { removed: true };
  }
}

function errorResponse(
  status: number,
  code: string,
  message: string,
): HttpServerResponse.Response {
  return HttpServerResponse.jsonUnsafe({ ok: false, error: { code, message } }, { status });
}

type AuthOutcome =
  | { readonly ok: true; readonly session: EnvironmentAuth.AuthenticatedSession }
  | { readonly ok: false; readonly status: number; readonly code: string; readonly message: string };

const rpcHandler = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const auth = yield* EnvironmentAuth.EnvironmentAuth;
  const config = yield* ServerConfig.ServerConfig;

  const authed: AuthOutcome = yield* auth.authenticateHttpRequest(request).pipe(
    Effect.map((session) => ({ ok: true as const, session })),
    Effect.catchIf(EnvironmentAuth.isServerAuthCredentialError, () =>
      Effect.succeed({
        ok: false as const,
        status: 401,
        code: "unauthenticated",
        message: "invalid or missing credentials",
      }),
    ),
    Effect.catchIf(EnvironmentAuth.isServerAuthInternalError, () =>
      Effect.succeed({
        ok: false as const,
        status: 500,
        code: "internal_error",
        message: "authentication failed",
      }),
    ),
    Effect.catch((error) =>
      Effect.succeed({
        ok: false as const,
        status: 500,
        code: "internal_error",
        message: "unexpected authentication failure",
      }),
    ),
  );
  if (!authed.ok) return errorResponse(authed.status, authed.code, authed.message);

  const body = yield* request.json.pipe(
    Effect.catch((error) => {
      const reason = (error as { reason?: { _tag?: string; reason?: string } }).reason;
      if (reason?._tag === "RequestParseError" && reason.reason === "BodyTooLarge") {
        return Effect.fail(error);
      }
      return Effect.succeed(null);
    }),
  );
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return errorResponse(400, "invalid_request", "request body must be a JSON object");
  }
  const bodyRecord = body as Record<string, unknown>;
  const method = bodyRecord.method;
  if (typeof method !== "string" || method.length === 0) {
    return errorResponse(400, "invalid_request", "method must be a non-empty string");
  }
  const entry = METHOD_TABLE[method];
  if (entry === undefined) {
    return errorResponse(404, "unknown_method", `unknown method: ${method}`);
  }
  if (!authed.session.scopes.includes(entry.scope)) {
    return errorResponse(403, "insufficient_scope", `scope required for ${method}`);
  }

  const params = bodyRecord.params;
  if (params === null || typeof params !== "object" || Array.isArray(params)) {
    return errorResponse(400, "invalid_request", "params must be a JSON object");
  }
  const paramsRecord = params as Record<string, unknown>;
  const paramErrors = validateParams(entry, paramsRecord);
  if (paramErrors.length > 0) {
    return errorResponse(400, "invalid_request", paramErrors.join("; "));
  }

  const stateDir = config.stateDir;
  let result: unknown;
  try {
    result = callService(method, stateDir, paramsRecord);
  } catch (error) {
    if (error instanceof WorktreeNotFoundError) {
      return errorResponse(404, "worktree_not_found", error.message);
    }
    if (error instanceof WorktreeValidationError) {
      return errorResponse(400, "invalid_request", error.message);
    }
    return errorResponse(500, "internal_error", "unexpected error");
  }
  return HttpServerResponse.jsonUnsafe({ ok: true, result }, { status: 200 });
});

export const extRpcRouteLayer = HttpRouter.add(
  "POST",
  "/ext/rpc",
  rpcHandler,
).pipe(Layer.provide(ServerHttp.layerApiBodyLimit));
