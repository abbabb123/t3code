/**
 * ext · core-bridge 真实适配：把注入的核心派发器 / 事件源接成 `BotCoreBridge`。
 *
 * 本文件不直接引用核心模块；核心服务对象由接线层（`apps/server/src/ext`）注入，
 * 适配层只做命令映射、错误归一与终态事件归类。
 */
import {
  BridgeDispatchError,
  BridgeThreadRequiredError,
  classifyTerminalReceipt,
  type BotCoreBridge,
  type CoreDispatcher,
  type CoreEventSource,
  type BridgeReceipt,
  type BridgeWakeAck,
  type BridgeWakeInput,
} from "./types.ts";

export interface OrchestratorBridgeDeps {
  readonly dispatcher: CoreDispatcher;
  readonly eventSource: CoreEventSource;
  /** 命令 id 分配；缺省由消息 id 派生确定性标识。 */
  readonly allocateCommandId?: (messageId: string) => string;
  /** 消息 id 分配；缺省由消息 id 派生确定性标识。 */
  readonly allocateMessageId?: (messageId: string) => string;
  readonly readRunReplyText?: (
    threadId: string,
    runId: string | null,
  ) => Promise<string | undefined>;
}

function requireThread(threadId: string | null): string {
  const trimmed = threadId?.trim() ?? "";
  if (trimmed.length === 0) {
    throw new BridgeThreadRequiredError("bot message has no native thread to wake");
  }
  return trimmed;
}

/**
 * 构造真实核心桥接。`wake` 经注入派发器向核心派一条 `message.dispatch`；
 * `subscribeRunReceipts` 订阅核心事件流，终态事件经归类后回调业务侧写回执。
 */
export function createOrchestratorBridge(deps: OrchestratorBridgeDeps): BotCoreBridge {
  const allocateCommandId =
    deps.allocateCommandId ?? ((messageId) => `ext-cmd-${messageId}`);
  const allocateMessageId =
    deps.allocateMessageId ?? ((messageId) => `ext-msg-${messageId}`);

  const wake = async (input: BridgeWakeInput): Promise<BridgeWakeAck> => {
    const threadId = requireThread(input.threadId);
    const commandId = allocateCommandId(input.messageId);
    const messageId = allocateMessageId(input.messageId);
    let sequence: number | null = null;
    try {
      const ack = await deps.dispatcher.dispatch({
        threadId,
        text: input.text,
        commandId,
        messageId,
      });
      sequence = ack.sequence;
    } catch (cause) {
      throw new BridgeDispatchError(`core dispatch failed for ${input.messageId}`, cause);
    }
    return { threadId, commandId, messageId, sequence };
  };

  const subscribeRunReceipts = async (
    threadId: string,
    onTerminal: (receipt: BridgeReceipt) => void,
  ): Promise<() => void> => {
    return await deps.eventSource.subscribe(threadId, (event) => {
      const receipt = classifyTerminalReceipt(event);
      if (receipt !== null) onTerminal(receipt);
    });
  };

  return {
    wake,
    subscribeRunReceipts,
    ...(deps.readRunReplyText === undefined ? {} : { readRunReplyText: deps.readRunReplyText }),
  };
}

export type { BridgeWakeInput, BridgeWakeAck, BridgeReceipt };
