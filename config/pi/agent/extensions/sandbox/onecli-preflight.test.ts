import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { resolveStackCommand, runStack } from "./onecli-preflight.ts";

test("the seam is found by walking up from this extension to the repo root", () => {
	const found = resolveStackCommand(import.meta.dirname);
	assert.equal(found?.endsWith("/bin/onecli-stack"), true);
});

test("a directory outside any repo resolves to nothing", (t) => {
	const dir = mkdtempSync(join(tmpdir(), "pi-sbx-seamless-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	assert.equal(resolveStackCommand(dir), undefined);
});

/** A stand-in for the seam, so the contract is tested without a stack. */
function fakeSeam(t: { after: (fn: () => void) => void }, body: string): string {
	const dir = mkdtempSync(join(tmpdir(), "pi-sbx-seam-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const path = join(dir, "onecli-stack");
	writeFileSync(path, `#!/usr/bin/env bash\n${body}\n`);
	return path;
}

test("progress lines reach the caller and the answer is parsed", async (t) => {
	const seam = fakeSeam(t, 'echo "progress: starting the podman machine" >&2\necho \'{"ok":true,"version":"3.0.0"}\'');
	const seen: string[] = [];
	const result = await runStack(seam, ["ensure"], (line) => seen.push(line));
	assert.deepEqual(result, { ok: true, version: "3.0.0" });
	assert.deepEqual(seen, ["starting the podman machine"]);
});

test("a refusal carries the command that fixes it by hand", async (t) => {
	const seam = fakeSeam(
		t,
		'echo "progress: checking" >&2\necho "onecli-stack: the stack is not up" >&2\necho \'{"ok":false,"detail":"the stack is not up","fix":"mise run onecli:up"}\'\nexit 1',
	);
	const result = await runStack(seam, ["ensure"], () => {});
	assert.equal(result.ok, false);
	assert.equal(result.detail, "the stack is not up");
	assert.equal(result.fix, "mise run onecli:up");
});

test("a seam that dies without an answer still reports the last line it wrote", async (t) => {
	const seam = fakeSeam(t, 'echo "onecli-stack: podman is not installed" >&2\nexit 1');
	const result = await runStack(seam, ["ensure"], () => {});
	assert.equal(result.ok, false);
	assert.match(result.detail, /podman is not installed/);
});
