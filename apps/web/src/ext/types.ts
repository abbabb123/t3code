/**
 * ext · Web 入口的数据契约（DTO 镜像）。
 * 字段与 `packages/ext/src/domain/*` 的 RPC 返回形状保持一致；Web 边界只消费 JSON，
 * 不在此扩展业务规则。
 */

export interface ExtWorktreeRecord {
  readonly id: string;
  readonly path: string;
  readonly label: string;
  readonly projectId: string | null;
  readonly parentId: string | null;
  readonly owner: string | null;
  readonly protected: boolean;
  readonly createdAt: string;
}

export type ExtBotOpType =
  | "merge"
  | "close"
  | "comment"
  | "delete_branch"
  | "delete_file"
  | "clean_worktree";

export type ExtBotMessageStatus = "pending" | "replied" | "archived";
export type ExtWakeupState = "queued" | "waking" | "replied";

export interface ExtBotRecord {
  readonly id: string;
  readonly name: string;
  readonly role: string | null;
  readonly model: string | null;
  readonly tools: ReadonlyArray<string>;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface ExtBotMessageRecord {
  readonly id: string;
  readonly botId: string;
  readonly direction: "inbound" | "outbound";
  readonly kind: "dispatch" | "reply";
  readonly status: ExtBotMessageStatus;
  readonly text: string;
  readonly replyToId: string | null;
  readonly threadId: string | null;
  readonly wakeupState: ExtWakeupState | null;
  readonly receiptAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export type ExtApprovalStatus = "pending" | "approved" | "rejected" | "withdrawn";

export interface ExtApprovalRecord {
  readonly id: string;
  readonly botId: string | null;
  readonly opType: ExtBotOpType;
  readonly target: string;
  readonly payload: string | null;
  readonly status: ExtApprovalStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly decidedAt: string | null;
}

/** 团队流程槽位：固定顺序，与服务端 TEAM_FLOW_SLOTS 对齐。 */
export type ExtTeamFlowSlot = "planner" | "builder" | "reviewer";

export interface ExtTeamRoleModelOption {
  readonly id: string;
  readonly value: string;
}

export interface ExtTeamRoleModelSpec {
  readonly instanceId: string;
  readonly model: string;
  readonly options?: ReadonlyArray<ExtTeamRoleModelOption>;
}

/** 角色定义（来自项目 `.t3/team/roles/*.md` 的解析结果镜像）。 */
export interface ExtTeamRole {
  readonly name: string;
  readonly description: string;
  readonly prompt: string;
  readonly tools: ReadonlyArray<string>;
  readonly model: ExtTeamRoleModelSpec | null;
  readonly runtimeMode: string;
  readonly interactionMode: string;
  readonly sourcePath: string;
}

export interface ExtTeamRoleLoadError {
  readonly file: string;
  readonly message: string;
}

/** 团队流程展示状态（服务端 deriveTeamFlowStatus 的投影）。 */
export type ExtTeamFlowStatus =
  | "active"
  | "waiting_approval"
  | "escalated"
  | "completed"
  | "stopped"
  | "skipped"
  | "cancelled"
  | "unknown";

export interface ExtTeamFlowStep {
  readonly name: string;
  readonly kind: string;
  readonly status: string;
  readonly attempts: number;
  readonly detail: string | null;
  readonly threadId: string | null;
  readonly startedAt: string;
  readonly endedAt: string | null;
}

export interface ExtTeamFlowQuestion {
  readonly name: string;
  readonly title: string | null;
  readonly kind: string | null;
  readonly choices: ReadonlyArray<string>;
  readonly askedAt: string;
}

/** 流程列表条目（team.flow.list 返回的 summary 镜像）。 */
export interface ExtTeamFlowSummary {
  readonly teamId: string;
  readonly runId: string;
  readonly flow: string;
  readonly projectDir: string;
  readonly callerKind: string;
  readonly callerId: string;
  readonly createdAt: string;
  readonly status: ExtTeamFlowStatus;
  readonly title: string | null;
  readonly detail: string | null;
  readonly startedAt: string | null;
  readonly endedAt: string | null;
}

/** 流程完整视图（team.flow.get / team.flow.form 返回的 view 镜像）。 */
export interface ExtTeamFlowView extends ExtTeamFlowSummary {
  readonly result: unknown;
  readonly steps: ReadonlyArray<ExtTeamFlowStep>;
  readonly questions: ReadonlyArray<ExtTeamFlowQuestion>;
}
