/**
 * ext · 分区共用外壳：标题栏 + 七态正文（加载骨架 / 空态 / 错误重试 / 正常列表）。
 * 三个分区复用同一形态，按 DESIGN.md 第 8 节登记为共享组件。
 */

import type { ReactNode } from "react";
import { AlertCircle, RefreshCw } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Empty, EmptyDescription, EmptyTitle } from "~/components/ui/empty";
import { Skeleton } from "~/components/ui/skeleton";
import { cn } from "~/lib/utils";

import type { ResourceStatus } from "./resource";

export function ExtErrorBanner({ message }: { readonly message: string | null }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      data-ext-error=""
      className="flex items-start gap-2 rounded-(--control-radius) border border-destructive/30 bg-destructive/8 px-3 py-2 text-xs text-destructive-foreground"
    >
      <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
      <span className="min-w-0 flex-1 break-words">{message}</span>
    </div>
  );
}

export interface SectionPanelProps {
  readonly title: string;
  readonly icon?: ReactNode;
  readonly status: ResourceStatus;
  readonly error: string | null;
  readonly onRetry?: () => void;
  readonly emptyTitle: string;
  readonly emptyDescription?: string;
  readonly loadingRows?: number;
  readonly actions?: ReactNode;
  readonly children: ReactNode;
}

export function SectionPanel({
  title,
  icon,
  status,
  error,
  onRetry,
  emptyTitle,
  emptyDescription,
  loadingRows = 3,
  actions,
  children,
}: SectionPanelProps) {
  const firstLoadFailed = status === "error";
  const showSkeleton = status === "loading" || status === "initial";

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-2" data-ext-section="">
      <header className="flex shrink-0 items-center gap-2 px-[var(--sidebar-content-inset)] pt-1">
        {icon ? <span className="text-muted-foreground">{icon}</span> : null}
        <h3 className="min-w-0 flex-1 truncate text-sm font-semibold">{title}</h3>
        {actions}
      </header>

      {firstLoadFailed ? (
        <div className="flex flex-1 flex-col items-center gap-2 px-3 py-6 text-center">
          <ExtErrorBanner message={error} />
          {onRetry ? (
            <Button variant="outline" size="sm" onClick={onRetry}>
              <RefreshCw className="size-3.5" />
              重试
            </Button>
          ) : null}
        </div>
      ) : showSkeleton ? (
        <div className="flex flex-col gap-2 px-[var(--sidebar-content-inset)] py-1">
          {Array.from({ length: loadingRows }, (_, index) => (
            <Skeleton key={index} className="h-9 w-full rounded-(--control-radius)" />
          ))}
        </div>
      ) : status === "empty" ? (
        <>
          <Empty size="compact">
            <EmptyTitle>{emptyTitle}</EmptyTitle>
            {emptyDescription ? <EmptyDescription>{emptyDescription}</EmptyDescription> : null}
          </Empty>
          {children}
        </>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-[var(--sidebar-content-inset)] pb-[var(--sidebar-content-inset)]">
          {error ? <ExtErrorBanner message={error} /> : null}
          {children}
        </div>
      )}
    </section>
  );
}

export function SectionRow({
  className,
  children,
}: {
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex min-h-9 items-center gap-2 rounded-(--control-radius) border border-input/40 bg-background px-2 py-1.5",
        className,
      )}
    >
      {children}
    </div>
  );
}
