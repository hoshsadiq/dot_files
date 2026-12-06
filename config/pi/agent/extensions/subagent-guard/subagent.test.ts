import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { findMissingTasks, retryInstruction, TASK_CHAR_LIMIT } from "./subagent.ts";

describe("findMissingTasks", () => {
  it("rejects a missing task", () => {
    assert.deepEqual(findMissingTasks({ agent: "reviewer" }), [{ agent: "reviewer", where: "subagent" }]);
  });

  it("rejects empty and whitespace tasks", () => {
    assert.equal(findMissingTasks({ agent: "reviewer", task: "" }).length, 1);
    assert.equal(findMissingTasks({ agent: "reviewer", task: " \n\t " }).length, 1);
  });

  it("allows a real task", () => {
    assert.deepEqual(findMissingTasks({ agent: "reviewer", task: "Check the diff" }), []);
  });

  it("checks each parallel child", () => {
    const problems = findMissingTasks({
      parallel: [{ agent: "reviewer", task: "Check" }, { agent: "explorer" }],
    });
    assert.deepEqual(problems, [{ agent: "explorer", where: "parallel[1]" }]);
  });

  it("checks structured tasks", () => {
    assert.deepEqual(findMissingTasks({ tasks: [{ agent: "reviewer" }] }), [
      { agent: "reviewer", where: "tasks[0]" },
    ]);
  });

  it("leaves workflow and resume calls alone", () => {
    assert.deepEqual(findMissingTasks({ agent: "reviewer", workflow: true }), []);
    assert.deepEqual(findMissingTasks({ agent: "reviewer", resume: "run-id" }), []);
    assert.deepEqual(findMissingTasks({ action: "status", id: "run-id" }), []);
  });

  it("leaves chain steps alone", () => {
    assert.deepEqual(findMissingTasks({ chain: [{ agent: "reviewer" }] }), []);
  });
});

describe("retryInstruction", () => {
  it("names the top-level argument and the size limit", () => {
    const message = retryInstruction([{ agent: "reviewer", where: "subagent" }]);
    assert.match(message, /TOP-LEVEL argument/);
    assert.match(message, /not inside "options"/);
    assert.match(message, new RegExp(`under ${TASK_CHAR_LIMIT} characters`));
  });

  // The old advice said to retry with the complete instruction, which is the
  // text that gets dropped, so the retry failed the same way.
  it("never asks for the full text in the argument", () => {
    const message = retryInstruction([{ agent: "reviewer", where: "subagent" }]);
    assert.doesNotMatch(message, /complete instruction/);
    assert.match(message, /Write the instruction to a file first/);
  });
});
