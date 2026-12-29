# AI Teacher 开发协议

## 按 Spec 开发

1. 用 GitHub Issue（Spec）明确目标、范围、非目标和验收场景。
2. 在本地 `.artifacts/plans/<issue-or-slug>.md` 记录计划和验证步骤，不入仓。
3. 从最新 main 创建功能分支，按验收场景实现并运行 `pnpm verify`。
4. 由独立审核者检查提交和验收场景，修复问题后复验。
5. 向 main 提 PR，正文写明 `Closes #n` 和验证结果。将长期结论写入 `docs/设计/`，随 PR 一起评审。

## 按需阅读

- 启动、对话、沙箱与测试故障排查见 `.agents/skills/troubleshooting/SKILL.md`。
- 功能开发、缺陷修复和重构流程见 `.agents/skills/sdd-workflow/SKILL.md`。
- 方案讨论和实施步骤见 `.agents/references/实施纪律.md`。
- 验证、E2E 映射和证据要求见 `.agents/references/质量门控.md`。
- 设计文档更新见 `.agents/references/文档同步规则.md`。
- 配置变更和端口隔离见 `.agents/references/缓存与重启.md`。

## 硬约束

- 禁止直推或强推 main。公开提交前核对仓库内生效的 Git 作者姓名和邮箱为个人身份，检查差异、提交信息和 PR 文本，移除凭据、私有地址、本机路径和无关信息。
- 使用 pnpm workspaces 和命名导出。PostCSS 配置用 `module.exports`。界面使用中文，Tailwind CSS 4 颜色使用 `@theme` 变量。
- 注释只解释设计原因和容易出错的边界，不写迭代编号或修复历史。
- 应用统一读取根目录 `.env`，外部注入优先。密钥不得使用 `VITE_` 前缀。
