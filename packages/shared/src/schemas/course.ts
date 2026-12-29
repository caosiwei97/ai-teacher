import { z } from "zod";
import { UIBlockSchema } from "./ui-block";

export const LessonSection = z.enum([
  "goal",
  "minimal_concept",
  "example",
  "interactive",
  "active_recall",
  "summary",
  "reference",
]);

export const CourseRecord = z.object({
  id: z.string(),
  userId: z.string(),
  title: z.string(),
  normalizedTitle: z.string(),
  sourceId: z.string().nullable(),
  sourceKey: z.string(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

export const LessonBlock = z.object({
  id: z.string(),
  section: LessonSection,
  title: z.string(),
  content: z.string().optional(),
  uiBlock: UIBlockSchema.optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const LessonArtifactRecord = z.object({
  id: z.string(),
  courseId: z.string(),
  sessionId: z.string().nullable(),
  nodeId: z.string(),
  status: z.string().default("ready"),
  version: z.number().int().positive().default(1),
  blocks: z.array(LessonBlock).min(1),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

export const EnsureLessonInput = z.object({
  nodeId: z.string().min(1).optional(),
});

export const EnsureLessonResponse = z.object({
  lesson: LessonArtifactRecord,
});

export type LessonSection = z.infer<typeof LessonSection>;
export type CourseRecord = z.infer<typeof CourseRecord>;
export type LessonBlock = z.infer<typeof LessonBlock>;
export type LessonArtifactRecord = z.infer<typeof LessonArtifactRecord>;
export type EnsureLessonInput = z.infer<typeof EnsureLessonInput>;
export type EnsureLessonResponse = z.infer<typeof EnsureLessonResponse>;
