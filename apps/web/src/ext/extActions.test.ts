/**
 * ext · 写操作参数组装与唤醒判定单测（node 环境）。
 * 全部为真实组件代码导出的纯函数：不替代服务层校验，只覆盖 Web 边界的参数归一与前置守卫。
 */

import { describe, expect, it } from "vite-plus/test";

import {
  buildWorktreeCreateParams,
  buildWorktreeUpdateParams,
  type WorktreeFormInput,
} from "./WorktreeSection";
import { evaluateWakeMessage } from "./BotSection";
import type { ExtBotMessageRecord, ExtWorktreeRecord } from "./types";

const ISO = "2026-12-21T10:00:00.000Z";

const BLANK_FORM: WorktreeFormInput = { path: "", label: "", owner: "", parentId: "" };

describe("worktree.create 参数组装", () => {
  it("仅填路径时只下发 path，可选字段留空不下发", () => {
    const params = buildWorktreeCreateParams({ ...BLANK_FORM, path: "/repo/app" });
    expect(params).toEqual({ path: "/repo/app" });
  });

  it("填写可选字段时下发 label / owner / parentId", () => {
    const params = buildWorktreeCreateParams({
      path: "  /repo/app  ",
      label: "  Apollo  ",
      owner: "jan",
      parentId: "wt_parent",
    });
    expect(params).toEqual({
      path: "/repo/app",
      label: "Apollo",
      owner: "jan",
      parentId: "wt_parent",
    });
  });
});

describe("worktree.update 参数组装", () => {
  const record: ExtWorktreeRecord = {
    id: "wt_a",
    path: "/repo/a",
    label: "Apollo",
    projectId: null,
    parentId: "wt_parent",
    owner: "jan",
    protected: false,
    createdAt: ISO,
  };

  it("按 path 定位；标签未变不下发，清空可选字段显式置 null", () => {
    const params = buildWorktreeUpdateParams(record, {
      path: "/repo/a",
      label: "Apollo",
      owner: "",
      parentId: "",
    });
    expect(params).toEqual({ path: "/repo/a", owner: null, parentId: null });
  });

  it("标签改动与可选字段填写时一并下发", () => {
    const params = buildWorktreeUpdateParams(record, {
      path: "/repo/a",
      label: "Belle",
      owner: "rui",
      parentId: "wt_parent2",
    });
    expect(params).toEqual({
      path: "/repo/a",
      label: "Belle",
      owner: "rui",
      parentId: "wt_parent2",
    });
  });
});

function wakeMessage(overrides: Partial<ExtBotMessageRecord>): ExtBotMessageRecord {
  return {
    id: "msg_1",
    botId: "bot_1",
    direction: "inbound",
    kind: "dispatch",
    status: "pending",
    text: "开工",
    replyToId: null,
    threadId: "thread-1",
    wakeupState: "queued",
    receiptAt: null,
    createdAt: ISO,
    updatedAt: ISO,
    ...overrides,
  };
}

describe("bot.message.wake 前置判定", () => {
  it("入站 + pending + queued 且 threadId 齐备时放行", () => {
    expect(evaluateWakeMessage(wakeMessage({}))).toEqual({ ok: true, reason: "唤醒该消息" });
  });

  it("缺少消息 ID 时拒绝并提示", () => {
    expect(evaluateWakeMessage(wakeMessage({ id: "" }))).toMatchObject({ ok: false });
  });

  it("缺少 threadId 时拒绝并提示会话线索", () => {
    const result = evaluateWakeMessage(wakeMessage({ threadId: null }));
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("threadId");
  });

  it("非入站 / 非 pending / 非 queued 时拒绝", () => {
    expect(evaluateWakeMessage(wakeMessage({ direction: "outbound" }))).toMatchObject({
      ok: false,
    });
    expect(evaluateWakeMessage(wakeMessage({ status: "replied" }))).toMatchObject({ ok: false });
    expect(evaluateWakeMessage(wakeMessage({ wakeupState: "waking" }))).toMatchObject({
      ok: false,
    });
  });
});
