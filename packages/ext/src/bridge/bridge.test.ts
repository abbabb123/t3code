import { describe, expect, it } from "vite-plus/test";

import {
  BridgeDispatchError,
  BridgeThreadRequiredError,
  classifyTerminalReceipt,
  createOrchestratorBridge,
  type BridgeStoredEvent,
  type CoreDispatcher,
  type CoreEventSource,
} from "./index.ts";

function storedEvent(
  type: string,
  payload: { status?: string; runId?: string; output?: unknown },
  threadId = "thread_1",
  sequence = 1,
): BridgeStoredEvent {
  return { sequence, event: { type, threadId, payload } };
}

describe("core-bridge adapter", () => {
  it("wake dispatches the mapped command and returns the core ack", async () => {
    const calls: Array<{ threadId: string; text: string; commandId: string; messageId: string }> =
      [];
    const dispatcher: CoreDispatcher = {
      dispatch: async (input) => {
        calls.push(input);
        return { sequence: 7 };
      },
    };
    const bridge = createOrchestratorBridge({
      dispatcher,
      eventSource: { subscribe: () => () => {} },
    });

    const ack = await bridge.wake({
      botId: "bot_1",
      messageId: "msg_1",
      text: "fix the test",
      threadId: "thread_9",
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.threadId).toEqual("thread_9");
    expect(calls[0]?.text).toEqual("fix the test");
    expect(calls[0]?.commandId).toEqual("ext-cmd-msg_1");
    expect(calls[0]?.messageId).toEqual("ext-msg-msg_1");
    expect(ack).toEqual({
      threadId: "thread_9",
      commandId: "ext-cmd-msg_1",
      messageId: "ext-msg-msg_1",
      sequence: 7,
    });
  });

  it("wake without a reusable thread rejects before dispatching", async () => {
    let dispatched = false;
    const dispatcher: CoreDispatcher = {
      dispatch: async () => {
        dispatched = true;
        return { sequence: null };
      },
    };
    const bridge = createOrchestratorBridge({
      dispatcher,
      eventSource: { subscribe: () => () => {} },
    });

    await expect(
      bridge.wake({ botId: "bot_1", messageId: "msg_1", text: "hi", threadId: null }),
    ).rejects.toThrow(BridgeThreadRequiredError);
    expect(dispatched).toBe(false);
  });

  it("wake normalizes a dispatcher failure into BridgeDispatchError with cause", async () => {
    const cause = new Error("orchestrator rejected");
    const dispatcher: CoreDispatcher = {
      dispatch: async () => {
        throw cause;
      },
    };
    const bridge = createOrchestratorBridge({
      dispatcher,
      eventSource: { subscribe: () => () => {} },
    });

    const failure = await bridge
      .wake({ botId: "bot_1", messageId: "msg_1", text: "hi", threadId: "thread_1" })
      .catch((error) => error);

    expect(failure).toBeInstanceOf(BridgeDispatchError);
    expect((failure as BridgeDispatchError).cause).toBe(cause);
  });

  it("subscribeRunReceipts forwards terminal run events and ignores in-flight ones", async () => {
    const events = [
      storedEvent("run.updated", { status: "running", runId: "run_1" }),
      storedEvent("run.updated", { status: "completed", runId: "run_1" }),
      storedEvent("run.output-submitted", { runId: "run_1", output: "done" }),
      storedEvent("node.updated", { runId: "run_1" }),
    ];
    const receipts: Array<{ status: string; runId: string; output: unknown }> = [];
    const source: CoreEventSource = {
      subscribe: (_threadId, onEvent) => {
        for (const event of events) onEvent(event);
        return () => {};
      },
    };
    const bridge = createOrchestratorBridge({
      dispatcher: { dispatch: async () => ({ sequence: null }) },
      eventSource: source,
    });

    const unsubscribe = await bridge.subscribeRunReceipts("thread_1", (receipt) => {
      receipts.push({ status: receipt.status, runId: receipt.runId, output: receipt.output });
    });

    expect(receipts).toEqual([
      { status: "completed", runId: "run_1", output: null },
      { status: "completed", runId: "run_1", output: "done" },
    ]);
    expect(typeof unsubscribe).toEqual("function");
  });

  it("unsubscribe releases the event source and stops further receipt delivery", async () => {
    let stopCalls = 0;
    let listener: ((event: BridgeStoredEvent) => void) | undefined;
    const receipts: Array<{ runId: string | null; status: string }> = [];
    const source: CoreEventSource = {
      subscribe: (_threadId, onEvent) => {
        listener = onEvent;
        return () => {
          stopCalls += 1;
          listener = undefined;
        };
      },
    };
    const bridge = createOrchestratorBridge({
      dispatcher: { dispatch: async () => ({ sequence: 1 }) },
      eventSource: source,
    });

    const unsubscribe = await bridge.subscribeRunReceipts("thread_1", (receipt) => {
      receipts.push({ runId: receipt.runId, status: receipt.status });
    });
    listener?.(storedEvent("run.updated", { status: "completed", runId: "run_a" }));
    expect(receipts).toEqual([{ runId: "run_a", status: "completed" }]);

    unsubscribe();
    expect(stopCalls).toEqual(1);
    expect(listener).toBeUndefined();
    listener?.(storedEvent("run.updated", { status: "completed", runId: "run_b" }));
    expect(receipts).toHaveLength(1);
  });

  it("accepts an async event source subscription and awaits it before returning stop", async () => {
    let stopCalls = 0;
    let listener: ((event: BridgeStoredEvent) => void) | undefined;
    const receipts: Array<string> = [];
    const source: CoreEventSource = {
      subscribe: async (_threadId, onEvent) => {
        await Promise.resolve();
        listener = onEvent;
        return () => {
          stopCalls += 1;
        };
      },
    };
    const bridge = createOrchestratorBridge({
      dispatcher: { dispatch: async () => ({ sequence: 1 }) },
      eventSource: source,
    });

    const unsubscribe = await bridge.subscribeRunReceipts("thread_1", (receipt) => {
      receipts.push(receipt.status);
    });
    listener?.(storedEvent("run.updated", { status: "failed", runId: "run_c" }));
    unsubscribe();
    expect(receipts).toEqual(["failed"]);
    expect(stopCalls).toEqual(1);
  });

  it("classifies terminal statuses and output submission, drops other events", () => {
    expect(
      classifyTerminalReceipt(storedEvent("run.updated", { status: "failed", runId: "run_2" }))
        ?.status,
    ).toEqual("failed");
    expect(classifyTerminalReceipt(storedEvent("run.updated", { status: "queued" }))).toBeNull();
    expect(classifyTerminalReceipt(storedEvent("run.created", { runId: "run_2" }))).toBeNull();
    expect(
      classifyTerminalReceipt(storedEvent("run.output-submitted", { output: "ok" }))?.output,
    ).toEqual("ok");
  });
});
