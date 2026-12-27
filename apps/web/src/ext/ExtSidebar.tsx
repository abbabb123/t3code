/**
 * ext · 左侧栏三分区入口：工作区 / Bot / 团队流程。
 * 切区不卸载其他分区（隐藏保留状态）；键盘可达：Tab 到分区按钮，Enter 切换。
 */

import { useMemo, useState, type ReactNode } from "react";
import { Bot, FolderGit2, Users } from "lucide-react";

import { defaultTransport, type ExtTransport } from "./rpc";
import { BotSection } from "./BotSection";
import { TeamSection } from "./TeamSection";
import { WorktreeSection } from "./WorktreeSection";

type SectionKey = "worktree" | "bot" | "team";

const TABS: ReadonlyArray<{ key: SectionKey; label: string; icon: ReactNode }> = [
  { key: "worktree", label: "工作区", icon: <FolderGit2 className="size-3.5" /> },
  { key: "bot", label: "Bot", icon: <Bot className="size-3.5" /> },
  { key: "team", label: "团队流程", icon: <Users className="size-3.5" /> },
];

export function ExtSidebarPanel({ transport }: { readonly transport?: ExtTransport }) {
  const resolvedTransport = useMemo(() => transport ?? defaultTransport(), [transport]);
  const [active, setActive] = useState<SectionKey>("worktree");

  return (
    <div
      data-ext-sidebar=""
      className="flex min-h-0 max-h-[45%] shrink-0 flex-col gap-2 border-t border-sidebar-border py-2"
    >
      <div
        role="tablist"
        aria-label="扩展分区"
        className="flex shrink-0 gap-1 px-[var(--sidebar-content-inset)]"
      >
        {TABS.map((tab) => (
          <button
            key={tab.key}
            role="tab"
            type="button"
            aria-selected={active === tab.key}
            onClick={() => setActive(tab.key)}
            className="inline-flex h-7 items-center gap-1.5 rounded-(--control-radius) px-2 text-xs font-medium text-muted-foreground outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-[selected=true]:bg-accent data-[selected=true]:text-foreground"
            data-selected={active === tab.key ? true : undefined}
          >
            {tab.icon}
            {tab.label}
          </button>
        ))}
      </div>

      <div
        role="tabpanel"
        aria-label="工作区"
        hidden={active !== "worktree"}
        style={{ display: active === "worktree" ? undefined : "none" }}
        className="flex min-h-0 flex-1 flex-col"
      >
        <WorktreeSection transport={resolvedTransport} />
      </div>
      <div
        role="tabpanel"
        aria-label="Bot"
        hidden={active !== "bot"}
        style={{ display: active === "bot" ? undefined : "none" }}
        className="flex min-h-0 flex-1 flex-col"
      >
        <BotSection transport={resolvedTransport} />
      </div>
      <div
        role="tabpanel"
        aria-label="团队流程"
        hidden={active !== "team"}
        style={{ display: active === "team" ? undefined : "none" }}
        className="flex min-h-0 flex-1 flex-col"
      >
        <TeamSection transport={resolvedTransport} />
      </div>
    </div>
  );
}
