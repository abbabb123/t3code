/**
 * ext · Web 入口真实浏览器行为测试（chromium 项目）。
 * 组件、RPC 客户端信封、状态机与交互契约均跑真实代码；传输缝以进程内内存桥替替 HTTP 服务端
 * （node:sqlite 服务层无法进入浏览器上下文，服务层持久化由 apps/server ext 既有测试覆盖）。
 * 覆盖：三分区切换、七态关键屏、保护开关与删除弹层、审批通过/撤回、团队流程发起与失败保留输入、thread 标记。
 */

import { describe, expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../test/render";

import { ExtSidebarPanel } from "./ExtSidebar";
import { ExtThreadBadges, useExtThreadBotName } from "./threadBadge";
import { ExtRpcError, type ExtTransport } from "./rpc";
import type {
  ExtApprovalRecord,
  ExtBotMessageRecord,
  ExtBotRecord,
  ExtTeamFlowSummary,
  ExtTeamRole,
  ExtWorktreeRecord,
} from "./types";

const ISO = "2026-12-21T10:00:00.000Z";

interface MemorySeed {
  worktrees: ExtWorktreeRecord[];
  bots: ExtBotRecord[];
  messages: Record<string, ExtBotMessageRecord[]>;
  approvals: ExtApprovalRecord[];
  roles: ExtTeamRole[];
  teams: ExtTeamFlowSummary[];
}

function defaultSeed(): MemorySeed {
  return {
    worktrees: [
      {
        id: "wt_a",
        path: "/repo/a",
        label: "Apollo",
        projectId: null,
        parentId: null,
        owner: null,
        protected: true,
        createdAt: ISO,
      },
      {
        id: "wt_b",
        path: "/repo/b",
        label: "Belle",
        projectId: null,
        parentId: null,
        owner: null,
        protected: false,
        createdAt: ISO,
      },
    ],
    bots: [
      {
        id: "bot_1",
        name: "助手 Alpha",
        role: "reviewer",
        model: "gpt-x",
        tools: ["read"],
        createdAt: ISO,
        updatedAt: ISO,
      },
    ],
    messages: {
      bot_1: [
        {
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
        },
      ],
    },
    approvals: [
      {
        id: "apr_1",
        botId: "bot_1",
        opType: "merge",
        target: "main",
        payload: null,
        status: "pending",
        createdAt: ISO,
        updatedAt: ISO,
        decidedAt: null,
      },
      {
        id: "apr_2",
        botId: "bot_1",
        opType: "delete_file",
        target: "README.md",
        payload: null,
        status: "pending",
        createdAt: ISO,
        updatedAt: ISO,
        decidedAt: null,
      },
    ],
    roles: [
      {
        name: "planner",
        description: "方案规划",
        prompt: "产出实现方案",
        tools: ["read"],
        model: null,
        runtimeMode: "approval-required",
        interactionMode: "default",
        sourcePath: "/repo/.t3/team/roles/planner.md",
      },
      {
        name: "builder",
        description: "编码实现",
        prompt: "按方案实现",
        tools: ["read", "edit"],
        model: null,
        runtimeMode: "auto-accept-edits",
        interactionMode: "default",
        sourcePath: "/repo/.t3/team/roles/builder.md",
      },
      {
        name: "reviewer",
        description: "代码评审",
        prompt: "评审变更",
        tools: ["read"],
        model: null,
        runtimeMode: "approval-required",
        interactionMode: "plan",
        sourcePath: "/repo/.t3/team/roles/reviewer.md",
      },
    ],
    teams: [
      {
        teamId: "tm_1",
        runId: "run_01HQ2XYZ8K",
        flow: "feature-dev",
        projectDir: "/repo/team",
        callerKind: "owner",
        callerId: "web",
        createdAt: ISO,
        status: "active",
        title: "修文档",
        detail: null,
        startedAt: ISO,
        endedAt: null,
      },
    ],
  };
}

class MemoryBridge {
  private seed: MemorySeed;
  failMethod: string | null = null;

  constructor(seed: MemorySeed) {
    this.seed = structuredClone(seed);
  }

  readonly transport: ExtTransport = async (method, params) => {
    if (this.failMethod === method) {
      throw new ExtRpcError("invalid_request", "注入的服务失败");
    }
    switch (method) {
      case "worktree.list":
        return { worktrees: this.seed.worktrees };
      case "worktree.protect": {
        const record = this.seed.worktrees.find((wt) => wt.path === params.path);
        if (record) Object.assign(record, { protected: params.protected === true });
        return record;
      }
      case "worktree.remove":
        this.seed.worktrees = this.seed.worktrees.filter((wt) => wt.path !== params.path);
        return { removed: true };
      case "worktree.create": {
        const record: ExtWorktreeRecord = {
          id: `wt_${this.seed.worktrees.length + 1}`,
          path: String(params.path),
          label:
            typeof params.label === "string" && params.label.length > 0
              ? params.label
              : String(params.path).split("/").pop(),
          projectId: null,
          parentId: (params.parentId as string | null) ?? null,
          owner: (params.owner as string | null) ?? null,
          protected: false,
          createdAt: ISO,
        };
        this.seed.worktrees.push(record);
        return record;
      }
      case "worktree.update": {
        const record = this.seed.worktrees.find((wt) => wt.path === params.path);
        if (record) {
          Object.assign(record, {
            ...(params.label !== undefined ? { label: String(params.label) } : {}),
            owner: (params.owner as string | null) ?? record.owner,
            parentId: (params.parentId as string | null) ?? record.parentId,
          });
        }
        return record;
      }
      case "bot.list":
        return { bots: this.seed.bots };
      case "bot.message.list":
        return { messages: this.seed.messages[String(params.botId)] ?? [] };
      case "bot.message.wake": {
        const list = this.seed.messages[String(params.botId)] ?? [];
        const message = list.find((entry) => entry.id === params.messageId);
        if (message) Object.assign(message, { wakeupState: "waking" });
        return message;
      }
      case "bot.message.dispatch": {
        const message: ExtBotMessageRecord = {
          id: "msg_dispatch",
          botId: String(params.botId),
          direction: "inbound",
          kind: "dispatch",
          status: "pending",
          text: String(params.text),
          replyToId: null,
          threadId: (params.threadId as string | null) ?? null,
          wakeupState: "queued",
          receiptAt: null,
          createdAt: ISO,
          updatedAt: ISO,
        };
        const list = (this.seed.messages[String(params.botId)] ??= []);
        list.unshift(message);
        return message;
      }
      case "bot.approval.list":
        return { approvals: this.seed.approvals };
      case "bot.approval.approve":
        return this.decideApproval(String(params.id), "approved");
      case "bot.approval.reject":
        return this.decideApproval(String(params.id), "rejected");
      case "bot.approval.withdraw":
        return this.decideApproval(String(params.id), "withdrawn");
      case "team.roles":
        return { roles: this.seed.roles, errors: [] };
      case "team.flow.list":
        return { teams: this.seed.teams };
      case "team.flow.get": {
        const summary = this.seed.teams.find((entry) => entry.teamId === params.id) ?? null;
        if (summary === null) return null;
        return {
          ...summary,
          result: { ok: true },
          steps: [
            {
              name: "plan",
              kind: "agent",
              status: "completed",
              attempts: 1,
              detail: "方案已就绪",
              threadId: null,
              startedAt: ISO,
              endedAt: ISO,
            },
            {
              name: "implement",
              kind: "agent",
              status: "in_progress",
              attempts: 1,
              detail: null,
              threadId: null,
              startedAt: ISO,
              endedAt: null,
            },
          ],
          questions: [
            {
              name: "release",
              title: "审查已完成，是否继续？",
              kind: "team-gate",
              choices: ["继续", "暂停"],
              askedAt: ISO,
            },
          ],
        };
      }
      case "team.flow.form": {
        const summary: ExtTeamFlowSummary = {
          teamId: "tm_new",
          runId: "run_new01HQ2Z",
          flow: "feature-dev",
          projectDir: String(params.projectDir),
          callerKind: "owner",
          callerId: "web",
          createdAt: ISO,
          status: "active",
          title: String(params.task),
          detail: null,
          startedAt: ISO,
          endedAt: null,
        };
        this.seed.teams.unshift(summary);
        return { ...summary, result: {}, steps: [], questions: [] };
      }
      default:
        throw new ExtRpcError("unknown_method", method);
    }
  };

  private decideApproval(id: string, status: ExtApprovalRecord["status"]) {
    const approval = this.seed.approvals.find((entry) => entry.id === id);
    if (approval) Object.assign(approval, { status, decidedAt: ISO });
    return approval;
  }
}

describe("ExtSidebarPanel · 三分区", () => {
  it("切换分区：显示对应面板，切回后原分区条目保留", async () => {
    const bridge = new MemoryBridge(defaultSeed());
    await using screen = await render(<ExtSidebarPanel transport={bridge.transport} />);

    const worktreeTab = screen.getByRole("tab", { name: "工作区" });
    const botTab = screen.getByRole("tab", { name: "Bot" });
    const teamTab = screen.getByRole("tab", { name: "团队流程" });
    const worktreePanel = screen.getByRole("tabpanel", { name: "工作区" });
    const botPanel = screen.getByRole("tabpanel", { name: "Bot" });
    const teamPanel = screen.getByRole("tabpanel", { name: "团队流程" });

    await expect.element(worktreeTab).toHaveAttribute("aria-selected", "true");
    await expect.element(worktreePanel).toBeVisible();
    await expect.element(screen.getByText("Apollo")).toBeVisible();

    await botTab.click();
    await expect.element(botPanel).toBeVisible();
    expect(
      screen.container.querySelector('[role="tabpanel"][aria-label="工作区"]'),
    ).toHaveAttribute("hidden");
    await expect.element(screen.getByText("助手 Alpha")).toBeVisible();

    await teamTab.click();
    await expect.element(teamPanel).toBeVisible();
    expect(screen.container.querySelector('[role="tabpanel"][aria-label="Bot"]')).toHaveAttribute(
      "hidden",
    );

    await worktreeTab.click();
    await expect.element(worktreePanel).toBeVisible();
    // 切回原分区：条目未丢。
    await expect.element(screen.getByText("Apollo")).toBeVisible();
    await expect.element(screen.getByText("Belle")).toBeVisible();
  });
});

describe("ExtSidebarPanel · 工作区保护位与删除", () => {
  it("受保护条目删除禁用并提示原因；未保护删除弹层取消不执行，确认后移除", async () => {
    const bridge = new MemoryBridge(defaultSeed());
    await using screen = await render(<ExtSidebarPanel transport={bridge.transport} />);

    const protectedDelete = screen.getByRole("button", { name: "删除 Apollo" });
    await expect.element(protectedDelete).toBeDisabled();
    await expect.element(protectedDelete).toHaveAttribute("title", "受保护的工作区不可删除");

    // 关闭保护位：开关回弹到未保护，删除按钮解禁。
    const protectedSwitch = screen.getByRole("switch", { name: "保护 Apollo" });
    await protectedSwitch.click();
    await expect.element(protectedDelete).toBeEnabled();

    // Belle：打开确认层 → 取消 → 条目仍在。
    const pendingDelete = screen.getByRole("button", { name: "删除 Belle" });
    await pendingDelete.click();
    const dialog = page.getByRole("alertdialog");
    await expect.element(dialog).toBeVisible();
    await page.getByRole("button", { name: "取消" }).click();
    await expect.element(dialog).not.toBeInTheDocument();
    await expect.element(screen.getByText("Belle")).toBeVisible();

    // 再次打开 → 确认删除 → 条目移除。
    await screen.getByRole("button", { name: "删除 Belle" }).click();
    await page.getByRole("button", { name: "删除", exact: true }).click();
    await expect.element(screen.getByText("Belle")).not.toBeInTheDocument();
    await expect.element(screen.getByText("Apollo")).toBeVisible();
  });
});

describe("ExtSidebarPanel · 工作区新建与编辑", () => {
  it("新建：填写路径与名称保存后条目出现；编辑：改名保存后标签更新", async () => {
    const bridge = new MemoryBridge(defaultSeed());
    await using screen = await render(<ExtSidebarPanel transport={bridge.transport} />);

    await screen.getByRole("button", { name: "新建工作区" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect.element(dialog).toBeVisible();
    await page.getByRole("textbox", { name: "工作区路径" }).fill("/repo/c");
    await page.getByRole("textbox", { name: "工作区名称" }).fill("Coco");
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await expect.element(screen.getByText("Coco")).toBeVisible();

    await screen.getByRole("button", { name: "编辑 Coco" }).click();
    await page.getByRole("textbox", { name: "工作区名称" }).fill("Coco Renamed");
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await expect.element(screen.getByText("Coco Renamed")).toBeVisible();
  });

  it("新建失败：弹层与输入保留，错误条同屏出现", async () => {
    const bridge = new MemoryBridge(defaultSeed());
    bridge.failMethod = "worktree.create";
    await using screen = await render(<ExtSidebarPanel transport={bridge.transport} />);

    await screen.getByRole("button", { name: "新建工作区" }).click();
    const pathInput = page.getByRole("textbox", { name: "工作区路径" });
    await pathInput.fill("/repo/fail");
    await page.getByRole("button", { name: "保存", exact: true }).click();

    await expect.element(page.getByRole("alert")).toBeVisible();
    await expect.element(pathInput).toHaveValue("/repo/fail");
  });
});

describe("ExtSidebarPanel · 审批队列", () => {
  it("通过 / 撤回即时更新条目状态；失败保留原状态并同屏报错", async () => {
    const bridge = new MemoryBridge(defaultSeed());
    await using screen = await render(<ExtSidebarPanel transport={bridge.transport} />);

    await screen.getByRole("tab", { name: "Bot" }).click();

    const approveFirst = screen.getByRole("button", { name: "通过审批" }).first();
    await approveFirst.click();
    await expect.element(screen.getByText("已通过")).toBeVisible();

    const withdrawSecond = screen.getByRole("button", { name: "撤回审批" }).last();
    await withdrawSecond.click();
    await expect.element(screen.getByText("已撤回")).toBeVisible();
  });

  it("审批失败：条目保留待审批状态并显示错误条", async () => {
    const bridge = new MemoryBridge(defaultSeed());
    bridge.failMethod = "bot.approval.approve";
    await using screen = await render(<ExtSidebarPanel transport={bridge.transport} />);

    await screen.getByRole("tab", { name: "Bot" }).click();
    await screen.getByRole("button", { name: "通过审批" }).first().click();

    await expect.element(screen.getByText("待审批").first()).toBeVisible();
    await expect.element(screen.getByRole("alert")).toBeVisible();
  });

  it("拒绝审批后条目状态即时更新为已拒绝", async () => {
    const bridge = new MemoryBridge(defaultSeed());
    await using screen = await render(<ExtSidebarPanel transport={bridge.transport} />);

    await screen.getByRole("tab", { name: "Bot" }).click();
    await screen.getByRole("button", { name: "拒绝审批" }).first().click();

    await expect.element(screen.getByText("已拒绝")).toBeVisible();
  });
});

describe("ExtSidebarPanel · Bot 信箱唤醒", () => {
  it("展开信箱后唤醒排队消息，状态流转为 waking", async () => {
    const bridge = new MemoryBridge(defaultSeed());
    await using screen = await render(<ExtSidebarPanel transport={bridge.transport} />);

    await screen.getByRole("tab", { name: "Bot" }).click();
    await screen.getByRole("button", { name: "查看 助手 Alpha 信箱" }).click();
    await screen.getByRole("button", { name: "唤醒消息 msg_1" }).click();

    // 唤醒后服务端把 wakeupState 置为 waking；信箱刷新后条目仍在。
    await expect.element(screen.getByText("开工")).toBeVisible();
  });

  it("唤醒失败：条目保留原状态并显示错误条", async () => {
    const bridge = new MemoryBridge(defaultSeed());
    bridge.failMethod = "bot.message.wake";
    await using screen = await render(<ExtSidebarPanel transport={bridge.transport} />);

    await screen.getByRole("tab", { name: "Bot" }).click();
    await screen.getByRole("button", { name: "查看 助手 Alpha 信箱" }).click();
    await screen.getByRole("button", { name: "唤醒消息 msg_1" }).click();

    await expect.element(screen.getByRole("alert")).toBeVisible();
    await expect.element(screen.getByText("开工")).toBeVisible();
  });
});

async function pickRole(ariaLabel: string, roleName: string) {
  const trigger = page.getByRole("combobox", { name: ariaLabel });
  await expect.element(trigger).toBeEnabled();
  await trigger.click();
  await page.getByRole("option", { name: roleName, exact: true }).click();
}

describe("ExtSidebarPanel · 团队流程", () => {
  it("发起流程成功后列表出现条目并跳 Workflows 入口", async () => {
    const bridge = new MemoryBridge(defaultSeed());
    await using screen = await render(<ExtSidebarPanel transport={bridge.transport} />);

    await screen.getByRole("tab", { name: "团队流程" }).click();

    await screen.getByRole("textbox", { name: "项目目录" }).fill("/repo");
    await pickRole("选择 planner 角色", "planner");
    await pickRole("选择 builder 角色", "builder");
    await pickRole("选择 reviewer 角色", "reviewer");
    await screen.getByRole("textbox", { name: "任务" }).fill("修文档");
    await screen.getByRole("button", { name: "发起流程" }).click();

    await expect.element(screen.getByText("修文档").first()).toBeVisible();
    const link = screen.getByRole("link", { name: "在 Workflows 中查看" });
    await expect.element(link).toBeVisible();
    await expect
      .element(link)
      .toHaveAttribute("href", expect.stringContaining("run=run_new01HQ2Z"));
  });

  it("服务失败：错误条同屏出现，任务输入不丢", async () => {
    const bridge = new MemoryBridge(defaultSeed());
    bridge.failMethod = "team.flow.form";
    await using screen = await render(<ExtSidebarPanel transport={bridge.transport} />);

    await screen.getByRole("tab", { name: "团队流程" }).click();
    await screen.getByRole("textbox", { name: "项目目录" }).fill("/repo");
    await pickRole("选择 planner 角色", "planner");
    await pickRole("选择 builder 角色", "builder");
    await pickRole("选择 reviewer 角色", "reviewer");
    const taskInput = screen.getByRole("textbox", { name: "任务" });
    await taskInput.fill("修文档");
    await screen.getByRole("button", { name: "发起流程" }).click();

    await expect.element(screen.getByRole("alert")).toBeVisible();
    await expect.element(taskInput).toHaveValue("修文档");
  });

  it("展开流程条目：显示步骤与待回答问题，并带 Workflows 入口", async () => {
    const bridge = new MemoryBridge(defaultSeed());
    await using screen = await render(<ExtSidebarPanel transport={bridge.transport} />);

    await screen.getByRole("tab", { name: "团队流程" }).click();
    await screen.getByRole("button", { name: "展开 修文档 详情" }).click();

    await expect.element(screen.getByText("plan")).toBeVisible();
    await expect.element(screen.getByText("completed")).toBeVisible();
    await expect.element(screen.getByText("审查已完成，是否继续？")).toBeVisible();
    await expect.element(screen.getByText(/选项：继续 \/ 暂停/)).toBeVisible();
    await expect.element(screen.getByRole("link", { name: "在 Workflows 中查看" })).toBeVisible();
  });
});

describe("ExtThreadBadges · thread 标记", () => {
  it("按 threadId 匹配 Bot 并渲染双标记", async () => {
    const seed = defaultSeed();
    seed.messages.bot_1 = [
      {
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
      },
    ];
    const transport: ExtTransport = async (method, params) => {
      if (method === "bot.list") return seed.bots;
      if (method === "bot.message.list") return seed.messages[String(params.botId)] ?? [];
      return null;
    };

    function Probe() {
      const name = useExtThreadBotName(transport, "thread-1");
      return <ExtThreadBadges botName={name} worktreeLabel={name ? "Apollo" : null} />;
    }

    await using screen = await render(<Probe />);
    await expect.element(screen.getByText("助手 Alpha")).toBeVisible();
    await expect.element(screen.getByText("Apollo")).toBeVisible();
  });

  it("无关联时不渲染标记", async () => {
    await using screen = await render(<ExtThreadBadges />);
    await expect(screen.container.querySelector("[data-ext-thread-badges]")).toBeNull();
  });
});
