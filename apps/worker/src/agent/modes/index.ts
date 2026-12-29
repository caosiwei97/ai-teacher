import { dialogue } from "./dialogue";
import { review } from "./review";
import { interview } from "./interview";
import type { ModePolicy, TurnInput, TurnMode } from "./policy";

const policies: Record<
  Exclude<TurnMode, "whiteboard">,
  (input: TurnInput) => ModePolicy
> = { dialogue, review, interview };
export function resolveModePolicy(
  activeMode: "learning" | "review" | "interview",
  input: TurnInput,
) {
  return policies[activeMode === "learning" ? "dialogue" : activeMode](input);
}
