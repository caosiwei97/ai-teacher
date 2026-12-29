-- 主题课程化 Phase 1：闭环可靠性与 Attempt 生命周期（spec §7 Phase 1）
-- 1) 新增 ReviewAttemptStatus / ReviewItemState enum
-- 2) InterviewResult 演进为 attempt：startedAt / endedAt / scopeNodeIds（不新增平行表）
-- 3) 新增 ReviewAttempt / ReviewAttemptItem model
-- 注：Prisma 误把 rag migration 用 raw SQL 创建的 HNSW 向量索引当 drift 想 DROP，已手动移除
--    （已知 Prisma+pgvector 模式，同 add_video_source/add_review_mode/add_interview）

-- CreateEnum
CREATE TYPE "ReviewAttemptStatus" AS ENUM ('in_progress', 'completed', 'abandoned');

-- CreateEnum
CREATE TYPE "ReviewItemState" AS ENUM ('new', 'revealed', 'answered', 'submitted');

-- AlterTable: InterviewResult 演进为 attempt（startedAt 老数据 default now 兜底，scopeNodeIds 默认空数组）
ALTER TABLE "InterviewResult" ADD COLUMN     "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "endedAt" TIMESTAMP(3),
ADD COLUMN     "scopeNodeIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- CreateTable: ReviewAttempt（复习 attempt 生命周期 + 范围快照 + 进度计数）
CREATE TABLE "ReviewAttempt" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "status" "ReviewAttemptStatus" NOT NULL DEFAULT 'in_progress',
    "scopeNodeIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "answeredCount" INTEGER NOT NULL DEFAULT 0,
    "correctCount" INTEGER NOT NULL DEFAULT 0,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "summary" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReviewAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable: ReviewAttemptItem（复习卡片状态机 new→revealed→answered→submitted）
CREATE TABLE "ReviewAttemptItem" (
    "id" TEXT NOT NULL,
    "reviewAttemptId" TEXT NOT NULL,
    "nodeId" TEXT NOT NULL,
    "state" "ReviewItemState" NOT NULL DEFAULT 'new',
    "correct" BOOLEAN,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReviewAttemptItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ReviewAttempt_sessionId_idx" ON "ReviewAttempt"("sessionId");

-- CreateIndex
CREATE INDEX "ReviewAttemptItem_reviewAttemptId_idx" ON "ReviewAttemptItem"("reviewAttemptId");

-- CreateIndex：一轮 attempt 内每节点唯一（避免重复卡片）
CREATE UNIQUE INDEX "ReviewAttemptItem_reviewAttemptId_nodeId_key" ON "ReviewAttemptItem"("reviewAttemptId", "nodeId");

-- AddForeignKey
ALTER TABLE "ReviewAttempt" ADD CONSTRAINT "ReviewAttempt_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewAttemptItem" ADD CONSTRAINT "ReviewAttemptItem_reviewAttemptId_fkey" FOREIGN KEY ("reviewAttemptId") REFERENCES "ReviewAttempt"("id") ON DELETE CASCADE ON UPDATE CASCADE;
