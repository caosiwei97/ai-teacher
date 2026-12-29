import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import {
  ReviewAttemptConflictError,
  ReviewService,
} from "@ai-teacher/shared/services/review-service";
import {
  SubmitReviewResultInputSchema,
  RecordReviewAnswerInputSchema,
  RevealReviewItemInputSchema,
  MarkReviewItemAnsweredInputSchema,
} from "@ai-teacher/shared";

// 复习模式 API（spec §3，迭代 051② + 主题课程化 Phase 1 attempt 生命周期）
// 挂载于 /api/sessions/:sessionId/review
export const reviewRoute = new Hono()
  // 今日到期复习清单（智能推荐，§3.1）—— 全局到期队列，右侧栏在无 attempt 时消费
  .get("/due", async (c) => {
    const sessionId = c.req.param("sessionId");
    if (!sessionId) return c.json({ error: "sessionId is required" }, 400);
    const due = await ReviewService.getDueNodes(sessionId);
    return c.json({ dueNodes: due });
  })
  // 提交复习结果，更新记忆强度（legacy 兼容入口；必须存在当前 ReviewAttempt）
  .post("/result", zValidator("json", SubmitReviewResultInputSchema), async (c) => {
    const sessionId = c.req.param("sessionId");
    if (!sessionId) return c.json({ error: "sessionId is required" }, 400);
    const { nodeId, correct } = c.req.valid("json");
    try {
      const { outcome, attempt } = await ReviewService.recordAnswer(
        sessionId,
        nodeId,
        correct,
      );
      return c.json({ result: outcome, attempt });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unknown error";
      const status = err instanceof ReviewAttemptConflictError ? 409 : 404;
      return c.json({ error: message }, status);
    }
  })
  // 薄弱点汇总（错题本，§3.3 结束输出）
  .get("/summary", async (c) => {
    const sessionId = c.req.param("sessionId");
    if (!sessionId) return c.json({ error: "sessionId is required" }, 400);
    const summary = await ReviewService.getSummary(sessionId);
    return c.json({ summary });
  })
  // ─── Phase 1：复习 attempt 生命周期（spec §7 Phase 1） ───
  // 开始一轮复习 attempt（幂等）：快照到期节点为 scope，逐卡建 new 状态 item
  .post("/start", async (c) => {
    const sessionId = c.req.param("sessionId");
    if (!sessionId) return c.json({ error: "sessionId is required" }, 400);
    try {
      const attempt = await ReviewService.startAttempt(sessionId);
      return c.json(
        attempt
          ? { attempt }
          : { attempt: null, reason: "no_due" },
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unknown error";
      return c.json({ error: message }, 500);
    }
  })
  // 当前进行中的复习 attempt（无则 { attempt: null }）。右侧栏优先消费此状态
  .get("/attempt/current", async (c) => {
    const sessionId = c.req.param("sessionId");
    if (!sessionId) return c.json({ error: "sessionId is required" }, 400);
    const attempt = await ReviewService.getCurrentAttempt(sessionId);
    return c.json({ attempt });
  })
  // 抽认卡翻面：new → revealed（不更新记忆强度）
  .post("/item/reveal", zValidator("json", RevealReviewItemInputSchema), async (c) => {
    const sessionId = c.req.param("sessionId");
    if (!sessionId) return c.json({ error: "sessionId is required" }, 400);
    const { nodeId } = c.req.valid("json");
    try {
      const attempt = await ReviewService.revealItem(sessionId, nodeId);
      return c.json({ attempt });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unknown error";
      const status = err instanceof ReviewAttemptConflictError ? 409 : 404;
      return c.json({ error: message }, status);
    }
  })
  // 抽认卡自评点击：revealed → answered（提交前中间态，不更新记忆强度）
  .post(
    "/item/answered",
    zValidator("json", MarkReviewItemAnsweredInputSchema),
    async (c) => {
      const sessionId = c.req.param("sessionId");
      if (!sessionId) return c.json({ error: "sessionId is required" }, 400);
      const { nodeId, correct, note } = c.req.valid("json");
      try {
        const attempt = await ReviewService.markItemAnswered(
          sessionId,
          nodeId,
          correct,
          note,
        );
        return c.json({ attempt });
      } catch (err) {
        const message = err instanceof Error ? err.message : "Unknown error";
        const status = err instanceof ReviewAttemptConflictError ? 409 : 404;
        return c.json({ error: message }, status);
      }
    },
  )
  // 记录一张复习卡的作答：更新记忆强度 + attempt item 状态机 + 进度计数（抽认卡自评 / 回忆测验共用）
  .post("/answer", zValidator("json", RecordReviewAnswerInputSchema), async (c) => {
    const sessionId = c.req.param("sessionId");
    if (!sessionId) return c.json({ error: "sessionId is required" }, 400);
    const { nodeId, correct, note } = c.req.valid("json");
    try {
      const result = await ReviewService.recordAnswer(
        sessionId,
        nodeId,
        correct,
        note,
      );
      return c.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unknown error";
      const status = err instanceof ReviewAttemptConflictError ? 409 : 404;
      return c.json({ error: message }, status);
    }
  })
  // 结束复习 attempt：置 completed + completedAt + 总结（切回 learning 或复习完成时调用）
  .post("/complete", async (c) => {
    const sessionId = c.req.param("sessionId");
    if (!sessionId) return c.json({ error: "sessionId is required" }, 400);
    const body = await c.req.json().catch(() => ({}));
    const summary =
      typeof body?.summary === "string" ? body.summary : undefined;
    const attempt = await ReviewService.completeAttempt(sessionId, summary);
    return c.json({ attempt });
  });
