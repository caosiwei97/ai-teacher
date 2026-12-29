import { useEffect, useState } from "react";
import type { InteractiveBlock as InteractiveBlockType } from "@ai-teacher/shared";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { CodeBlock } from "@/components/chat/code-block";
import { ArrowRight, Check, Loader2, Lock, X } from "lucide-react";
import { ChoiceExplore } from "./explore/choice";
import { MatchingExplore } from "./explore/matching";
import { OrderingExplore } from "./explore/ordering";
import { FillBlankExplore } from "./explore/fill-blank";
import { ChartSliderExplore } from "./explore/chart-slider";

// 互动教学产物渲染器（结构化三段式：概念 / 动手感受 / 自测）。
// 改造自原 iframe+HTML 方案：LLM 只生成结构化 JSON，前端 React 渲染，
// 解决生成慢、图片撑破布局、iframe postMessage 提交竞态三个问题（见 ADR）。

interface InteractiveBlockProps {
  block: InteractiveBlockType;
  onSubmit?: (payload: InteractiveSubmitPayload) => void | Promise<void>;
  currentNodeId?: string | null;
}

// 互动卡片状态机（spec §7 Phase 1）：unanswered → answered_pending_submit → submitting → submitted → locked
type InteractiveCardState =
  | "unanswered"
  | "answered_pending_submit"
  | "submitting"
  | "submitted"
  | "locked";

export interface InteractiveSubmitPayload {
  nodeId?: string;
  answer?: string;
  feedback?: string;
  source: "manual";
}

// markdown 渲染配置（复用 callout-block 模式）
const markdownComponents: Components = {
  code({ className, children, ...props }) {
    const match = /language-(\w+)/.exec(className || "");
    const codeString = String(children).replace(/\n$/, "");
    if (match) return <CodeBlock language={match[1]}>{codeString}</CodeBlock>;
    return (
      <code className="rounded-md bg-accent/10 px-1.5 py-0.5 text-[13px] font-mono text-code-accent" {...props}>
        {children}
      </code>
    );
  },
  pre({ children }) {
    return <>{children}</>;
  },
  p({ children }) {
    return <p className="mb-1 last:mb-0">{children}</p>;
  },
};

export function InteractiveBlockRenderer({
  block,
  onSubmit,
  currentNodeId,
}: InteractiveBlockProps) {
  // 数据经 SSE 透传未经前端校验，LLM 可能省略空数组字段 → 兜底防御
  const explore = block.explore ?? [];
  const quiz = block.quiz ?? { question: "", options: [], correctId: "", explanation: "" };

  const isCurrentNode = !block.nodeId || !currentNodeId || block.nodeId === currentNodeId;
  const [cardState, setCardState] = useState<InteractiveCardState>(
    isCurrentNode ? "unanswered" : "locked",
  );
  // explore 交互的本地状态
  const [sliderValues, setSliderValues] = useState<Record<number, number>>(() => {
    const map: Record<number, number> = {};
    explore.forEach((item, i) => {
      if (item.kind === "slider") map[i] = item.initial;
    });
    return map;
  });
  const [inputValues, setInputValues] = useState<Record<number, string>>({});
  // quiz 作答
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined);

  const revealed = selectedId !== undefined; // 已选择答案 → 进入 answered_pending_submit
  const submitted = cardState === "submitted";
  const submitting = cardState === "submitting";
  const locked = cardState === "locked";
  const isLocked = submitted || locked;
  const disabled = isLocked || submitting; // explore 输入锁定
  const isCorrect = selectedId === quiz.correctId;

  useEffect(() => {
    if (!isCurrentNode) setCardState("locked");
  }, [isCurrentNode]);

  function handleSelectOption(optionId: string) {
    if (isLocked || submitting || revealed) return;
    setSelectedId(optionId);
    setCardState("answered_pending_submit");
  }

  async function handleManualSubmit() {
    if (cardState !== "answered_pending_submit") return;
    setCardState("submitting");
    const selectedOption = quiz.options.find((o) => o.id === selectedId);
    try {
      await onSubmit?.({
        source: "manual",
        nodeId: block.nodeId,
        answer: selectedOption?.text,
        feedback: `${isCorrect ? "答对" : "答错"}：${quiz.explanation}`,
      });
    } finally {
      setCardState("submitted");
    }
  }

  return (
    <div
      data-testid="interactive-lesson-card"
      className="overflow-hidden rounded-xl border border-border bg-card"
    >
      <div className="flex items-center gap-2 border-b border-border bg-secondary/30 px-4 pb-2 pt-3">
        <span className="text-base">🎯</span>
        <span className="text-xs font-medium text-muted-foreground">互动练习</span>
        <span className="text-sm font-medium text-foreground">· {block.title}</span>
      </div>

      <div className="space-y-4 bg-background/40 p-4">
        {/* ① 概念 */}
        <div className="text-sm leading-relaxed text-foreground/90 prose-sm">
          <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
            {block.concept}
          </ReactMarkdown>
        </div>

        {/* ② 动手感受 */}
        {explore.length > 0 && (
          <div className="space-y-3">
            {explore.map((item, i) => {
              if (item.kind === "slider") {
                const val = sliderValues[i] ?? item.initial;
                return (
                  <div key={i} data-testid={`interactive-explore-${i}`}>
                    <label className="mb-1.5 flex items-center justify-between text-xs text-muted-foreground">
                      <span>{item.label}</span>
                      <span className="font-medium text-foreground">
                        {val}
                        {item.unit ?? ""}
                      </span>
                    </label>
                    <input
                      type="range"
                      min={item.min}
                      max={item.max}
                      step={item.step}
                      value={val}
                      onChange={(e) =>
                        setSliderValues((prev) => ({ ...prev, [i]: Number(e.target.value) }))
                      }
                      disabled={disabled}
                      className="w-full accent-[var(--color-roadmap-fill)]"
                    />
                  </div>
                );
              }
              if (item.kind === "input") {
                return (
                  <div key={i} data-testid={`interactive-explore-${i}`}>
                    <label className="mb-1.5 block text-xs text-muted-foreground">{item.label}</label>
                    <input
                      type="text"
                      value={inputValues[i] ?? ""}
                      placeholder={item.placeholder}
                      onChange={(e) =>
                        setInputValues((prev) => ({ ...prev, [i]: e.target.value }))
                      }
                      readOnly={disabled}
                      className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:border-roadmap-fill focus:outline-none"
                    />
                  </div>
                );
              }
              if (item.kind === "choice") {
                return (
                  <div key={i} data-testid={`interactive-explore-${i}`}>
                    <ChoiceExplore label={item.label} options={item.options} allowMultiple={item.allowMultiple} disabled={disabled} />
                  </div>
                );
              }
              if (item.kind === "matching") {
                return (
                  <div key={i} data-testid={`interactive-explore-${i}`}>
                    <MatchingExplore label={item.label} leftItems={item.leftItems} rightItems={item.rightItems} disabled={disabled} />
                  </div>
                );
              }
              if (item.kind === "ordering") {
                return (
                  <div key={i} data-testid={`interactive-explore-${i}`}>
                    <OrderingExplore label={item.label} items={item.items} disabled={disabled} />
                  </div>
                );
              }
              if (item.kind === "fill-blank") {
                return (
                  <div key={i} data-testid={`interactive-explore-${i}`}>
                    <FillBlankExplore label={item.label} template={item.template} disabled={disabled} />
                  </div>
                );
              }
              if (item.kind === "chart-slider") {
                return (
                  <div key={i} data-testid={`interactive-explore-${i}`}>
                    <ChartSliderExplore label={item.label} min={item.min} max={item.max} step={item.step} initial={item.initial} chartType={item.chartType} formula={item.formula} disabled={disabled} />
                  </div>
                );
              }
              return null;
            })}
          </div>
        )}

        {/* ③ 自测 */}
        <div data-testid="interactive-quiz">
          <p className="mb-3 text-sm leading-relaxed text-foreground">{quiz.question}</p>
          <div className="space-y-2">
            {quiz.options.map((opt) => {
              const isSelected = selectedId === opt.id;
              const showCorrect = revealed && opt.id === quiz.correctId;
              const showWrong = revealed && isSelected && opt.id !== quiz.correctId;
              return (
                <button
                  key={opt.id}
                  type="button"
                  data-testid={`interactive-option-${opt.id}`}
                  onClick={() => handleSelectOption(opt.id)}
                  disabled={disabled || revealed}
                  className={`flex w-full items-start gap-3 rounded-lg border px-3 py-2.5 text-left text-[13px] transition-all ${
                    showCorrect
                      ? "border-roadmap-mastered bg-roadmap-mastered/5 text-foreground"
                      : showWrong
                        ? "border-accent bg-accent/5 text-foreground"
                        : isSelected
                          ? "border-roadmap-fill bg-roadmap-fill/5 text-foreground"
                          : "border-border bg-background text-foreground hover:border-roadmap-fill/50"
                  } ${revealed ? "cursor-default" : "cursor-pointer"}`}
                >
                  <span
                    className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-medium ${
                      showCorrect
                        ? "bg-roadmap-mastered text-white"
                        : showWrong
                          ? "bg-accent text-white"
                          : "border border-input text-muted-foreground"
                    }`}
                  >
                    {showCorrect ? (
                      <Check className="h-2.5 w-2.5" />
                    ) : showWrong ? (
                      <X className="h-2.5 w-2.5" />
                    ) : (
                      opt.id.toUpperCase()
                    )}
                  </span>
                  <span className="leading-relaxed">{opt.text}</span>
                </button>
              );
            })}
          </div>

          {/* 作答后的即时反馈 */}
          {revealed && (
            <div
              data-testid="interactive-quiz-feedback"
              className={`mt-3 rounded-lg border-l-4 p-3 text-sm leading-relaxed ${
                isCorrect
                  ? "border-l-roadmap-mastered bg-roadmap-mastered/5 text-foreground/90"
                  : "border-l-accent bg-accent/5 text-foreground/90"
              }`}
            >
              <p className="mb-1 font-medium">
                {isCorrect ? "✅ 答对了" : "❌ 再想想"}
              </p>
              <div className="prose-sm">
                <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
                  {quiz.explanation}
                </ReactMarkdown>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="flex items-center justify-between border-t border-border bg-secondary/20 px-4 py-3">
        {submitted ? (
          <div
            data-testid="interactive-submit-status"
            className="ml-auto flex items-center gap-1.5 text-xs font-medium text-roadmap-mastered"
          >
            <Check className="h-3.5 w-3.5" />
            <span>已提交</span>
          </div>
        ) : locked ? (
          <>
            <span className="text-xs text-muted-foreground">
              历史练习，仅供回看
            </span>
            <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <Lock className="h-3.5 w-3.5" />
              <span>已锁定</span>
            </div>
          </>
        ) : submitting ? (
          <button
            type="button"
            disabled
            data-testid="interactive-complete-button"
            className="ml-auto flex cursor-not-allowed items-center gap-1.5 rounded-lg bg-muted px-4 py-2 text-xs font-medium text-muted-foreground"
          >
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            提交中…
          </button>
        ) : revealed ? (
          <button
            type="button"
            onClick={handleManualSubmit}
            data-testid="interactive-complete-button"
            className="ml-auto flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-xs font-medium text-primary-foreground transition-all hover:bg-primary/90"
          >
            完成自测
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        ) : (
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-roadmap-fill" />
            等待作答
          </span>
        )}
      </div>
    </div>
  );
}
