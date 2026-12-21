/**
 * ext · core-bridge 契约：扩展层对接核心公开面（`OrchestratorV2.dispatch` / `EventSinkV2.stream`）
 * 的窄接口与错误类型。
 *
 * 边界：本模块只描述扩展层需要的最小形状，不引用任何核心类型；核心服务对象由
 * `apps/server/src/ext` 挂接点在接线处适配成这里的形状，扩展业务代码只依赖本契约。
 */

/** 唤醒一条 bot 信箱消息所需的最小输入。 */
export interface BridgeWakeInput {
  readonly botId: string;
  readonly messageId: string;
  readonly text: string;
  /** 原生 thread id；为空表示没有可复用线程，接线层需自行决定起线程或报错。 */
  readonly threadId: string | null;
}

/** 唤醒派发后的回执：核心侧接受的命令/线程标识。 */
export interface BridgeWakeAck {
  readonly threadId: string;
  readonly commandId: string;
  readonly messageId: string;
  readonly sequence: number | null;
}

/** 核心回流事件的窄形状（与 `EventSinkV2.stream` 的存储事件对齐）。 */
export interface BridgeStoredEvent {
  readonly sequence: number;
  readonly event: {
    readonly type: string;
    readonly threadId?: string;
    readonly payload?: {
      readonly status?: string;
      readonly runId?: string;
      readonly output?: unknown;
    };
  };
}

/** 一次 run 终态 / 输出回执，扩展层据此把回复写回 bot 信箱。 */
export interface BridgeReceipt {
  readonly threadId: string;
  readonly runId: string | null;
  readonly status: string;
  readonly output: unknown;
}

/** 核心派发器适配：接线层把 `OrchestratorV2.dispatch` 包成这个形状。 */
export interface CoreDispatcher {
  dispatch(input: {
    readonly threadId: string;
    readonly text: string;
    readonly commandId: string;
    readonly messageId: string;
  }): Promise<{ readonly sequence: number | null }>;
}

/**
 * 核心事件订阅适配：接线层把 `EventSinkV2.stream` 包成回调注册形状。
 * 返回的取消函数被调用后，不再向 `onEvent` 投递事件。
 */
export interface CoreEventSource {
  subscribe(
    threadId: string,
    onEvent: (event: BridgeStoredEvent) => void,
  ): (() => void) | Promise<() => void>;
}

/** 扩展层业务侧依赖的核心桥接面。 */
export interface BotCoreBridge {
  readonly wake: (input: BridgeWakeInput) => Promise<BridgeWakeAck>;
  readonly subscribeRunReceipts: (
    threadId: string,
    onTerminal: (receipt: BridgeReceipt) => void,
  ) => Promise<() => void>;
  /** 读取某次 run 最终 assistant 文本；缺失时业务侧回退到回执状态。 */
  readonly readRunReplyText?: (
    threadId: string,
    runId: string | null,
  ) => Promise<string | undefined>;
}

/** 核心运行时不可用（上下文里拿不到 OrchestratorV2 / EventSinkV2）。 */
export class BridgeCoreUnavailableError extends Error {
  readonly _tag = "BridgeCoreUnavailableError";

  constructor(message: string) {
    super(message);
    this.name = "BridgeCoreUnavailableError";
  }
}

/** 核心拒绝派发或派发过程出错。 */
export class BridgeDispatchError extends Error {
  readonly _tag = "BridgeDispatchError";
  readonly cause?: unknown;

  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = "BridgeDispatchError";
    this.cause = cause;
  }
}

/** 没有可复用的原生 thread，扩展层当前不负责起线程。 */
export class BridgeThreadRequiredError extends Error {
  readonly _tag = "BridgeThreadRequiredError";

  constructor(message: string) {
    super(message);
    this.name = "BridgeThreadRequiredError";
  }
}

/** 视为终态的 run 状态（与核心 `OrchestrationV2RunStatus` 终态对齐）。 */
export const BRIDGE_TERMINAL_STATUSES = [
  "completed",
  "interrupted",
  "failed",
  "cancelled",
  "rolled_back",
] as const;

/**
 * 把一条核心回流事件归类为终态回执；非终态 / 不相关事件返回 `null`。
 * `run.output-submitted` 视为产出回执；`run.updated` 仅在终态状态时归类。
 */
export function classifyTerminalReceipt(event: BridgeStoredEvent): BridgeReceipt | null {
  const { type, threadId, payload } = event.event;
  if (type === "run.output-submitted") {
    return {
      threadId: threadId ?? "",
      runId: payload?.runId ?? null,
      status: "completed",
      output: payload?.output ?? null,
    };
  }
  if (type === "run.updated" && payload?.status !== undefined) {
    if (!(BRIDGE_TERMINAL_STATUSES as ReadonlyArray<string>).includes(payload.status)) {
      return null;
    }
    return {
      threadId: threadId ?? "",
      runId: payload.runId ?? null,
      status: payload.status,
      output: payload.output ?? null,
    };
  }
  return null;
}
