
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

interface RoadmapNodeProps {
  index?: number;
  title: string;
  status: "mastered" | "in_progress" | "not_started";
  masteryScore: number;
  isLast?: boolean;
  /** 是否为当前选中节点（高亮描边） */
  isSelected?: boolean;
  /** 点击节点回调；不传则节点不可点击 */
  onClick?: () => void;
}

export function RoadmapNode({ title, status, masteryScore, isLast, isSelected, onClick }: RoadmapNodeProps) {
  const clickable = !!onClick;
  return (
    <div className="flex gap-3">
      <div className="flex flex-col items-center">
        <div
          className={cn(
            "flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 transition-colors",
            status === "mastered"
              ? "border-roadmap-mastered bg-roadmap-mastered"
              : status === "in_progress"
                ? "border-roadmap-active bg-roadmap-active/10"
                : "border-roadmap-idle/40 bg-transparent",
          )}
        >
          {status === "mastered" && <Check className="h-3 w-3 text-white" />}
          {status === "in_progress" && (
            <div className="h-2 w-2 rounded-full bg-roadmap-active" />
          )}
        </div>
        {!isLast && (
          <div
            className={cn(
              "w-0.5 flex-1 transition-colors",
              status === "mastered" ? "bg-roadmap-mastered" : "bg-roadmap-track",
            )}
          />
        )}
      </div>

      <div
        data-testid="roadmap-node"
        className={cn(
          "flex-1 pb-4 pt-0.5 transition-all",
          status === "in_progress" && "-mt-px",
          clickable && "cursor-pointer",
        )}
      >
        <button
          type="button"
          disabled={!clickable}
          onClick={onClick}
          aria-label={`知识点：${title}`}
          className={cn(
            "w-full rounded-lg px-3 py-2 text-left transition-all duration-150",
            status === "in_progress" && !isSelected && "bg-roadmap-active/8 ring-1 ring-roadmap-active/20",
            isSelected && "bg-primary/10 ring-1 ring-primary/40",
            clickable && !isSelected && "hover:bg-primary/8 hover:translate-x-0.5",
          )}
        >
          <p
            className={cn(
              "text-[13px] leading-snug",
              status === "mastered"
                ? "font-medium text-roadmap-mastered"
                : status === "in_progress"
                  ? "font-medium text-foreground"
                  : "text-muted-foreground",
            )}
          >
            {title}
          </p>
          {status === "in_progress" && masteryScore > 0 && (
            <div className="mt-2 flex items-center gap-2">
              <div className="h-1 flex-1 rounded-full bg-roadmap-track">
                <div
                  className="h-1 rounded-full bg-roadmap-active transition-all duration-500"
                  style={{ width: `${masteryScore}%` }}
                />
              </div>
              <span className="text-[11px] font-medium text-roadmap-active">{masteryScore}%</span>
            </div>
          )}
        </button>
      </div>
    </div>
  );
}
