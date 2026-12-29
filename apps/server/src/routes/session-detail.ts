import { Hono } from "hono";
import { z } from 'zod';
import { zValidator } from "@hono/zod-validator";
import { prisma } from "@ai-teacher/db";
import { ProfileService } from "@ai-teacher/shared/services/profile-service";
import { CourseService } from "../services/course";

const updateSessionSchema = z.object({
  status: z.enum(["active", "completed", "archived"]).optional(),
  activeMode: z.enum(["learning", "review", "interview"]).optional(),
});

const sessionIncludes = {
  course: {
    include: {
      sessions: {
        orderBy: { updatedAt: "desc" },
        select: {
          id: true,
          topic: true,
          status: true,
          activeMode: true,
          createdAt: true,
          updatedAt: true,
          reviewAttempts: {
            orderBy: { createdAt: "desc" },
            select: {
              id: true,
              status: true,
              answeredCount: true,
              correctCount: true,
              startedAt: true,
              completedAt: true,
            },
          },
          interviewResults: {
            orderBy: { createdAt: "desc" },
            select: {
              id: true,
              status: true,
              difficulty: true,
              totalScore: true,
              startedAt: true,
              endedAt: true,
            },
          },
        },
      },
    },
  },
  source: {
    select: {
      id: true,
      title: true,
      type: true,
    },
  },
  messages: {
    orderBy: { createdAt: "asc" },
  },
  roadmap: {
    include: {
      nodes: {
        orderBy: { index: "asc" },
      },
    },
  },
  user: {
    include: {
      profile: true,
    },
  },
} as const;

async function updateProfileAfterCompletion(
  userId: string,
  session: {
    topic: string;
    roadmap: {
      nodes: Array<{
        title: string;
        status: string;
        masteryScore: number;
      }>;
    } | null;
  },
) {
  try {
    const nodes = session.roadmap?.nodes ?? [];
    const masteredNodes = nodes.filter((n) => n.status === "mastered").map((n) => n.title);
    const unmasteredNodes = nodes
      .filter((n) => n.status !== "mastered")
      .map((n) => n.title);

    await ProfileService.updateAfterSession(userId, {
      topic: session.topic,
      masteredNodes,
      totalNodes: nodes.length,
      strengths: masteredNodes,
      weaknesses: unmasteredNodes,
      date: new Date().toISOString(),
    });
  } catch (error) {
    console.error("[sessions] failed to update profile", error);
  }
}

export const sessionDetailRoute = new Hono()
  .get("/", async (c) => {
    const sessionId = c.req.param("sessionId");

    const session = await prisma.session.findUnique({
      where: { id: sessionId },
      include: sessionIncludes,
    });

    if (!session) {
      return c.json({ error: "Session not found" }, 404);
    }

    return c.json({ session });
  })
  .get("/lesson/current", async (c) => {
    const sessionId = c.req.param("sessionId");
    if (!sessionId) {
      return c.json({ error: "Session not found" }, 404);
    }

    try {
      const lesson = await CourseService.ensureCurrentLesson(sessionId);
      return c.json({ lesson });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unknown error";
      const status = message === "Session not found" ? 404 : 400;
      return c.json({ error: message }, status);
    }
  })
  .post("/lesson/current", async (c) => {
    const sessionId = c.req.param("sessionId");
    if (!sessionId) {
      return c.json({ error: "Session not found" }, 404);
    }

    try {
      const lesson = await CourseService.ensureCurrentLesson(sessionId);
      return c.json({ lesson });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unknown error";
      const status = message === "Session not found" ? 404 : 400;
      return c.json({ error: message }, status);
    }
  })
  .get("/lesson/:nodeId", async (c) => {
    const sessionId = c.req.param("sessionId");
    const nodeId = c.req.param("nodeId");

    const node = await prisma.node.findFirst({
      where: {
        id: nodeId,
        roadmap: {
          sessionId,
        },
      },
      select: { id: true },
    });

    if (!node) {
      return c.json({ error: "Node not found for session" }, 404);
    }

    const lesson = await CourseService.ensureLessonForNode(nodeId);
    return c.json({ lesson });
  })
  .patch("/", zValidator("json", updateSessionSchema), async (c) => {
    const sessionId = c.req.param("sessionId");
    const parsed = c.req.valid("json");

    const existingSession = await prisma.session.findUnique({
      where: { id: sessionId },
      select: { id: true, status: true, userId: true },
    });

    if (!existingSession) {
      return c.json({ error: "Session not found" }, 404);
    }

    const session = await prisma.session.update({
      where: { id: sessionId },
      data: {
        ...(parsed.status ? { status: parsed.status } : {}),
        ...(parsed.activeMode ? { activeMode: parsed.activeMode } : {}),
      },
      include: sessionIncludes,
    });

    if (
      parsed.status === "completed" &&
      existingSession.status !== "completed"
    ) {
      void updateProfileAfterCompletion(existingSession.userId, session);
    }

    return c.json({ session });
  })
  .delete("/", async (c) => {
    const sessionId = c.req.param("sessionId");

    const session = await prisma.session.findUnique({
      where: { id: sessionId },
      select: { id: true },
    });

    if (!session) {
      return c.json({ error: "Session not found" }, 404);
    }

    const archivedSession = await prisma.session.update({
      where: { id: sessionId },
      data: {
        status: "archived",
      },
      select: {
        id: true,
        status: true,
      },
    });

    return c.json({ success: true, session: archivedSession });
  });
