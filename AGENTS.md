# RimCombo 协作约定

本仓库是 RimCombo（环世界模组组合管理器）的独立项目仓库。产品名统一写作 RimCombo。issue 存放在 GitHub Issues（`Estrella6066773/RimCombo`），用 `gh` CLI 操作。

## 标签

只使用下表中的标签，不要自造：

| 标签 | 含义 |
| --- | --- |
| `ready-for-agent` | 描述完整、有验收条件，AI 可以独立完成并交付 |
| `ready-for-human` | 只能人做：产品决策、账号操作、实机验证等 |
| `enhancement` | 新增功能或改进 |
| `bug` | 已有行为错误 |
| `documentation` | 文档补充或修订 |
| `accessibility` | 无障碍：键盘操作、焦点管理、对比度、读屏语义 |
| `wontfix` | 不打算处理 |

## 流程

- 认领：`gh issue edit <n> --add-assignee '@me'`（PowerShell 里必须给 `@me` 加单引号）。
- 关单：先 `gh issue comment <n> --body "..."` 写结果，再 `gh issue close <n>`。
- 没有验收条件的 issue 不许开工；验收必须能用命令或肉眼一次判定（如 `rg` 命中 0 处、命令通过、指定界面状态存在）。

## Issue 正文模板

```markdown
## 来源

<依据的文档、代码位置或上游链接>

## 详情

<现状、缺口或待定决策>

## 验收

<可机械核对的判据>

## 其他

<选填：拆分、阻塞关系、风险、关联 issue>
```

## 验证

提交前跑 `npm run lint` 与 `npm run build`，二者都必须通过。

## 打包

给使用者交付单一 exe 时，跑 `npm run pack:exe`。步骤、产物路径和网页版验收设置见 [`README.md`](README.md) 的「打包工作流」。
