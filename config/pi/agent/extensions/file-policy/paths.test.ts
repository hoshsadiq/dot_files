import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { allowContains, allowSamePath, denyContains, grantedFile } from "./paths.ts";

/** The policy depends on these filesystem facts, so they are checked, not assumed. */
test("realpath keeps the requested case on this volume", (t) => {
	const dir = mkdtempSync(join(tmpdir(), "path-case-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	mkdirSync(join(dir, "Foo"));

	const lower = realpathSync(join(dir, "foo"));
	const upper = realpathSync(join(dir, "Foo"));
	assert.equal(statSync(lower).ino, statSync(upper).ino, "both spellings name one directory");

	if (lower === upper) {
		assert.fail(
			`realpath returned ${upper} for both spellings, so it now answers the case question. ` +
				"The allow side could then compare canonical paths as strings instead of proving by inode.",
		);
	}
	assert.equal(allowSamePath(lower, upper), true, "the inode proof recognises them as one directory");
});

test("a case-sensitive mount folds nothing on the allow side", () => {
	assert.equal(allowSamePath("/dev/null", "/dev/NULL"), false);
	assert.equal(allowContains("/dev/Project", "/dev/project/secret"), false);
});

test("the deny side still over-matches a case-sensitive mount", () => {
	assert.equal(denyContains("/dev/Secrets", "/dev/secrets/key"), true);
});

test("a folded allow match needs both paths to exist", (t) => {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "path-missing-")));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	mkdirSync(join(dir, "present"));

	assert.equal(allowContains(join(dir, "present"), join(dir, "missing", "file.txt")), false);
	assert.equal(allowContains(join(dir, "present"), join(dir, "PRESENT", "file.txt")), true);
});

test("a session file grant matches a case variant of the same file", (t) => {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "path-grant-")));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	mkdirSync(join(dir, "a.txt"));

	const files = new Set([realpathSync(join(dir, "a.txt"))]);
	assert.equal(grantedFile(files, realpathSync(join(dir, "a.txt"))), true);
	assert.equal(grantedFile(files, join(dir, "A.TXT")), true);
	assert.equal(grantedFile(files, join(dir, "b.txt")), false);
});
