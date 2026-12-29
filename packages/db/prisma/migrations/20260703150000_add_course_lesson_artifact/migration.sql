-- 主题课程化 Phase 2：Course 聚合 + LessonArtifact 持久化

CREATE TABLE "Course" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "sourceId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Course_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "LessonArtifact" (
    "id" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "sessionId" TEXT,
    "nodeId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ready',
    "version" INTEGER NOT NULL DEFAULT 1,
    "blocks" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LessonArtifact_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Course_userId_updatedAt_idx" ON "Course"("userId", "updatedAt");
CREATE INDEX "Course_userId_title_idx" ON "Course"("userId", "title");
CREATE INDEX "LessonArtifact_courseId_updatedAt_idx" ON "LessonArtifact"("courseId", "updatedAt");
CREATE INDEX "LessonArtifact_sessionId_idx" ON "LessonArtifact"("sessionId");
CREATE UNIQUE INDEX "LessonArtifact_nodeId_key" ON "LessonArtifact"("nodeId");

ALTER TABLE "Course" ADD CONSTRAINT "Course_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Course" ADD CONSTRAINT "Course_sourceId_fkey"
  FOREIGN KEY ("sourceId") REFERENCES "Source"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "LessonArtifact" ADD CONSTRAINT "LessonArtifact_nodeId_fkey"
  FOREIGN KEY ("nodeId") REFERENCES "Node"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LessonArtifact" ADD CONSTRAINT "LessonArtifact_courseId_fkey"
  FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "LessonArtifact" ADD CONSTRAINT "LessonArtifact_sessionId_fkey"
  FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Session" ADD COLUMN "courseId" TEXT;

INSERT INTO "Course" ("id", "userId", "title", "sourceId", "createdAt", "updatedAt")
SELECT
  'course_' || md5("userId" || '|' || "topic" || '|' || COALESCE("sourceId", '')),
  "userId",
  "topic",
  "sourceId",
  MIN("createdAt"),
  MAX("updatedAt")
FROM "Session"
GROUP BY "userId", "topic", "sourceId";

UPDATE "Session" AS s
SET "courseId" = c."id"
FROM "Course" AS c
WHERE c."userId" = s."userId"
  AND c."title" = s."topic"
  AND (
    (c."sourceId" IS NULL AND s."sourceId" IS NULL)
    OR c."sourceId" = s."sourceId"
  );

ALTER TABLE "Session" ALTER COLUMN "courseId" SET NOT NULL;
CREATE INDEX "Session_courseId_idx" ON "Session"("courseId");
ALTER TABLE "Session" ADD CONSTRAINT "Session_courseId_fkey"
  FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
