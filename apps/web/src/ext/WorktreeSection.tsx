/**
 * ext · 工作区分区：worktree 列表 + 新建 / 编辑入口 + 保护位开关 + 删除确认层。
 * 契约（DESIGN.md 第 5 节）：受保护条目删除禁用并显示原因；未保护删除弹确认层，取消 / Esc 不执行；
 * 保护位失败回弹并同屏报错；删除失败保留弹层与原条目；新建 / 编辑失败保留输入并同屏报错。
 * 复用既有 RPC：worktree.list / worktree.create / worktree.update / worktree.protect / worktree.remove。
 */

import { useState } from "react";
import { FolderGit2, Lock, Pencil, Plus, Trash2 } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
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

/** 表单本地态（原始字符串，空串表示未填写；提交时归一）。 */
export interface WorktreeFormInput {
  readonly path: string;
  readonly label: string;
  readonly owner: string;
  readonly parentId: string;
}

const EMPTY_FORM: WorktreeFormInput = { path: "", label: "", owner: "", parentId: "" };

function optionalNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

/** 组装 worktree.create 参数：可选字段留空则不下发（服务端缺省 null）。纯函数，可单测。 */
export function buildWorktreeCreateParams(input: WorktreeFormInput): Record<string, unknown> {
  const params: Record<string, unknown> = { path: input.path.trim() };
  const label = input.label.trim();
  if (label.length > 0) params.label = label;
  const owner = optionalNull(input.owner);
  if (owner !== null) params.owner = owner;
  const parentId = optionalNull(input.parentId);
  if (parentId !== null) params.parentId = parentId;
  return params;
}

/** 组装 worktree.update 参数：按 path 定位；空串可选字段显式置 null 清空。纯函数，可单测。 */
export function buildWorktreeUpdateParams(
  record: ExtWorktreeRecord,
  input: WorktreeFormInput,
): Record<string, unknown> {
  const params: Record<string, unknown> = { path: record.path };
  const label = input.label.trim();
  if (label !== record.label) params.label = label;
  params.owner = optionalNull(input.owner);
  params.parentId = optionalNull(input.parentId);
  return params;
}

type EditorState = { mode: "create" } | { mode: "edit"; record: ExtWorktreeRecord };

function formFromRecord(record: ExtWorktreeRecord): WorktreeFormInput {
  return {
    path: record.path,
    label: record.label,
    owner: record.owner ?? "",
    parentId: record.parentId ?? "",
  };
}

export function WorktreeSection({ transport }: { readonly transport: ExtTransport }) {
  const list = useExtList<ExtWorktreeRecord>(transport, "worktree.list");
  const action = useExtAction(transport);
  const [confirmTarget, setConfirmTarget] = useState<ExtWorktreeRecord | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);

  const [editor, setEditor] = useState<EditorState | null>(null);
  const [form, setForm] = useState<WorktreeFormInput>(EMPTY_FORM);
  const [editorError, setEditorError] = useState<string | null>(null);

  const toggleProtect = async (record: ExtWorktreeRecord, next: boolean) => {
    try {
      await action.run(
        record.path,
        "worktree.protect",
        { path: record.path, protected: next },
        () => {
          list.reload();
        },
      );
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

  const openCreate = () => {
    setEditorError(null);
    setForm(EMPTY_FORM);
    setEditor({ mode: "create" });
  };

  const openEdit = (record: ExtWorktreeRecord) => {
    setEditorError(null);
    setForm(formFromRecord(record));
    setEditor({ mode: "edit", record });
  };

  const closeEditor = () => {
    setEditor(null);
    setForm(EMPTY_FORM);
    setEditorError(null);
  };

  const setField = (key: keyof WorktreeFormInput, value: string) => {
    setForm((current) => ({ ...current, [key]: value }));
  };

  const submitEditor = async () => {
    if (!editor) return;
    if (form.path.trim().length === 0) {
      setEditorError("路径不能为空");
      return;
    }
    try {
      if (editor.mode === "edit") {
        await action.run(
          editor.record.path,
          "worktree.update",
          buildWorktreeUpdateParams(editor.record, form),
          () => {
            closeEditor();
            list.reload();
          },
        );
      } else {
        await action.run(
          form.path.trim(),
          "worktree.create",
          buildWorktreeCreateParams(form),
          () => {
            closeEditor();
            list.reload();
          },
        );
      }
    } catch (cause) {
      // 失败保留弹层与已填输入，错误条在弹层内呈现；不刷新列表。
      setEditorError(cause instanceof Error ? cause.message : "保存失败");
    }
  };

  const editorPending = action.pendingKey !== null;

  return (
    <SectionPanel
      title="工作区"
      icon={<FolderGit2 className="size-4" />}
      status={list.status}
      error={list.error ?? action.error}
      onRetry={list.reload}
      emptyTitle="还没有登记的工作区"
      emptyDescription="经扩展 RPC 登记的 worktree 会显示在这里"
      actions={
        <Button variant="outline" size="sm" onClick={openCreate} aria-label="新建工作区">
          <Plus className="size-3.5" />
          新建
        </Button>
      }
    >
      {list.items.map((record) => {
        const pending = action.pendingKey === record.path;
        return (
          <SectionRow key={record.id}>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 truncate text-sm font-medium">
                {record.protected ? (
                  <Lock className="size-3 shrink-0 text-muted-foreground" />
                ) : null}
                <span className="truncate">{record.label}</span>
              </div>
              <div className="truncate text-xs text-muted-foreground">{record.path}</div>
            </div>
            <Button
              variant="ghost"
              size="icon-sm"
              disabled={pending}
              onClick={() => openEdit(record)}
              title="编辑工作区"
              aria-label={`编辑 ${record.label}`}
            >
              <Pencil className="size-3.5" />
            </Button>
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
              {confirmTarget
                ? `将删除登记记录「${confirmTarget.label}」（${confirmTarget.path}）。此操作不可撤销。`
                : null}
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

      <AlertDialog
        open={editor !== null}
        onOpenChange={(open) => {
          if (!open) closeEditor();
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {editor?.mode === "edit" ? "编辑工作区" : "新建工作区"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {editor?.mode === "edit"
                ? "按路径定位既有工作区，仅更新提交的字段。"
                : "登记一条新的工作区记录；路径必填，其余可留空。"}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="flex flex-col gap-2 py-1">
            <div className="flex flex-col gap-1">
              <Label htmlFor="ext-wt-path">路径</Label>
              <Input
                id="ext-wt-path"
                value={form.path}
                disabled={editor?.mode === "edit"}
                onChange={(event) => setField("path", event.target.value)}
                placeholder="工作区路径"
                aria-label="工作区路径"
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="ext-wt-label">名称（可选）</Label>
              <Input
                id="ext-wt-label"
                value={form.label}
                onChange={(event) => setField("label", event.target.value)}
                placeholder="显示名称，缺省取路径末段"
                aria-label="工作区名称"
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="ext-wt-owner">归属人（可选）</Label>
              <Input
                id="ext-wt-owner"
                value={form.owner}
                onChange={(event) => setField("owner", event.target.value)}
                placeholder="归属人标识"
                aria-label="归属人"
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="ext-wt-parent">父级 ID（可选）</Label>
              <Input
                id="ext-wt-parent"
                value={form.parentId}
                onChange={(event) => setField("parentId", event.target.value)}
                placeholder="父级工作区 ID"
                aria-label="父级 ID"
              />
            </div>
          </div>
          {editorError ? <ExtErrorBanner message={editorError} /> : null}
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>取消</AlertDialogClose>
            <Button disabled={editorPending} onClick={() => void submitEditor()}>
              {editorPending ? <Spinner size="sm" /> : <Plus className="size-3.5" />}
              保存
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </SectionPanel>
  );
}
