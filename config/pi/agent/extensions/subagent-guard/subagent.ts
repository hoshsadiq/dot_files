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

/** Feedback is an instruction to retry, not just a description of the failure. */
export function retryInstruction(problems: LaunchProblem[]): string {
  const names = [...new Set(problems.map((item) => item.agent))].join(", ");
  const locations = problems.map((item) => item.where).join(", ");
  return (
    `The subagent launch was not started: ${locations} names ${names} but has no non-empty "task". ` +
    `Retry now with "task" as a TOP-LEVEL argument, not inside "options" and not in "message". ` +
    `Use this shape: {"agent":"${names}","task":"<the complete instruction>","async":false}. ` +
    `Replace the placeholder with the goal, relevant files, checks to run, and where to write the result. ` +
    `Do not launch again without a top-level "task".`
  );
}
