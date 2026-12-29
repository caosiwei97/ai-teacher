-- Phase 2 follow-up：兼容已经应用旧版 Phase2 迁移的本地/测试库，补齐 LessonArtifact 归属字段。

ALTER TABLE "LessonArtifact" ADD COLUMN IF NOT EXISTS "courseId" TEXT;
ALTER TABLE "LessonArtifact" ADD COLUMN IF NOT EXISTS "sessionId" TEXT;
ALTER TABLE "LessonArtifact" ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'ready';
ALTER TABLE "LessonArtifact" ADD COLUMN IF NOT EXISTS "version" INTEGER NOT NULL DEFAULT 1;

UPDATE "LessonArtifact" la
SET
  "sessionId" = r."sessionId",
  "courseId" = s."courseId"
FROM "Node" n
JOIN "Roadmap" r ON r."id" = n."roadmapId"
JOIN "Session" s ON s."id" = r."sessionId"
WHERE la."nodeId" = n."id"
  AND (la."sessionId" IS NULL OR la."courseId" IS NULL);

ALTER TABLE "LessonArtifact" ALTER COLUMN "courseId" SET NOT NULL;

CREATE INDEX IF NOT EXISTS "LessonArtifact_courseId_updatedAt_idx" ON "LessonArtifact"("courseId", "updatedAt");
CREATE INDEX IF NOT EXISTS "LessonArtifact_sessionId_idx" ON "LessonArtifact"("sessionId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'LessonArtifact_courseId_fkey'
  ) THEN
    ALTER TABLE "LessonArtifact" ADD CONSTRAINT "LessonArtifact_courseId_fkey"
      FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'LessonArtifact_sessionId_fkey'
  ) THEN
    ALTER TABLE "LessonArtifact" ADD CONSTRAINT "LessonArtifact_sessionId_fkey"
      FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
