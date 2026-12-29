import { PrismaClient } from "@prisma/client";

const TEST_DATABASE_URL =
  "postgresql://postgres:postgres@localhost:25432/ai_teacher_test";

async function resetTestDb(prisma: PrismaClient) {
  // 删除顺序遵从外键依赖：session 引用 source + llmConfig + user，须先删 session
  // 可观测性三表为叶子表（无被引用），最先删
  await prisma.toolSpan.deleteMany();
  await prisma.llmGeneration.deleteMany();
  await prisma.turnTrace.deleteMany();
  await prisma.checkpoint.deleteMany();
  await prisma.message.deleteMany();
  await prisma.lessonArtifact.deleteMany();
  await prisma.node.deleteMany();
  await prisma.documentChunk.deleteMany();
  await prisma.roadmap.deleteMany();
  await prisma.interviewResult.deleteMany();
  // Phase 1：复习 attempt（ReviewAttemptItem 经 onDelete:Cascade 随之删除）。sessionId FK 为 RESTRICT，须在 session 前删
  await prisma.reviewAttempt.deleteMany();
  await prisma.session.deleteMany();
  await prisma.course.deleteMany();
  await prisma.source.deleteMany();
  await prisma.llmConfig.deleteMany();
  await prisma.learnerProfile.deleteMany();
  await prisma.user.deleteMany();
}

export default async function globalTeardown() {
  const prisma = new PrismaClient({
    datasources: { db: { url: TEST_DATABASE_URL } },
  });
  await resetTestDb(prisma);
  await prisma.$disconnect();
}
