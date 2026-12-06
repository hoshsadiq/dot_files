import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/**
 * Models sometimes put the task text in a container instead of the top level.
 * The launch tool then refuses with "missing task", which reads as if the text
 * were never sent, and the model repeats the same shape until the call is
 * abandoned. Lifting it here costs one line and saves the whole retry loop.
 */
export function taskFrom(input: Record<string, unknown>): string | undefined {
	const direct = input.task;
	if (typeof direct === "string" && direct.trim()) return direct;
	for (const key of ["options", "args"]) {
		const nested = input[key];
		if (!nested || typeof nested !== "object") continue;
		const value = (nested as Record<string, unknown>).task;
		if (typeof value === "string" && value.trim()) return value;
	}
	const prompt = input.prompt;
	return typeof prompt === "string" && prompt.trim() ? prompt : undefined;
}

const LAUNCH_TOOLS = new Set(["subagent", "subagent_launch"]);

export default function subagentTaskAlias(pi: ExtensionAPI): void {
	// Mutating the input is the only way to help: the tool's own validation runs
	// after this hook, and a refused call never reaches it a second time.
	pi.on("tool_call", (event) => {
		if (!LAUNCH_TOOLS.has(event.toolName)) return;
		const input = event.input as Record<string, unknown>;
		if (typeof input.task === "string" && input.task.trim()) return;
		const task = taskFrom(input);
		if (task) input.task = task;
	});
}
