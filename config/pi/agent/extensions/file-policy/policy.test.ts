import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { describe, it } from "node:test";

import { allowRoots } from "./policy.ts";

const scratch = `${tmpdir()}/pi-subagents-uid-*`;

describe("allowRoots", () => {
	it("matches a run directory under the uid root", () => {
		const run = `${tmpdir()}/pi-subagents-uid-501/async-subagent-runs/297a/session.jsonl`;
		assert.equal(allowRoots([scratch], run), true);
	});

	it("matches any uid, since the config cannot know the number", () => {
		assert.equal(allowRoots([scratch], `${tmpdir()}/pi-subagents-uid-999/x`), true);
	});

	it("refuses a sibling temp directory", () => {
		assert.equal(allowRoots([scratch], `${tmpdir()}/other`), false);
	});

	it("refuses a path outside the temp root", () => {
		assert.equal(allowRoots([scratch], "/etc/passwd"), false);
	});

	it("still matches an exact root without a star", () => {
		const root = `${tmpdir()}/pi-scratch`;
		assert.equal(allowRoots([root], `${root}/task/a.md`), true);
		assert.equal(allowRoots([root], `${tmpdir()}/pi-scratch-other/a.md`), false);
	});
});
