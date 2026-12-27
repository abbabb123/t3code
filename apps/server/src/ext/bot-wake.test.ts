import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";

import {
  BridgeDispatchError,
  createOrchestratorBridge,
  type BotCoreBridge,
  type BridgeReceipt,
  type BridgeStoredEvent,
  type CoreEventSource,
} from "../../../../packages/ext/src/bridge/index.ts";
import {
  createBot,
  dispatchToBot,
  listBotMessageRecords,
} from "../../../../packages/ext/src/service/bot.ts";
import { callService } from "./server.ts";

function setup() {
  const stateDir = mkdtempSync(join(tmpdir(), "t3-ext-wake-"));
  const bot = createBot(stateDir, { name: "Worker" });
  const message = dispatchToBot(stateDir, bot.id, { text: "hello", threadId: "thread_1" });
  return {
    stateDir,
    bot,
    message,
    cleanup: () => rmSync(stateDir, { recursive: true, force: true }),
  };
}

async function waitFor(predicate: () => boolean, timeoutMs = 1_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error("timed out waiting for wake receipt write-back");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

describe("bot.message.wake service flow", () => {
  it("subscribes before dispatch and unsubscribes after writing the terminal receipt", async () => {
    const { stateDir, bot, message, cleanup } = setup();
    try {
      const order: string[] = [];
      let stopCalls = 0;
      let onTerminal: ((receipt: BridgeReceipt) => void) | undefined;
      const bridge: BotCoreBridge = {
        subscribeRunReceipts: async (threadId, callback) => {
          order.push(`subscribe:${threadId}`);
          onTerminal = callback;
          return () => {
            stopCalls += 1;
            onTerminal = undefined;
          };
        },
        wake: async (input) => {
          order.push(`wake:${input.threadId}:${input.text}`);
          onTerminal?.({
            threadId: input.threadId ?? "",
            runId: "run_1",
            status: "completed",
            output: "fallback",
          });
          return {
            threadId: input.threadId ?? "",
            commandId: "cmd_1",
            messageId: "msg_1",
            sequence: 1,
          };
        },
        readRunReplyText: async () => "assistant reply",
      };

      const result = (await callService(
        "bot.message.wake",
        stateDir,
        { botId: bot.id, messageId: message.id },
        bridge,
      )) as { wakeupState?: string };
      expect(result.wakeupState).toEqual("waking");
      await waitFor(() => stopCalls === 1);

      const messages = listBotMessageRecords(stateDir, bot.id);
      const reply = messages.find(
        (entry) =>
          entry.direction === "outbound" &&
          entry.kind === "reply" &&
          entry.replyToId === message.id,
      );
      expect(reply?.text).toEqual("assistant reply");
      expect(stopCalls).toEqual(1);
      expect(order).toEqual(["subscribe:thread_1", "wake:thread_1:hello"]);
    } finally {
      cleanup();
    }
  });

  it("stopping a subscription interrupts the Effect PubSub stream and releases its subscriber", async () => {
    const pubsub = await Effect.runPromise(PubSub.unbounded<BridgeStoredEvent>());
    // Effect PubSub keeps active subscriptions in a map; scope finalizers delete from it.
    const subscriberCount = () =>
      (pubsub as unknown as { subscribers: Map<unknown, unknown> }).subscribers.size;
    expect(subscriberCount()).toBe(0);

    const received: string[] = [];
    const source: CoreEventSource = {
      subscribe: async (_threadId, onEvent) => {
        // Same mechanism as core EventSinkV2.stream: scoped PubSub.subscribe + Stream.fromSubscription.
        const fiber = Effect.runFork(
          Stream.runForEach(
            Stream.unwrap(
              Effect.gen(function* () {
                const subscription = yield* PubSub.subscribe(pubsub);
                return Stream.fromSubscription(subscription);
              }),
            ),
            (event) => Effect.sync(() => onEvent(event)),
          ),
        );
        for (let i = 0; i < 50 && subscriberCount() === 0; i += 1) {
          await new Promise((resolve) => setTimeout(resolve, 1));
        }
        expect(subscriberCount()).toBe(1);
        return async () => {
          await Effect.runPromise(Fiber.interrupt(fiber));
        };
      },
    };
    const bridge = createOrchestratorBridge({
      dispatcher: { dispatch: async () => ({ sequence: 1 }) },
      eventSource: source,
    });

    const unsubscribe = await bridge.subscribeRunReceipts("thread_1", (receipt) => {
      received.push(receipt.status);
    });
    await Effect.runPromise(
      PubSub.publish(pubsub, {
        sequence: 1,
        event: {
          type: "run.updated",
          threadId: "thread_1",
          payload: { status: "completed", runId: "run_live" },
        },
      }),
    );
    for (let i = 0; i < 50 && received.length === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    expect(received).toEqual(["completed"]);

    await unsubscribe();
    expect(subscriberCount()).toBe(0);
    await Effect.runPromise(
      PubSub.publish(pubsub, {
        sequence: 2,
        event: {
          type: "run.updated",
          threadId: "thread_1",
          payload: { status: "failed", runId: "run_after_stop" },
        },
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(received).toEqual(["completed"]);
  });

  it("unsubscribes when dispatch fails and does not write a reply", async () => {
    const { stateDir, bot, message, cleanup } = setup();
    try {
      let stopCalls = 0;
      const bridge: BotCoreBridge = {
        subscribeRunReceipts: async () => () => {
          stopCalls += 1;
        },
        wake: async () => {
          throw new BridgeDispatchError("core rejected dispatch");
        },
      };

      await expect(
        callService("bot.message.wake", stateDir, { botId: bot.id, messageId: message.id }, bridge),
      ).rejects.toThrow("core rejected dispatch");
      expect(stopCalls).toEqual(1);
      expect(listBotMessageRecords(stateDir, bot.id)).toHaveLength(1);
    } finally {
      cleanup();
    }
  });
});
