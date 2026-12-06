import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { findMissingTasks, retryInstruction } from "./subagent.ts";

/**
 * Keeps malformed launches out of the session's successful examples.
 * Every refusal still blocks; repeated failures change the advice to stop.
 */
export default function (pi: ExtensionAPI) {
  let attempts = 0;

  pi.on("session_start", () => {
    attempts = 0;
  });

  pi.on("tool_call", (event) => {
    if (event.toolName !== "subagent") return;
    const problems = findMissingTasks(event.input as Record<string, unknown>);
    if (problems.length === 0) return;
    attempts++;
    if (attempts > 4) {
      return {
        block: true,
        reason:
          `The subagent launch is still missing "task" after ${attempts} refused attempts. ` +
          `Do not retry or launch a replacement. Tell the operator that the instruction could not be emitted and ask for a fresh session.`,
      };
    }
    return { block: true, reason: retryInstruction(problems) };
  });
}
