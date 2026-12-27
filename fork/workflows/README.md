# fork/workflows/ — 自家 Workflows 脚本

## 文件

| 文件                  | 流程                                                                                                                                        |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `team-feature-dev.ts` | `team-feature-dev`（version 1）：plan → implement（`team-write` 池，limit 1）→ review → blocking > 0 时 fix（同一池）→ 人工闸门 `team-gate` |

## 部署

1. 把 `.ts` 文件放到 Workflows 目录：
   - 默认：`~/.t3/workflows/`
   - 或用环境变量 `T3CODE_WORKFLOWS` 指定的目录。
2. Workflows 需在 Settings → Labs → Workflows 中开启；文件热加载，不用重启服务器。
3. 文件名只能用字母、数字、`-`、`_`、`.`，以 `.ts` 结尾。

## 输入（启动 payload，快照固化）

```json
{
  "teamId": "tm_xxxxxxxx",
  "projectDir": "/abs/path",
  "task": "要完成的任务",
  "roles": {
    "planner": {
      "name": "...",
      "prompt": "...",
      "tools": ["read", "grep"],
      "runtimeMode": "auto",
      "interactionMode": "default",
      "model": null
    },
    "builder": {
      "name": "...",
      "prompt": "...",
      "tools": ["read", "edit", "grep"],
      "runtimeMode": "auto-accept-edits",
      "interactionMode": "default",
      "model": null
    },
    "reviewer": {
      "name": "...",
      "prompt": "...",
      "tools": ["read", "grep"],
      "runtimeMode": "approval-required",
      "interactionMode": "plan",
      "model": {
        "instanceId": "...",
        "model": "...",
        "options": [{ "id": "reasoningEffort", "value": "high" }]
      }
    }
  }
}
```

- `model` 为 `null` 表示用项目默认模型；脚本此时不传模型参数。
- 角色快照由启动方在启动前从角色 md 固化，脚本本身不读文件、不写持久化、不自造重试和状态。
- 闸门选项：`继续` 完成流程返回 `{ "ok": true }`；`暂停`（或超时未答）停止运行，原因「人工闸门暂停」。

## 调试

- CLI：`t3 workflow start team-feature-dev --input '<json>'`；`t3 workflow show <run>` 查看步骤与问题。
- 问题类别：`team-gate`。
- 真引擎测试：`apps/server/src/ext/teamWorkflow.test.ts`。
