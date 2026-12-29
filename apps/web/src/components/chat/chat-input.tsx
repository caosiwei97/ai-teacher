import { useState } from "react";
import { ArrowUp, Lightbulb, Square, ChevronDown } from "lucide-react";
import { ModeSelector, type TeachingMode } from "./mode-selector";
import { SourceUploadPanel } from "./source-upload-panel";
import { TokenMeter } from "./token-meter";
import type { ContextInfo, TokenUsage } from "@/hooks/use-chat-stream";

interface LlmConfigOption {
  id: string;
  provider: string;
  defaultModel: string;
  isDefault: boolean;
}

interface ChatInputProps {
  value: string;
  onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => void;
  onSubmit: (e: React.FormEvent) => void;
  onStop: () => void;
  isLoading: boolean;
  disabled?: boolean;
  isSuggesting?: boolean;
  suggestion?: string;
  onSuggest?: () => void;
  onApplySuggestion?: () => void;
  onDismissSuggestion?: () => void;
  teachingMode?: TeachingMode;
  onTeachingModeChange?: (mode: TeachingMode) => void;
  currentModel?: string;
  llmConfigs?: LlmConfigOption[];
  selectedConfigId?: string;
  onModelChange?: (configId: string) => void;
  /** 无边框模式：落地页等非底部栏场景用，去掉 border-t + p-5 外框 */
  frameless?: boolean;
  /** 建议回复按钮只在具体会话页出现；落地页复用输入框但不展示 */
  showSuggestButton?: boolean;
  /** Token 用量信息 */
  tokenUsage?: TokenUsage;
  contextInfo?: ContextInfo | null;
  /** 模式级 loading 文案：覆盖默认「回答中…」。复习/面试等 attempt-scoped 动作不应显示泛化「回答中…」 */
  loadingLabel?: string;
}

export function ChatInput({
  value,
  onChange,
  onSubmit,
  onStop,
  isLoading,
  disabled,
  isSuggesting,
  suggestion,
  onSuggest,
  onApplySuggestion,
  onDismissSuggestion,
  teachingMode = "warm",
  onTeachingModeChange,
  currentModel,
  llmConfigs,
  selectedConfigId,
  onModelChange,
  frameless,
  showSuggestButton,
  tokenUsage,
  contextInfo,
  loadingLabel,
}: ChatInputProps) {
  const [modelOpen, setModelOpen] = useState(false);
  const shouldShowSuggestion = showSuggestButton && onSuggest;
  const showTokenMeter =
    tokenUsage && (tokenUsage.input > 0 || contextInfo?.needsCompaction);

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.nativeEvent.isComposing || e.key !== "Enter" || e.shiftKey) return;
    e.preventDefault();
    if (value.trim()) {
      onSubmit(e);
    }
  }

  return (
    <div
      className={frameless ? "" : "border-t border-border p-5"}
      style={{ viewTransitionName: "chat-input-shell" } as React.CSSProperties}
    >
      {disabled && (
        <div className="mx-auto mb-2 max-w-3xl rounded-lg bg-amber-500/10 px-3 py-2 text-center text-xs text-amber-500">
          请先在
          <a
            href="/settings"
            className="underline font-medium hover:text-amber-400"
          >
            设置页
          </a>
          配置模型后再开始对话
        </div>
      )}
      <form onSubmit={onSubmit} className="mx-auto max-w-3xl">
        <div
          data-testid="chat-composer"
          className="rounded-[16px] border border-[var(--color-chat-input-border)] bg-[var(--color-chat-input-bg)] transition-[border-color,box-shadow] duration-200 ease-in-out focus-within:border-[var(--color-chat-input-focus)] focus-within:shadow-[0_0_0_3px_color-mix(in_srgb,var(--color-ring)_25%,transparent)]"
        >
          <textarea
            value={value}
            onChange={onChange}
            onKeyDown={handleKeyDown}
            placeholder={disabled ? "请先配置模型…" : "写下你的思考…"}
            disabled={disabled}
            rows={1}
            className="block w-full resize-none bg-transparent px-5 pt-4 pb-2 text-[16px] leading-relaxed text-[var(--color-chat-input-text)] placeholder:text-[var(--color-chat-input-placeholder)] focus:outline-none focus-visible:shadow-none focus-visible:ring-0"
            style={{ minHeight: "64px", maxHeight: "280px" }}
            onInput={(e) => {
              const el = e.currentTarget;
              el.style.height = "auto";
              el.style.height = `${Math.min(el.scrollHeight, 280)}px`;
            }}
          />
          <div
            data-testid="chat-composer-toolbar"
            className="flex min-h-13 flex-wrap items-center justify-between gap-2 px-3 pb-3"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-1">
              {onTeachingModeChange && (
                <ModeSelector
                  value={teachingMode}
                  onChange={onTeachingModeChange}
                />
              )}
              <SourceUploadPanel />
            </div>
            <div className="ml-auto flex shrink-0 items-center gap-1">
              {showTokenMeter && tokenUsage && (
                <div className="group relative">
                  <button
                    type="button"
                    className="flex h-10 w-10 items-center justify-center rounded-[10px] text-[var(--color-chat-input-placeholder)] transition-colors hover:bg-white/10 hover:text-[var(--color-chat-input-text)]"
                    aria-label="查看 Prompt 上下文"
                    aria-haspopup="dialog"
                    aria-controls="prompt-context-popover"
                  >
                    <svg
                      width="18"
                      height="18"
                      viewBox="0 0 20 20"
                      aria-hidden="true"
                      className="shrink-0 -rotate-90"
                    >
                      <circle
                        cx="10"
                        cy="10"
                        r="7"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        className="text-border opacity-50"
                      />
                      {(() => {
                        const contextWindow = tokenUsage.contextWindow;
                        const usedPercent = contextWindow
                          ? Math.min(
                              100,
                              Math.round(
                                (tokenUsage.input / contextWindow) * 100,
                              ),
                            )
                          : null;
                        const radius = 7;
                        const circumference = 2 * Math.PI * radius;
                        const usedArc =
                          usedPercent === null
                            ? 0
                            : (usedPercent / 100) * circumference;

                        return usedPercent !== null ? (
                          <circle
                            cx="10"
                            cy="10"
                            r={radius}
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeDasharray={`${usedArc} ${circumference}`}
                            strokeLinecap="round"
                            className="text-primary"
                          />
                        ) : null;
                      })()}
                    </svg>
                  </button>
                  <div className="absolute bottom-full left-1/2 z-50 hidden -translate-x-1/2 pb-2 group-hover:block group-focus-within:block">
                    <div className="relative">
                      <div className="absolute -bottom-1.5 left-1/2 h-3 w-3 -translate-x-1/2 rotate-45 border-b border-r border-border bg-card" />
                      <div className="rounded-xl border border-border bg-card shadow-lg">
                        <TokenMeter
                          usage={tokenUsage}
                          contextInfo={contextInfo ?? null}
                        />
                      </div>
                    </div>
                  </div>
                </div>
              )}
              {currentModel && (
                <div className="relative">
                  <button
                    type="button"
                    disabled={isLoading}
                    onClick={() =>
                      !isLoading &&
                      llmConfigs &&
                      llmConfigs.length > 1 &&
                      setModelOpen(!modelOpen)
                    }
                    className={`flex items-center gap-1 rounded-[8px] px-2 py-1 text-[11px] text-[var(--color-chat-input-placeholder)] transition-colors hover:bg-white/10 hover:text-[var(--color-chat-input-text)] ${isLoading ? "opacity-50 cursor-not-allowed" : ""}`}
                  >
                    {isLoading ? loadingLabel ?? "回答中…" : currentModel}
                    {!isLoading && llmConfigs && llmConfigs.length > 1 && (
                      <ChevronDown className="h-2.5 w-2.5" />
                    )}
                  </button>
                  {modelOpen && llmConfigs && llmConfigs.length > 1 && (
                    <>
                      <div
                        className="fixed inset-0 z-40"
                        onClick={() => setModelOpen(false)}
                      />
                      <div
                        className="absolute right-0 bottom-full z-50 mb-1 rounded-lg border border-border bg-popover p-1 shadow-lg"
                        style={{ minWidth: "160px" }}
                      >
                        {llmConfigs.map((config) => (
                          <button
                            key={config.id}
                            type="button"
                            onClick={() => {
                              onModelChange?.(config.id);
                              setModelOpen(false);
                            }}
                            className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors ${
                              config.id === selectedConfigId
                                ? "bg-primary/10 text-primary"
                                : "text-muted-foreground hover:bg-secondary hover:text-foreground"
                            }`}
                          >
                            <span className="flex-1 truncate">
                              {config.defaultModel}
                            </span>
                            {config.isDefault && (
                              <span className="text-[10px] text-muted-foreground">
                                默认
                              </span>
                            )}
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              )}
              {shouldShowSuggestion && (
                <button
                  type="button"
                  onClick={onSuggest}
                  disabled={isSuggesting || isLoading}
                  aria-label="推荐回答"
                  title={isLoading ? "回复生成中" : "推荐回答"}
                  data-testid="suggest-reply-button"
                  className="flex h-10 w-10 items-center justify-center rounded-[10px] text-[var(--color-chat-input-placeholder)] transition-colors hover:bg-white/10 hover:text-[var(--color-chat-input-text)] disabled:opacity-50"
                >
                  <Lightbulb className="h-4 w-4" />
                </button>
              )}
              {isLoading ? (
                <button
                  type="button"
                  onClick={onStop}
                  className="flex h-10 w-10 items-center justify-center rounded-[10px] bg-destructive text-destructive-foreground transition-colors hover:bg-destructive/90"
                >
                  <Square className="h-3.5 w-3.5" />
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!value.trim() || disabled}
                  className="flex h-10 w-10 items-center justify-center rounded-[10px] bg-primary text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-40"
                >
                  <ArrowUp className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        </div>

        {suggestion && (
          <div className="mt-2 flex items-center gap-2 rounded-xl border border-roadmap-fill/30 bg-roadmap-fill/5 px-3 py-2">
            <Lightbulb className="h-4 w-4 shrink-0 text-roadmap-fill" />
            <span className="text-xs text-muted-foreground">{suggestion}</span>
            <button
              type="button"
              onClick={onApplySuggestion}
              className="shrink-0 rounded-md bg-primary px-2 py-0.5 text-xs font-medium text-primary-foreground hover:bg-primary/90"
            >
              采用
            </button>
            <button
              type="button"
              onClick={onDismissSuggestion}
              className="shrink-0 text-xs text-muted-foreground hover:text-foreground"
            >
              ✕
            </button>
          </div>
        )}
      </form>
    </div>
  );
}
