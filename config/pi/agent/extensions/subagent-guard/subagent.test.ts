import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { findMissingTasks, retryInstruction } from "./subagent.ts";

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
  it("tells the agent to retry with the complete task", () => {
    const message = retryInstruction([{ agent: "reviewer", where: "subagent" }]);
    assert.match(message, /Retry now with "task" as a TOP-LEVEL argument/);
    assert.match(message, /not inside "options"/);
    assert.match(message, /Do not launch again without a top-level "task"/);
  });
});
