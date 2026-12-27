/**
 * ext · 团队流程分区：角色目录加载 + 三角色发起流程 + 流程列表（步骤 / 待答问题）。
 * 单轨契约：Web 只做读角色、发起 workflow、按 runId 查看；查看 / 回答 / 恢复全部跳转 Workflows 页面。
 * 失败同屏报错并保留输入；未提交前可取消清空。
 */

import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight, ExternalLink, Users } from "lucide-react";
import { Link, useRouter } from "@tanstack/react-router";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Skeleton } from "~/components/ui/skeleton";
import { Spinner } from "~/components/ui/spinner";

import { errorMessageOf, invokeExtRpc, type ExtTransport } from "./rpc";
import { useExtAction, useExtList } from "./resource";
import { ExtErrorBanner, SectionPanel, SectionRow } from "./SectionPanel";
import { ExtStatusBadge, type ExtTone } from "./StatusBadge";
import type {
  ExtTeamFlowQuestion,
  ExtTeamFlowSlot,
  ExtTeamFlowStatus,
  ExtTeamFlowStep,
  ExtTeamFlowSummary,
  ExtTeamRole,
  ExtTeamRoleLoadError,
  ExtTeamFlowView,
} from "./types";

const FLOW_STATUS_META: Record<ExtTeamFlowStatus, { tone: ExtTone; label: string }> = {
  active: { tone: "info", label: "进行中" },
  waiting_approval: { tone: "warning", label: "待确认" },
  escalated: { tone: "danger", label: "需人工处理" },
  completed: { tone: "success", label: "已完成" },
  stopped: { tone: "muted", label: "已停止" },
  skipped: { tone: "muted", label: "已跳过" },
  cancelled: { tone: "muted", label: "已取消" },
  unknown: { tone: "muted", label: "未知" },
};

const SLOTS: ReadonlyArray<{ key: ExtTeamFlowSlot; label: string; ariaLabel: string }> = [
  { key: "planner", label: "planner", ariaLabel: "选择 planner 角色" },
  { key: "builder", label: "builder", ariaLabel: "选择 builder 角色" },
  { key: "reviewer", label: "reviewer", ariaLabel: "选择 reviewer 角色" },
];

/** 固定流程：feature-dev 单轨，Web 不提供流程选择。 */
const DEFAULT_FLOW = "feature-dev";

function asArray<T>(value: unknown): ReadonlyArray<T> {
  return Array.isArray(value) ? (value as ReadonlyArray<T>) : [];
}

function shortId(runId: string): string {
  return runId.length > 10 ? `${runId.slice(0, 10)}…` : runId;
}

/** 跳 Workflows 页面查看指定 run；无 router 上下文（SSR 冒烟）时退回普通锚点。 */
function WorkflowsLink({ runId, label }: { readonly runId: string; readonly label: string }) {
  const router = useRouter({ warn: false });
  const className =
    "inline-flex shrink-0 items-center gap-1 text-xs text-foreground underline underline-offset-2 hover:text-foreground/80";
  if (router) {
    return (
      <Link to="/workflows" search={{ run: runId }} className={className}>
        <ExternalLink className="size-3" />
        {label}
      </Link>
    );
  }
  return (
    <a href={`/workflows?run=${encodeURIComponent(runId)}`} className={className}>
      <ExternalLink className="size-3" />
      {label}
    </a>
  );
}

function FlowSteps({ steps }: { readonly steps: ReadonlyArray<ExtTeamFlowStep> }) {
  if (steps.length === 0) {
    return <div className="text-xs text-muted-foreground">暂无步骤</div>;
  }
  return (
    <div className="flex flex-col gap-1">
      {steps.map((step) => (
        <div
          key={`${step.name}:${step.startedAt}`}
          className="flex items-center gap-1.5 rounded-(--control-radius) bg-muted/30 px-2 py-1 text-xs"
        >
          <span className="min-w-0 flex-1 truncate">
            <span className="font-medium">{step.name}</span>
            {step.kind ? <span className="text-muted-foreground"> · {step.kind}</span> : null}
          </span>
          {step.detail ? (
            <span className="max-w-40 truncate text-muted-foreground">{step.detail}</span>
          ) : null}
          <span className="shrink-0 text-muted-foreground">{step.status}</span>
        </div>
      ))}
    </div>
  );
}

function FlowQuestions({ questions }: { readonly questions: ReadonlyArray<ExtTeamFlowQuestion> }) {
  if (questions.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      <div className="text-xs font-medium text-muted-foreground">
        待回答问题（{questions.length}）
      </div>
      {questions.map((question) => (
        <div
          key={question.name}
          className="flex flex-col gap-0.5 rounded-(--control-radius) bg-muted/30 px-2 py-1 text-xs"
        >
          <span className="min-w-0 flex-1 truncate">{question.title ?? question.name}</span>
          {question.choices.length > 0 ? (
            <span className="text-muted-foreground">选项：{question.choices.join(" / ")}</span>
          ) : null}
          <span className="text-muted-foreground">到 Workflows 页面回答</span>
        </div>
      ))}
    </div>
  );
}

function FlowDetail({ view }: { readonly view: ExtTeamFlowView }) {
  return (
    <div className="flex flex-col gap-1.5">
      <FlowSteps steps={view.steps} />
      <FlowQuestions questions={view.questions} />
    </div>
  );
}

function FlowRow({
  transport,
  summary,
}: {
  readonly transport: ExtTransport;
  readonly summary: ExtTeamFlowSummary;
}) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<ExtTeamFlowView | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const meta = FLOW_STATUS_META[summary.status];
  const title = summary.title ?? summary.flow;

  const toggle = async () => {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    if (view !== null || loading) return;
    setLoading(true);
    setError(null);
    try {
      const result = await invokeExtRpc(transport, "team.flow.get", { id: summary.teamId });
      setView((result ?? null) as ExtTeamFlowView | null);
    } catch (cause) {
      setError(errorMessageOf(cause));
    }
    setLoading(false);
  };

  const detailId = `ext-team-flow-${summary.teamId}`;

  return (
    <div className="flex flex-col gap-1">
      <SectionRow>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-expanded={open}
          aria-controls={detailId}
          aria-label={open ? `收起 ${title} 详情` : `展开 ${title} 详情`}
          onClick={() => void toggle()}
        >
          {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        </Button>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">{title}</div>
          <div className="truncate text-xs text-muted-foreground">{shortId(summary.runId)}</div>
        </div>
        <ExtStatusBadge tone={meta.tone} label={meta.label} />
      </SectionRow>

      {open ? (
        <div
          id={detailId}
          className="flex flex-col gap-1.5 rounded-(--control-radius) border border-input/40 px-2 py-1.5"
        >
          {loading ? (
            <Skeleton className="h-9 w-full rounded-(--control-radius)" />
          ) : error !== null ? (
            <ExtErrorBanner message={error} />
          ) : view === null ? (
            <div className="text-xs text-muted-foreground">无详情</div>
          ) : (
            <>
              <FlowDetail view={view} />
              <WorkflowsLink runId={view.runId} label="在 Workflows 中查看" />
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}

export function TeamSection({ transport }: { readonly transport: ExtTransport }) {
  const [projectDir, setProjectDir] = useState("");
  const [roles, setRoles] = useState<ReadonlyArray<ExtTeamRole>>([]);
  const [roleErrors, setRoleErrors] = useState<ReadonlyArray<ExtTeamRoleLoadError>>([]);
  const [rolesLoading, setRolesLoading] = useState(false);
  const [rolesError, setRolesError] = useState<string | null>(null);

  const [slots, setSlots] = useState<Record<ExtTeamFlowSlot, string | null>>({
    planner: null,
    builder: null,
    reviewer: null,
  });
  const [task, setTask] = useState("");
  const [current, setCurrent] = useState<ExtTeamFlowView | null>(null);

  const action = useExtAction(transport);
  const list = useExtList<ExtTeamFlowSummary>(transport, "team.flow.list");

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
        const record = (result ?? {}) as { roles?: unknown; errors?: unknown };
        setRoles(asArray<ExtTeamRole>(record.roles));
        setRoleErrors(asArray<ExtTeamRoleLoadError>(record.errors));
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

  const trimmedTask = task.trim();
  const canSubmit =
    dir.length > 0 &&
    slots.planner !== null &&
    slots.builder !== null &&
    slots.reviewer !== null &&
    trimmedTask.length > 0;
  const pending = action.pendingKey !== null;

  const submit = async () => {
    if (!canSubmit || pending) return;
    try {
      await action.run(
        "team-flow-form",
        "team.flow.form",
        {
          flow: DEFAULT_FLOW,
          callerKind: "owner",
          callerId: "web",
          projectDir: dir,
          task: trimmedTask,
          roles: {
            planner: slots.planner,
            builder: slots.builder,
            reviewer: slots.reviewer,
          },
        },
        (result) => {
          const view = result as ExtTeamFlowView;
          setCurrent(view);
          setTask("");
          list.reload();
        },
      );
    } catch {
      // 失败保留目录、角色与任务输入，错误条由 action.error 呈现。
    }
  };

  const cancel = () => {
    setTask("");
    setSlots({ planner: null, builder: null, reviewer: null });
    action.clearError();
  };

  return (
    <SectionPanel
      title="团队流程"
      icon={<Users className="size-4" />}
      status="ok"
      error={list.error}
      onRetry={list.reload}
      emptyTitle="还没有团队流程"
      emptyDescription="选择角色并发起流程后，新条目会出现在下方列表"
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
        {SLOTS.map((slot) => (
          <Select
            key={slot.key}
            value={slots[slot.key]}
            onValueChange={(value) =>
              setSlots((prev) => ({
                ...prev,
                [slot.key]: typeof value === "string" ? value : null,
              }))
            }
            items={roles.map((role) => ({ value: role.name, label: role.name }))}
          >
            <SelectTrigger
              size="sm"
              aria-label={slot.ariaLabel}
              disabled={roles.length === 0 || rolesLoading}
            >
              <SelectValue placeholder={rolesLoading ? "加载角色…" : `选择 ${slot.label}`} />
            </SelectTrigger>
            <SelectPopup>
              {roles.map((role) => (
                <SelectItem key={role.name} value={role.name}>
                  {role.name}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        ))}
        <Input
          value={task}
          onChange={(event) => setTask(event.target.value)}
          placeholder="任务"
          aria-label="任务"
        />
        {action.error ? <ExtErrorBanner message={action.error} /> : null}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="sm" disabled={pending} onClick={cancel}>
            取消
          </Button>
          <Button size="sm" disabled={!canSubmit || pending} onClick={() => void submit()}>
            {pending ? <Spinner size="sm" /> : <Users className="size-3.5" />}
            发起流程
          </Button>
        </div>
      </div>

      {current !== null ? (
        <div className="flex flex-col gap-1.5 pt-1">
          <div className="text-xs font-medium text-muted-foreground">当前流水线</div>
          <SectionRow>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium">{current.title ?? current.flow}</div>
              <div className="truncate text-xs text-muted-foreground">{shortId(current.runId)}</div>
            </div>
            <ExtStatusBadge
              tone={FLOW_STATUS_META[current.status].tone}
              label={FLOW_STATUS_META[current.status].label}
            />
            <WorkflowsLink runId={current.runId} label="在 Workflows 中查看" />
          </SectionRow>
        </div>
      ) : null}

      <div className="flex flex-col gap-1.5 pt-1">
        {list.items.map((summary) => (
          <FlowRow key={summary.teamId} transport={transport} summary={summary} />
        ))}
      </div>
    </SectionPanel>
  );
}
