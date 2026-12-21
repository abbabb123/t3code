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

export interface ExtRoleDefinition {
  readonly name: string;
  readonly description: string;
  readonly prompt: string;
  readonly tools: ReadonlyArray<string>;
  readonly model: string | null;
  readonly permissionMode: string;
  readonly sourcePath: string;
}

export interface ExtRoleLoadError {
  readonly file: string;
  readonly message: string;
}

export type ExtTeamCallerKind = "owner" | "bot" | "thread";
export type ExtTeamStatus = "active" | "completed" | "degraded" | "escalated";
export type ExtMemberStatus = "pending" | "in_progress" | "done" | "failed";

export interface ExtTeamReceipt {
  readonly outcome: "success" | "failure";
  readonly summary: string;
  readonly artifacts: ReadonlyArray<string>;
  readonly reportedAt: string;
}

export interface ExtTeamMember {
  readonly id: string;
  readonly teamId: string;
  readonly roleName: string;
  readonly kind: "thread" | "bot";
  readonly botId: string | null;
  readonly externalRef: string | null;
  readonly status: ExtMemberStatus;
  readonly receipt: ExtTeamReceipt | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface ExtTeamCall {
  readonly id: string;
  readonly callerKind: ExtTeamCallerKind;
  readonly callerId: string;
  readonly projectDir: string;
  readonly status: ExtTeamStatus;
  readonly note: string | null;
  readonly createdAt: string;
  readonly finishedAt: string | null;
}

export interface ExtTeamTask {
  readonly id: string;
  readonly teamId: string;
  readonly title: string;
  readonly description: string;
  readonly roleName: string;
  readonly assigneeMemberId: string | null;
  readonly status: "todo" | "in_progress" | "done" | "failed";
  readonly receiptSummary: string | null;
  readonly receiptArtifacts: ReadonlyArray<string>;
  readonly receiptAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface ExtTeamView {
  readonly team: ExtTeamCall;
  readonly members: ReadonlyArray<ExtTeamMember>;
  readonly tasks: ReadonlyArray<ExtTeamTask>;
  readonly escalations: ReadonlyArray<unknown>;
}
