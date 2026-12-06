import { test } from "node:test";
import assert from "node:assert/strict";

import { taskFrom } from "./index.ts";

test("keeps a task that is already at the top level", () => {
	assert.equal(taskFrom({ task: "review lane 1" }), "review lane 1");
});

test("lifts a task nested under options", () => {
	assert.equal(taskFrom({ options: { task: "review lane 2", lane: "qa" } }), "review lane 2");
});

test("lifts a task nested under args", () => {
	assert.equal(taskFrom({ args: { task: "review lane 3" } }), "review lane 3");
});

test("falls back to a prompt", () => {
	assert.equal(taskFrom({ prompt: "review lane 4" }), "review lane 4");
});

test("ignores blank text in every shape", () => {
	assert.equal(taskFrom({ task: "  ", options: { task: "" }, args: {}, prompt: " " }), undefined);
});

test("ignores a container of the wrong type", () => {
	assert.equal(taskFrom({ options: "review lane 5" }), undefined);
	assert.equal(taskFrom({}), undefined);
});
