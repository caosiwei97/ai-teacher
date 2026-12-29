import { UIBlockSchema, type UIBlock } from "@ai-teacher/shared";
import type { LessonArtifact, LessonSection } from "@/lib/api-client";
import { MessageContent } from "@/components/ui-blocks";
import type { InteractiveSubmitPayload } from "@/components/ui-blocks/interactive-block";
import { BookOpen, CheckCircle2, Lightbulb, ListChecks, MessageCircleQuestion, Quote, Sparkles } from "lucide-react";

interface LessonArtifactViewProps {
  lesson: LessonArtifact;
  onInteractiveSubmit?: (payload: InteractiveSubmitPayload) => void;
  currentNodeId?: string | null;
}

interface NormalizedSection {
  key: string;
  type: string;
  title: string;
  content?: string;
  uiBlocks?: UIBlock[];
}

const sectionMeta: Record<string, { title: string; icon: typeof BookOpen }> = {
  goal: { title: "本节目标", icon: CheckCircle2 },
  concept: { title: "最小概念", icon: Lightbulb },
  minimal_concept: { title: "最小概念", icon: Lightbulb },
  example: { title: "具体例子", icon: BookOpen },
  interactive: { title: "互动练习", icon: ListChecks },
  recall: { title: "主动回忆", icon: MessageCircleQuestion },
  active_recall: { title: "主动回忆", icon: MessageCircleQuestion },
  summary: { title: "今天的 win", icon: Sparkles },
  reference: { title: "参考资料", icon: Quote },
};

function isUIBlockArray(value: unknown): value is UIBlock[] {
  return Array.isArray(value) && value.every((item) => UIBlockSchema.safeParse(item).success);
}

function normalizeBlocks(section: LessonSection): UIBlock[] | undefined {
  if (isUIBlockArray(section.uiBlocks)) return section.uiBlocks;
  if (isUIBlockArray(section.blocks)) return section.blocks;
  const parsedSingleBlock = UIBlockSchema.safeParse(section.uiBlock);
  if (parsedSingleBlock.success) return [parsedSingleBlock.data];
  return undefined;
}

function normalizeSectionType(section: LessonSection): string {
  const type = section.type ?? section.section ?? "content";
  if (type === "minimal_concept") return "concept";
  if (type === "active_recall") return "recall";
  return type;
}

function normalizeSections(lesson: LessonArtifact): NormalizedSection[] {
  const sections: NormalizedSection[] = [];

  const sourceSections = lesson.sections ?? (
    Array.isArray(lesson.blocks) &&
    lesson.blocks.every((block) => typeof block === "object" && block !== null && ("section" in block || "type" in block))
      ? lesson.blocks as LessonSection[]
      : []
  );

  for (const [index, section] of sourceSections.entries()) {
    const type = normalizeSectionType(section);
    const meta = sectionMeta[type] ?? { title: section.title ?? "课程内容", icon: BookOpen };
    sections.push({
      key: section.id ?? `${type}-${index}`,
      type,
      title: section.title ?? meta.title,
      content: section.content,
      uiBlocks: normalizeBlocks(section),
    });
  }

  if (sections.length > 0) return sections;

  if (lesson.goal || lesson.objectives?.length) {
    sections.push({
      key: "goal",
      type: "goal",
      title: sectionMeta.goal.title,
      content: lesson.goal ?? lesson.objectives?.map((item) => `- ${item}`).join("\n"),
    });
  }
  if (lesson.minimalConcept) {
    sections.push({
      key: "concept",
      type: "concept",
      title: sectionMeta.concept.title,
      content: lesson.minimalConcept,
    });
  }
  for (const [index, example] of (lesson.examples ?? []).entries()) {
    sections.push({
      key: `example-${index}`,
      type: "example",
      title: typeof example === "string" ? sectionMeta.example.title : example.title ?? sectionMeta.example.title,
      content: typeof example === "string" ? example : example.content,
    });
  }
  if (isUIBlockArray(lesson.uiBlocks) || isUIBlockArray(lesson.blocks)) {
    sections.push({
      key: "interactive",
      type: "interactive",
      title: sectionMeta.interactive.title,
      uiBlocks: isUIBlockArray(lesson.uiBlocks) ? lesson.uiBlocks : isUIBlockArray(lesson.blocks) ? lesson.blocks : undefined,
    });
  }
  if (lesson.activeRecall) {
    sections.push({
      key: "recall",
      type: "recall",
      title: sectionMeta.recall.title,
      content: Array.isArray(lesson.activeRecall) ? lesson.activeRecall.map((item) => `- ${item}`).join("\n") : lesson.activeRecall,
    });
  }
  if (lesson.summary) {
    sections.push({
      key: "summary",
      type: "summary",
      title: sectionMeta.summary.title,
      content: lesson.summary,
    });
  }
  if (lesson.references?.length) {
    sections.push({
      key: "reference",
      type: "reference",
      title: sectionMeta.reference.title,
      content: lesson.references
        .map((ref) => {
          if (typeof ref === "string") return `- ${ref}`;
          if (ref.url) return `- [${ref.title ?? ref.url}](${ref.url})`;
          return `- ${ref.title ?? ref.content ?? ""}`;
        })
        .join("\n"),
    });
  }

  return sections;
}

export function LessonArtifactView({
  lesson,
  onInteractiveSubmit,
  currentNodeId,
}: LessonArtifactViewProps) {
  const sections = normalizeSections(lesson);

  return (
    <article data-testid="lesson-artifact" className="mx-auto w-full max-w-4xl px-5 py-6">
      <header className="border-b border-border pb-5">
        <div className="mb-3 inline-flex items-center gap-2 rounded-md bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary">
          <BookOpen className="h-3.5 w-3.5" />
          当前课程节
        </div>
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">
          {lesson.title ?? "当前课程节"}
        </h1>
      </header>

      <div className="mt-5 space-y-4">
        {sections.map((section) => {
          const meta = sectionMeta[section.type] ?? { title: section.title, icon: BookOpen };
          const Icon = meta.icon;
          return (
            <section
              key={section.key}
              data-testid={`lesson-section-${section.type}`}
              className="rounded-lg border border-border bg-card p-4"
            >
              <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-foreground">
                <Icon className="h-4 w-4 text-primary" />
                {section.title}
              </h2>
              {section.content && (
                <div className="text-sm leading-6 text-card-foreground">
                  <MessageContent content={section.content} />
                </div>
              )}
              {section.uiBlocks && section.uiBlocks.length > 0 && (
                <div className="mt-3">
                  <MessageContent
                    content=""
                    uiBlocks={section.uiBlocks}
                    onInteractiveSubmit={onInteractiveSubmit}
                    currentNodeId={currentNodeId}
                  />
                </div>
              )}
            </section>
          );
        })}
      </div>
    </article>
  );
}
