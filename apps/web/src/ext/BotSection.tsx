/**
 * ext · Bot 分区：Bot 列表（派发 / 信箱唤醒最小入口）+ 审批队列（通过 / 拒绝 / 撤回）。
 * 契约：审批条目状态即时更新；失败同屏报错并保留原状态；派发 / 唤醒失败保留输入与原条目。
 */

import { useState } from "react";
import {
  AlarmClockIcon,
  BanIcon,
  Bot,
  Inbox,
  SendHorizonal,
  ShieldCheck,
  Undo2,
} from "lucide-react";

import { Button } from "~/components/ui/button";
import { Skeleton } from "~/components/ui/skeleton";
import { Spinner } from "~/components/ui/spinner";
import { Textarea } from "~/components/ui/textarea";

import type { ExtTransport } from "./rpc";
import { useExtAction, useExtList } from "./resource";
import { ExtErrorBanner, SectionPanel, SectionRow } from "./SectionPanel";
import { ExtStatusBadge, type ExtTone } from "./StatusBadge";
import type {
  ExtApprovalRecord,
  ExtApprovalStatus,
  ExtBotMessageRecord,
  ExtBotOpType,
  ExtBotRecord,
} from "./types";

const OP_TYPE_LABEL: Record<ExtBotOpType, string> = {
  merge: "合并",
  close: "关闭",
  comment: "评论",
  delete_branch: "删分支",
  delete_file: "删文件",
  clean_worktree: "清工作区",
};

const APPROVAL_STATUS_META: Record<ExtApprovalStatus, { tone: ExtTone; label: string }> = {
  pending: { tone: "info", label: "待审批" },
  approved: { tone: "success", label: "已通过" },
  rejected: { tone: "danger", label: "已拒绝" },
  withdrawn: { tone: "muted", label: "已撤回" },
};

function BotComposer({
  transport,
  botId,
  onClose,
}: {
  readonly transport: ExtTransport;
  readonly botId: string;
  readonly onClose: () => void;
}) {
  const action = useExtAction(transport);
  const [text, setText] = useState("");
  const trimmed = text.trim();
  const pending = action.pendingKey !== null;

  const send = async () => {
    if (!trimmed || pending) return;
    try {
      await action.run(botId, "bot.message.dispatch", { botId, text: trimmed }, onClose);
    } catch {
      // 失败保留输入与 composer，错误条由 action.error 呈现。
    }
  };

  return (
    <div className="flex flex-col gap-2 rounded-(--control-radius) border border-input/40 bg-muted/30 p-2">
      <Textarea
        autoFocus
        rows={3}
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder="派发消息给 Bot"
        aria-label="派发消息内容"
      />
      {action.error ? <ExtErrorBanner message={action.error} /> : null}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onClose}>
          取消
        </Button>
        <Button size="sm" disabled={trimmed.length === 0 || pending} onClick={() => void send()}>
          {pending ? <Spinner size="sm" /> : <SendHorizonal className="size-3.5" />}
          发送
        </Button>
      </div>
    </div>
  );
}

/**
 * 唤醒前置判定（与服务端 requireWakeableMessage 对齐）：纯函数，可单测。
 * 入站 + pending + queued 且消息 ID / threadId 齐备才放行；否则给出同屏提示。
 */
export function evaluateWakeMessage(message: ExtBotMessageRecord): {
  readonly ok: boolean;
  readonly reason: string;
} {
  if (message.id.trim().length === 0) {
    return { ok: false, reason: "缺少消息 ID，无法唤醒" };
  }
  if (message.threadId === null || message.threadId.trim().length === 0) {
    return { ok: false, reason: "缺少会话线索（threadId），无法唤醒" };
  }
  if (
    message.direction !== "inbound" ||
    message.status !== "pending" ||
    message.wakeupState !== "queued"
  ) {
    return { ok: false, reason: "当前状态不可唤醒" };
  }
  return { ok: true, reason: "唤醒该消息" };
}

function MessageRow({
  transport,
  botId,
  message,
  onChanged,
}: {
  readonly transport: ExtTransport;
  readonly botId: string;
  readonly message: ExtBotMessageRecord;
  readonly onChanged: () => void;
}) {
  const action = useExtAction(transport);
  const pending = action.pendingKey === message.id;
  const wakeCheck = evaluateWakeMessage(message);
  const wakeDisabled = !wakeCheck.ok || pending;

  const wake = async () => {
    if (wakeDisabled) return;
    try {
      await action.run(message.id, "bot.message.wake", { botId, messageId: message.id }, onChanged);
    } catch {
      // 失败保留原条目与状态；错误条由 action.error 在条目内呈现。
    }
  };

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-start gap-2 rounded-(--control-radius) border border-input/40 px-2 py-1.5 text-xs">
        <span className="shrink-0 text-muted-foreground">
          {message.direction === "inbound" ? "收" : "发"}
        </span>
        <span className="min-w-0 flex-1 break-words">{message.text}</span>
        <span className="shrink-0 text-muted-foreground">{message.status}</span>
        <Button
          variant="ghost"
          size="icon-sm"
          disabled={wakeDisabled}
          title={wakeCheck.reason}
          aria-label={`唤醒消息 ${message.id}`}
          onClick={() => void wake()}
        >
          {pending ? <Spinner size="sm" /> : <AlarmClockIcon className="size-3.5" />}
        </Button>
      </div>
      {action.error ? <ExtErrorBanner message={action.error} /> : null}
    </div>
  );
}

function BotMailbox({
  transport,
  botId,
}: {
  readonly transport: ExtTransport;
  readonly botId: string;
}) {
  const messages = useExtList<ExtBotMessageRecord>(transport, "bot.message.list", { botId }, [
    botId,
  ]);

  if (messages.isLoading && messages.items.length === 0) {
    return <Skeleton className="h-9 w-full rounded-(--control-radius)" />;
  }
  if (messages.status === "empty") {
    return <div className="px-1 text-xs text-muted-foreground">信箱为空</div>;
  }
  return (
    <div className="flex flex-col gap-1">
      {messages.items.map((message) => (
        <MessageRow
          key={message.id}
          transport={transport}
          botId={botId}
          message={message}
          onChanged={messages.reload}
        />
      ))}
    </div>
  );
}

function ApprovalRow({
  transport,
  approval,
  onChanged,
}: {
  readonly transport: ExtTransport;
  readonly approval: ExtApprovalRecord;
  readonly onChanged: () => void;
}) {
  const action = useExtAction(transport);
  const meta = APPROVAL_STATUS_META[approval.status];
  const pending = approval.status === "pending";
  const pendingAction = action.pendingKey === approval.id;

  const decide = async (
    method: "bot.approval.approve" | "bot.approval.reject" | "bot.approval.withdraw",
  ) => {
    try {
      await action.run(approval.id, method, { id: approval.id }, onChanged);
    } catch {
      // 失败保留原状态，错误条由 action.error 在条目内呈现。
    }
  };

  return (
    <SectionRow>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 truncate text-sm font-medium">
          <span>{OP_TYPE_LABEL[approval.opType] ?? approval.opType}</span>
          <ExtStatusBadge tone={meta.tone} label={meta.label} />
        </div>
        <div className="truncate text-xs text-muted-foreground">{approval.target}</div>
        {action.error ? <ExtErrorBanner message={action.error} /> : null}
      </div>
      {pending ? (
        <div className="flex shrink-0 gap-1">
          <Button
            variant="default"
            size="icon-sm"
            disabled={pendingAction}
            title="通过"
            aria-label="通过审批"
            onClick={() => void decide("bot.approval.approve")}
          >
            {pendingAction ? <Spinner size="sm" /> : <ShieldCheck className="size-3.5" />}
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            disabled={pendingAction}
            title="拒绝"
            aria-label="拒绝审批"
            onClick={() => void decide("bot.approval.reject")}
          >
            <BanIcon className="size-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            disabled={pendingAction}
            title="撤回"
            aria-label="撤回审批"
            onClick={() => void decide("bot.approval.withdraw")}
          >
            <Undo2 className="size-3.5" />
          </Button>
        </div>
      ) : null}
    </SectionRow>
  );
}

export function BotSection({ transport }: { readonly transport: ExtTransport }) {
  const bots = useExtList<ExtBotRecord>(transport, "bot.list");
  const approvals = useExtList<ExtApprovalRecord>(transport, "bot.approval.list");
  const [composerFor, setComposerFor] = useState<string | null>(null);
  const [mailboxFor, setMailboxFor] = useState<string | null>(null);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <SectionPanel
        title="Bot"
        icon={<Bot className="size-4" />}
        status={bots.status}
        error={bots.error}
        onRetry={bots.reload}
        emptyTitle="还没有 Bot"
        emptyDescription="登记的 Bot 会显示在这里"
      >
        {bots.items.map((bot) => (
          <div key={bot.id} className="flex flex-col gap-1.5">
            <SectionRow>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{bot.name}</div>
                <div className="truncate text-xs text-muted-foreground">
                  {bot.role ?? "无角色"}
                  {bot.model ? ` · ${bot.model}` : ""}
                </div>
              </div>
              <Button
                variant="ghost"
                size="icon-sm"
                title="派发消息"
                aria-label={`给 ${bot.name} 派发消息`}
                onClick={() => {
                  setComposerFor((current) => (current === bot.id ? null : bot.id));
                  setMailboxFor(null);
                }}
              >
                <SendHorizonal className="size-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                title="查看信箱"
                aria-label={`查看 ${bot.name} 信箱`}
                onClick={() => {
                  setMailboxFor((current) => (current === bot.id ? null : bot.id));
                  setComposerFor(null);
                }}
              >
                <Inbox className="size-3.5" />
              </Button>
            </SectionRow>
            {composerFor === bot.id ? (
              <BotComposer
                transport={transport}
                botId={bot.id}
                onClose={() => setComposerFor(null)}
              />
            ) : null}
            {mailboxFor === bot.id ? <BotMailbox transport={transport} botId={bot.id} /> : null}
          </div>
        ))}
      </SectionPanel>

      <SectionPanel
        title="审批队列"
        icon={<ShieldCheck className="size-4" />}
        status={approvals.status}
        error={approvals.error}
        onRetry={approvals.reload}
        emptyTitle="没有待审批的写操作"
        emptyDescription="Bot 的破坏性写操作会先进入这里等待审批"
      >
        {approvals.items.map((approval) => (
          <ApprovalRow
            key={approval.id}
            transport={transport}
            approval={approval}
            onChanged={approvals.reload}
          />
        ))}
      </SectionPanel>
    </div>
  );
}
