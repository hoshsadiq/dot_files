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

/** Runs a verb of the real seam with one override, and always restores the env. */
async function realSeam(
	t: { after: (fn: () => void) => void },
	args: string[],
	override: Record<string, string>,
): Promise<PreflightResult> {
	const saved = new Map<string, string | undefined>();
	for (const [key, value] of Object.entries(override)) {
		saved.set(key, process.env[key]);
		process.env[key] = value;
	}
	t.after(() => {
		for (const [key, value] of saved) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	});
	const command = resolveStackCommand(import.meta.dirname);
	assert.ok(command);
	return runStack(command, args, () => {});
}

// The post-creation check is the one that has to say "this container cannot
// reach the gateway, remove it". A silent non-zero exit leaves the session
// refusing bash with no repair in the message.
test("the real seam's probe keeps its detail and its fix when nothing answers", async (t) => {
	const result = await realSeam(t, ["probe"], { ONECLI_STACK_HEALTH_URL: "http://127.0.0.1:1/healthz" });
	assert.equal(result.ok, false);
	assert.match(result.detail ?? "", /127\.0\.0\.1:1/);
	assert.match(result.fix ?? "", /mise run onecli:up/);
});

// A gateway refusal is not a reachable host, and an unreachable container is not
// a reachable one either. Both have to fail the check.
test("the egress check fails for a container that cannot answer", async (t) => {
	const dir = mkdtempSync(join(tmpdir(), "pi-sbx-hosts-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const hosts = join(dir, "egress-hosts.txt");
	writeFileSync(hosts, "registry.npmjs.org\n");
	const result = await realSeam(t, ["egress", "--container", "pi-sbx-does-not-exist"], {
		ONECLI_STACK_EGRESS_HOSTS: hosts,
	});
	assert.equal(result.ok, false);
	// The seam's own refusal, not the client's "exited N" fallback: a check that
	// wrongly succeeded must not be able to satisfy this assertion.
	assert.match(result.detail ?? "", /did not answer through the gateway/);
});

// Hermetic on purpose: the host path of the check trusts the gateway CA, which
// lives in the state directory, so the test brings its own.
test("the real seam's egress reports success when it has nothing to fail on", async (t) => {
	const dir = mkdtempSync(join(tmpdir(), "pi-sbx-state-ok-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const hosts = join(dir, "egress-hosts.txt");
	writeFileSync(hosts, "# an empty list asks nothing\n");
	writeFileSync(join(dir, "gateway-ca.pem"), "ca\n");
	const result = await realSeam(t, ["egress", "--container", ""], {
		ONECLI_STACK_EGRESS_HOSTS: hosts,
		ONECLI_STACK_STATE_DIR: dir,
	});
	assert.equal(result.ok, true);
});

// A seam that says ok and then exits non-zero did not settle anything.
test("the exit code wins when it contradicts the answer", async (t) => {
	const seam = fakeSeam(t, 'echo \'{"ok":true,"version":"9.9.9"}\'\nexit 1');
	const result = await runStack(seam, ["ensure"], () => {});
	assert.equal(result.ok, false);
});
