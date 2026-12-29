-- Phase 2 follow-up：Course 并发幂等复用键。
-- sourceId 为空时 Postgres unique 会允许重复 NULL，因此用 sourceKey 空串参与唯一键。

ALTER TABLE "Course" ADD COLUMN "normalizedTitle" TEXT;
ALTER TABLE "Course" ADD COLUMN "sourceKey" TEXT NOT NULL DEFAULT '';

UPDATE "Course"
SET
  "normalizedTitle" = lower(trim("title")),
  "sourceKey" = COALESCE("sourceId", '');

ALTER TABLE "Course" ALTER COLUMN "normalizedTitle" SET NOT NULL;

DELETE FROM "Course" c
USING "Course" keeper
WHERE c."id" <> keeper."id"
  AND c."userId" = keeper."userId"
  AND c."normalizedTitle" = keeper."normalizedTitle"
  AND c."sourceKey" = keeper."sourceKey"
  AND (
    keeper."updatedAt" > c."updatedAt"
    OR (keeper."updatedAt" = c."updatedAt" AND keeper."id" < c."id")
  )
  AND NOT EXISTS (
    SELECT 1 FROM "Session" s WHERE s."courseId" = c."id"
  );

UPDATE "Session" s
SET "courseId" = keeper."id"
FROM "Course" c
JOIN "Course" keeper
  ON c."id" <> keeper."id"
  AND c."userId" = keeper."userId"
  AND c."normalizedTitle" = keeper."normalizedTitle"
  AND c."sourceKey" = keeper."sourceKey"
WHERE s."courseId" = c."id"
  AND (
    keeper."updatedAt" > c."updatedAt"
    OR (keeper."updatedAt" = c."updatedAt" AND keeper."id" < c."id")
  );

DELETE FROM "Course" c
USING "Course" keeper
WHERE c."id" <> keeper."id"
  AND c."userId" = keeper."userId"
  AND c."normalizedTitle" = keeper."normalizedTitle"
  AND c."sourceKey" = keeper."sourceKey"
  AND (
    keeper."updatedAt" > c."updatedAt"
    OR (keeper."updatedAt" = c."updatedAt" AND keeper."id" < c."id")
  );

CREATE UNIQUE INDEX "Course_userId_normalizedTitle_sourceKey_key" ON "Course"("userId", "normalizedTitle", "sourceKey");
