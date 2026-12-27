/**
 * ext · 入口 SSR 冒烟（unit 项目，node 环境）：真实组件渲染首屏标记，
 * 交互行为由同目录 .browser.test.tsx 覆盖（该项目在当前云环境无法起浏览器会话，见回报）。
 */

import { describe, expect, it } from "vite-plus/test";
import { renderToStaticMarkup } from "react-dom/server";

import { ExtSidebarPanel } from "./ExtSidebar";
import { WorktreeSection } from "./WorktreeSection";
import { BotSection } from "./BotSection";
import { TeamSection } from "./TeamSection";
import { ExtThreadBadges } from "./threadBadge";
import type { ExtTransport } from "./rpc";

const emptyTransport: ExtTransport = async (method) => {
  switch (method) {
    case "worktree.list":
      return { worktrees: [] };
    case "bot.list":
      return { bots: [] };
    case "bot.approval.list":
      return { approvals: [] };
    case "team.flow.list":
      return { teams: [] };
    default:
      return null;
  }
};

describe("ext 入口 SSR 冒烟", () => {
  it("侧栏渲染三个分区标签", () => {
    const markup = renderToStaticMarkup(<ExtSidebarPanel transport={emptyTransport} />);
    expect(markup).toContain("工作区");
    expect(markup).toContain("Bot");
    expect(markup).toContain("团队流程");
  });

  it("工作区分区外壳渲染并带新建入口", () => {
    const markup = renderToStaticMarkup(<WorktreeSection transport={emptyTransport} />);
    expect(markup).toContain("工作区");
    expect(markup).toContain("新建");
  });

  it("Bot 分区外壳渲染审批队列", () => {
    const markup = renderToStaticMarkup(<BotSection transport={emptyTransport} />);
    expect(markup).toContain("Bot");
    expect(markup).toContain("审批队列");
  });

  it("团队分区外壳渲染流程表单", () => {
    const markup = renderToStaticMarkup(<TeamSection transport={emptyTransport} />);
    expect(markup).toContain("团队流程");
  });

  it("thread 双标记渲染", () => {
    const markup = renderToStaticMarkup(
      <ExtThreadBadges botName="助手 Alpha" worktreeLabel="Apollo" />,
    );
    expect(markup).toContain("助手 Alpha");
    expect(markup).toContain("Apollo");
  });

  it("无关联时 thread 标记不渲染", () => {
    const markup = renderToStaticMarkup(<ExtThreadBadges />);
    expect(markup).not.toContain("data-ext-thread-badges");
  });
});
