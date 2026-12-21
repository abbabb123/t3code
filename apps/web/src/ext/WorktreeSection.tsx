/**
 * ext · 工作区分区：worktree 列表 + 保护位开关 + 删除确认层。
 * 契约（DESIGN.md 第 5 节）：受保护条目删除禁用并显示原因；未保护删除弹确认层，取消 / Esc 不执行；
 * 保护位失败回弹并同屏报错；删除失败保留弹层与原条目。
 */

import { useState } from "react";
import { FolderGit2, Lock, Trash2 } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { Switch } from "~/components/ui/switch";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "~/components/ui/alert-dialog";

import type { ExtTransport } from "./rpc";
import { useExtAction, useExtList } from "./resource";
import { ExtErrorBanner, SectionPanel, SectionRow } from "./SectionPanel";
import type { ExtWorktreeRecord } from "./types";

export function WorktreeSection({ transport }: { readonly transport: ExtTransport }) {
  const list = useExtList<ExtWorktreeRecord>(transport, "worktree.list");
  const action = useExtAction(transport);
  const [confirmTarget, setConfirmTarget] = useState<ExtWorktreeRecord | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);

  const toggleProtect = async (record: ExtWorktreeRecord, next: boolean) => {
    try {
      await action.run(record.path, "worktree.protect", { path: record.path, protected: next }, () => {
        list.reload();
      });
    } catch {
      // 失败不刷新：开关仍按旧记录渲染，自动回弹；条目外错误条由 action.error 呈现。
    }
  };

  const requestRemove = (record: ExtWorktreeRecord) => {
    setDialogError(null);
    setConfirmTarget(record);
  };

  const confirmRemove = async () => {
    if (!confirmTarget) return;
    try {
      await action.run(confirmTarget.path, "worktree.remove", { path: confirmTarget.path }, () => {
        setConfirmTarget(null);
        list.reload();
      });
    } catch (cause) {
      setDialogError(cause instanceof Error ? cause.message : "删除失败");
    }
  };

  return (
    <SectionPanel
      title="工作区"
      icon={<FolderGit2 className="size-4" />}
      status={list.status}
      error={list.error ?? action.error}
      onRetry={list.reload}
      emptyTitle="还没有登记的工作区"
      emptyDescription="经扩展 RPC 登记的 worktree 会显示在这里"
    >
      {list.items.map((record) => {
        const pending = action.pendingKey === record.path;
        return (
          <SectionRow key={record.id}>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 truncate text-sm font-medium">
                {record.protected ? <Lock className="size-3 shrink-0 text-muted-foreground" /> : null}
                <span className="truncate">{record.label}</span>
              </div>
              <div className="truncate text-xs text-muted-foreground">{record.path}</div>
            </div>
            <Switch
              size="sm"
              checked={record.protected}
              disabled={pending}
              onCheckedChange={(next) => void toggleProtect(record, next)}
              aria-label={`保护 ${record.label}`}
              aria-checked={record.protected}
            />
            <Button
              variant="ghost"
              size="icon-sm"
              disabled={record.protected || pending}
              onClick={() => requestRemove(record)}
              title={record.protected ? "受保护的工作区不可删除" : "删除工作区"}
              aria-label={`删除 ${record.label}`}
            >
              {pending ? <Spinner size="sm" /> : <Trash2 className="size-3.5" />}
            </Button>
          </SectionRow>
        );
      })}

      <AlertDialog
        open={confirmTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            setConfirmTarget(null);
            setDialogError(null);
          }
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>删除工作区？</AlertDialogTitle>
            <AlertDialogDescription>
              {confirmTarget ? `将删除登记记录「${confirmTarget.label}」（${confirmTarget.path}）。此操作不可撤销。` : null}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {dialogError ? <ExtErrorBanner message={dialogError} /> : null}
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>取消</AlertDialogClose>
            <Button
              variant="destructive"
              disabled={action.pendingKey !== null}
              onClick={() => void confirmRemove()}
            >
              {action.pendingKey !== null ? <Spinner size="sm" /> : <Trash2 className="size-3.5" />}
              删除
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </SectionPanel>
  );
}
