/**
 * ext · thread 页标记：Bot / 工作区徽标。不新增顶级路由，只在既有 thread 页渲染标记。
 * Bot 标记经既有 RPC（bot.list + bot.message.list）按 threadId 匹配；工作区标记由调用方按
 * 原生 thread.worktreePath 传入（ext 侧无 thread→worktree 映射方法）。
 */

import { useEffect, useState } from "react";
import { Bot, FolderGit2 } from "lucide-react";

import { Badge } from "~/components/ui/badge";

import { invokeExtRpc, type ExtTransport } from "./rpc";
import type { ExtBotMessageRecord, ExtBotRecord } from "./types";

function asArray<T>(value: unknown): ReadonlyArray<T> {
  return Array.isArray(value) ? (value as ReadonlyArray<T>) : [];
}

export function ExtThreadBadges({
  botName,
  worktreeLabel,
}: {
  readonly botName?: string | null;
  readonly worktreeLabel?: string | null;
}) {
  if (!botName && !worktreeLabel) return null;
  return (
    <div data-ext-thread-badges="" className="flex items-center gap-1.5">
      {botName ? (
        <Badge size="sm" variant="info">
          <Bot className="size-3" />
          {botName}
        </Badge>
      ) : null}
      {worktreeLabel ? (
        <Badge size="sm" variant="outline">
          <FolderGit2 className="size-3" />
          {worktreeLabel}
        </Badge>
      ) : null}
    </div>
  );
}

/** 按 threadId 匹配关联 Bot 的名称；无关联或失败返回 null。 */
export function useExtThreadBotName(
  transport: ExtTransport,
  threadId: string | null,
): string | null {
  const [botName, setBotName] = useState<string | null>(null);

  useEffect(() => {
    if (!threadId) {
      setBotName(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const bots = asArray<ExtBotRecord>(await invokeExtRpc(transport, "bot.list"));
        for (const bot of bots) {
          const messages = asArray<ExtBotMessageRecord>(
            await invokeExtRpc(transport, "bot.message.list", { botId: bot.id }),
          );
          if (messages.some((message) => message.threadId === threadId)) {
            if (!cancelled) setBotName(bot.name);
            return;
          }
        }
        if (!cancelled) setBotName(null);
      } catch {
        if (!cancelled) setBotName(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [transport, threadId]);

  return botName;
}
