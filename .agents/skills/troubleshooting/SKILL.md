---
name: troubleshooting
description: 排查 AI Teacher 启动、端口、数据库、队列、对话、沙箱和验证失败时使用。需要改代码时转入 sdd-workflow。
---

# 故障排查

先记下失败命令、工作区、时间、复现步骤和第一条错误，按下面六类定位。
只读检查优先。不要盲目重装、清库、清队列、停止进程或重复启动 Worker。
记录证据时隐去密钥、连接串、用户内容和本机路径。

## 环境与端口

运行 `pnpm run doctor`。pnpm 10 的 `pnpm doctor` 只检查 pnpm 自身。
核对根目录 .env 与外部注入值，检查三个服务端口和旧软链。
用 Server 的 `GET /health` 确认存活，再单独检查依赖。
并行启动前读[缓存与重启](../../references/缓存与重启.md)。

## Prisma 与迁移漂移

区分 Client 缺失、数据库不可达和迁移不一致。
核对目标库名、Schema、迁移目录与已应用的迁移记录。
生成 Client 不会迁移数据库。不要用 reset 或 drop 掩盖漂移。

## BullMQ、Redis 与 SSE

按 sessionId 和 jobId 查 Server 入队、Worker 取件及任务状态。
核对两端 REDIS_URL 的 DB 和 REDIS_CHANNEL_PREFIX。
Pub/Sub 跨 DB 广播，流和 control 都要带相同环境前缀。
再查 SSE 订阅、代理缓冲、断连和 abort 时序。

## Agent 对话

先看消息状态，再按同一轮请求核对可观测性三表。
TurnTrace 记录整轮，LlmGeneration 记录模型调用，ToolSpan 记录工具调用。
对照时间、错误和最后成功步骤，区分模型、工具与前端展示问题。
已有模型配置以 UI 为准，修改环境变量不会覆盖已保存的配置。

## OpenSandbox、MinIO 与 PTY

先看服务日志和 TCP 探测，不用会创建沙箱的接口探活。
文件问题先区分沙箱工作目录和 MinIO 对象，再查桶配置与权限。
核对当前实例的沙箱 ID、超时和 execd 地址。
检查浏览器 WS 地址、Origin、Vite 代理和上游握手是否返回 101。

## verify 与 E2E

从 `pnpm verify` 首个失败步骤开始，单独复验该步骤。
按[质量门控](../../references/质量门控.md)选择相关 spec，检查截图和首个失败请求。
E2E 固定使用 ai_teacher_test 和 Redis DB 1，确认独占后再执行。
区分服务未启动、测试数据错误和业务断言失败。

## 交接

写明证据、未确认的原因、模拟范围和下一步。
修复按 [sdd-workflow](../sdd-workflow/SKILL.md) 执行，复验原始失败场景。
