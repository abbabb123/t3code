/**
 * ext · 状态徽标：审批 / 编队 / 消息等条目状态共用同一形态，按 DESIGN.md 第 8 节登记。
 * 只引用上游 Badge 变体，不写死色值。
 */

import { Badge } from "~/components/ui/badge";

export type ExtTone = "info" | "success" | "danger" | "warning" | "muted";

const TONE_VARIANT: Record<ExtTone, "info" | "success" | "destructive" | "warning" | "secondary"> =
  {
    info: "info",
    success: "success",
    danger: "destructive",
    warning: "warning",
    muted: "secondary",
  };

export function ExtStatusBadge({
  tone,
  label,
}: {
  readonly tone: ExtTone;
  readonly label: string;
}) {
  return (
    <Badge size="sm" variant={TONE_VARIANT[tone]}>
      {label}
    </Badge>
  );
}
