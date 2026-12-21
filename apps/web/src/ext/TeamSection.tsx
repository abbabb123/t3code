/**
 * ext · 团队调用分区：角色列表（来自项目角色 md）+ 调用表单 + 任务板。
 * 契约：选角色 → 提交 → 按钮 loading → 任务板出现新条目；失败同屏报错并保留输入；未开始前可取消。
 */

import { useEffect, useState } from "react";
import { Users, UserRound } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "~/components/ui/select";
import { Spinner } from "~/components/ui/spinner";

import { errorMessageOf, invokeExtRpc, type ExtTransport } from "./rpc";
import { useExtAction, useExtList } from "./resource";
import { ExtErrorBanner, SectionPanel, SectionRow } from "./SectionPanel";
import { ExtStatusBadge, type ExtTone } from "./StatusBadge";
import type { ExtRoleDefinition, ExtRoleLoadError, ExtTeamCall, ExtTeamStatus } from "./types";

const TEAM_STATUS_META: Record<ExtTeamStatus, { tone: ExtTone; label: string }> = {
  active: { tone: "info", label: "进行中" },
  completed: { tone: "success", label: "已完成" },
  degraded: { tone: "warning", label: "降级" },
  escalated: { tone: "danger", label: "已升级" },
};

function asArray<T>(value: unknown): ReadonlyArray<T> {
  return Array.isArray(value) ? (value as ReadonlyArray<T>) : [];
}

export function TeamSection({ transport }: { readonly transport: ExtTransport }) {
  const [projectDir, setProjectDir] = useState("");
  const [roles, setRoles] = useState<ReadonlyArray<ExtRoleDefinition>>([]);
  const [roleErrors, setRoleErrors] = useState<ReadonlyArray<ExtRoleLoadError>>([]);
  const [rolesLoading, setRolesLoading] = useState(false);
  const [rolesError, setRolesError] = useState<string | null>(null);

  const [selectedRole, setSelectedRole] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const action = useExtAction(transport);
  const board = useExtList<ExtTeamCall>(transport, "team.list");

  const dir = projectDir.trim();

  useEffect(() => {
    if (dir.length === 0) {
      setRoles([]);
      setRoleErrors([]);
      setRolesError(null);
      return;
    }
    let cancelled = false;
    setRolesLoading(true);
    setRolesError(null);
    invokeExtRpc(transport, "team.roles", { projectDir: dir })
      .then((result) => {
        if (cancelled) return;
        const record = (result ?? {}) as {
          roles?: unknown;
          errors?: unknown;
        };
        setRoles(asArray<ExtRoleDefinition>(record.roles));
        setRoleErrors(asArray<ExtRoleLoadError>(record.errors));
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setRolesError(errorMessageOf(cause));
        setRoles([]);
        setRoleErrors([]);
      })
      .finally(() => {
        if (!cancelled) setRolesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [transport, dir]);

  const trimmedTitle = title.trim();
  const canSubmit = dir.length > 0 && selectedRole !== null && trimmedTitle.length > 0;
  const pending = action.pendingKey !== null;

  const submit = async () => {
    if (!canSubmit || pending) return;
    try {
      await action.run(
        "team-form",
        "team.form",
        {
          callerKind: "owner",
          callerId: "web",
          projectDir: dir,
          members: [{ roleName: selectedRole }],
          tasks: [{ title: trimmedTitle }],
        },
        () => {
          setTitle("");
          setSelectedRole(null);
          board.reload();
        },
      );
    } catch {
      // 失败保留角色与标题输入，错误条由 action.error 呈现。
    }
  };

  return (
    <SectionPanel
      title="团队调用"
      icon={<Users className="size-4" />}
      status="ok"
      error={board.error}
      onRetry={board.reload}
      emptyTitle="还没有编队调用"
      emptyDescription="选角色并提交后，新条目会出现在任务板"
    >
      <div className="flex flex-col gap-2 rounded-(--control-radius) border border-input/40 bg-muted/30 p-2">
        <Input
          value={projectDir}
          onChange={(event) => setProjectDir(event.target.value)}
          placeholder="项目目录（角色 md 所在目录）"
          aria-label="项目目录"
        />
        {rolesError ? <ExtErrorBanner message={rolesError} /> : null}
        {roleErrors.map((error) => (
          <ExtErrorBanner key={error.file} message={`${error.file}: ${error.message}`} />
        ))}
        <Select
          value={selectedRole}
          onValueChange={(value) => setSelectedRole(typeof value === "string" ? value : null)}
          items={roles.map((role) => ({ value: role.name, label: role.name }))}
        >
          <SelectTrigger size="sm" aria-label="选择角色" disabled={roles.length === 0 || rolesLoading}>
            <SelectValue placeholder={rolesLoading ? "加载角色…" : "选择角色"} />
          </SelectTrigger>
          <SelectPopup>
            {roles.map((role) => (
              <SelectItem key={role.name} value={role.name}>
                <span className="inline-flex items-center gap-1.5">
                  <UserRound className="size-3" />
                  {role.name}
                </span>
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
        <Input
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder="任务标题"
          aria-label="任务标题"
        />
        {action.error ? <ExtErrorBanner message={action.error} /> : null}
        <div className="flex justify-end gap-2">
          <Button
            variant="ghost"
            size="sm"
            disabled={pending}
            onClick={() => {
              setTitle("");
              setSelectedRole(null);
              action.clearError();
            }}
          >
            取消
          </Button>
          <Button size="sm" disabled={!canSubmit || pending} onClick={() => void submit()}>
            {pending ? <Spinner size="sm" /> : <Users className="size-3.5" />}
            调用
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-1.5 pt-1">
        {board.items.map((team) => {
          const meta = TEAM_STATUS_META[team.status];
          return (
            <SectionRow key={team.id}>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{team.projectDir}</div>
                <div className="truncate text-xs text-muted-foreground">{team.callerId}</div>
              </div>
              <ExtStatusBadge tone={meta.tone} label={meta.label} />
            </SectionRow>
          );
        })}
      </div>
    </SectionPanel>
  );
}
