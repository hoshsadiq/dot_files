/**
 * Finds child launches that would start without an instruction.
 * Workflow and resume calls are exempt because their task comes from elsewhere.
 */
export interface LaunchProblem {
  agent: string;
  where: string;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function problem(agent: unknown, where: string): LaunchProblem | undefined {
  return text(agent) === "" ? undefined : { agent: text(agent), where };
}

function missingTask(item: unknown, where: string): LaunchProblem | undefined {
  if (!item || typeof item !== "object") return undefined;
  const launch = item as Record<string, unknown>;
  if (text(launch.task) !== "") return undefined;
  return problem(launch.agent, where);
}

/** Every malformed child in a call, including items in parallel batches. */
export function findMissingTasks(input: Record<string, unknown>): LaunchProblem[] {
  if (input.action !== undefined || input.workflow !== undefined || input.resume !== undefined) return [];
  const found: LaunchProblem[] = [];
  const single = missingTask(input, "subagent");
  if (single) found.push(single);
  for (const field of ["parallel", "tasks"]) {
    const items = input[field];
    if (!Array.isArray(items)) continue;
    for (const [index, item] of items.entries()) {
      const issue = missingTask(item, `${field}[${index}]`);
      if (issue) found.push(issue);
    }
  }
  return found;
}

/**
 * Long task strings are dropped during emission and arrive as no task at all,
 * so telling the model to retry with the whole instruction reproduces the
 * failure. Anything past this stays out of the argument.
 */
export const TASK_CHAR_LIMIT = 300;

/** Feedback is an instruction to retry, not just a description of the failure. */
export function retryInstruction(problems: LaunchProblem[]): string {
  const names = [...new Set(problems.map((item) => item.agent))].join(", ");
  const locations = problems.map((item) => item.where).join(", ");
  return (
    `The subagent launch was not started: ${locations} names ${names} but has no non-empty "task". ` +
    `Retry once with "task" as a TOP-LEVEL argument, not inside "options", and keep it under ${TASK_CHAR_LIMIT} characters. ` +
    `A long task string is dropped before it reaches the tool, so retrying with the full text fails the same way. ` +
    `Write the instruction to a file first, then launch with: ` +
    `{"agent":"${names}","task":"Read <path> and do it. Write the result to <path>.","async":true}. ` +
    `If it is already short, use {"agent":"${names}","task":"<the instruction>","async":false}.`
  );
}
