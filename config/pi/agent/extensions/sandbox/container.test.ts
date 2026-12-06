import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
	AGENT_ENV_SETUP,
	ensureSandbox,
	loadSandboxSettings,
	resolveReadOnlyMounts,
	type Provisioning,
	type SandboxSettings,
	sandboxNames,
} from "./container.ts";
import { agentEnsureArgs } from "./onecli-preflight.ts";

/** A podman that answers only what provisioning asks before the first command. */
function stubPodman(t: { after: (fn: () => void) => void }): { calls: () => string[] } {
	const dir = mkdtempSync(join(tmpdir(), "pi-sbx-podman-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const log = join(dir, "calls.log");
	writeFileSync(
		join(dir, "podman"),
		`#!/bin/sh
printf '%s\\n' "$*" >> "${log}"
case "$*" in
*"container exists"*) exit 0 ;;
*"State.Running"*) echo true; exit 0 ;;
*Config.Env*) [ -z "\${STUB_SHARED_ENV:-}" ] || printf '%s\n' 'HTTPS_PROXY=http://x:oc_agent_old@host.containers.internal:10255'; exit 0 ;;
*"mise ls"*) echo "{}"; exit 0 ;;
esac
exit 0
`,
	);
	chmodSync(join(dir, "podman"), 0o755);
	const original = process.env.PATH;
	process.env.PATH = `${dir}:${original ?? ""}`;
	t.after(() => {
		process.env.PATH = original;
	});
	const calls = () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : []);
	return { calls };
}

function workspaces(t: { after: (fn: () => void) => void }): string {
	const dir = mkdtempSync(join(tmpdir(), "pi-sbx-agents-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	return dir;
}

function settingsWith(vault: string | undefined): SandboxSettings {
	return { ...loadSandboxSettings(process.cwd()), onecli: vault === undefined ? undefined : { vault } };
}

test("the shipped config names the vault a sandbox agent registers against", () => {
	const settings = loadSandboxSettings(process.cwd());
	assert.equal(settings.onecli?.vault, "tvxenjfgwfjxlgsj");
});

// A repo may lower a limit, never pick the vault: one sandbox borrowing another
// vault's items is the sharing this change exists to end.
test("a trusted repo cannot choose the vault", (t) => {
	const workspace = workspaces(t);
	mkdirSync(join(workspace, ".pi"), { recursive: true });
	writeFileSync(join(workspace, ".pi", "sandbox.json"), JSON.stringify({ onecli: { vault: "someone-else" } }));
	assert.equal(loadSandboxSettings(workspace, { projectTrusted: true }).onecli?.vault, "tvxenjfgwfjxlgsj");
});

test("the agent is named after the container, which is named after the worktree", (t) => {
	const workspace = workspaces(t);
	const names = sandboxNames(join(workspace, "onecli-per-sandbox"), settingsWith(undefined));
	assert.match(names.container, /^pi-sbx-onecli-per-sandbox-[0-9a-f]{8}$/);
	// The seam takes the agent's name from the container, so the two cannot drift
	// and reconcile can still pair them.
	assert.deepEqual(agentEnsureArgs(names.container, "vault-1"), [
		"agent-ensure",
		"--container",
		names.container,
		"--vault",
		"vault-1",
	]);
	assert.notEqual(names.container, "pi-sandbox");
});

// OneCLI refuses an agent name over 64 characters, so a long worktree name has to
// be shortened before the agent, which carries the container name, can exist.
test("a long worktree name still yields an agent name OneCLI will accept", (t) => {
	const workspace = workspaces(t);
	const long = "fix-the-thing-that-breaks-on-very-long-branch-names-again";
	const names = sandboxNames(join(workspace, long), settingsWith(undefined));
	assert.equal(names.container.length <= 64, true, `${names.container} is ${names.container.length} characters`);
	assert.match(names.container, /^pi-sbx-[a-z0-9-]+-[0-9a-f]{8}$/);
	const twin = sandboxNames(join(workspace, `${long}x`), settingsWith(undefined));
	assert.notEqual(names.container, twin.container, "two long names collapsed into one container");
});

test("registration runs once the container is up and before the toolchain install", async (t) => {
	const stub = stubPodman(t);
	const workspace = workspaces(t);
	const names = sandboxNames(workspace, settingsWith("vault-1"));
	const order: string[] = [];
	const provisioning: Provisioning = {
		register: async () => {
			order.push(...stub.calls());
		},
	};
	await ensureSandbox(names, settingsWith("vault-1"), provisioning);
	assert.equal(order.length > 0, true, "the agent was registered once");
	assert.doesNotMatch(order.join("\n"), /mise/, "the toolchain install waited on the agent");
	assert.match(stub.calls().join("\n"), /mise/, "the toolchain install ran once the agent existed");
});

// The wrapper's own text, run for real. The fixtures stub podman, so this is the
// only place the shipped guard executes.
test("the wrapper refuses a container that has no agent credential", (t) => {
	const result = spawnSync("bash", ["-c", AGENT_ENV_SETUP, "pi-sbx-test"], { encoding: "utf8" });
	assert.equal(result.status, 1, "the wrapper ran a command with no credential");
	assert.match(result.stderr, /lost its OneCLI agent/);
	assert.match(result.stderr, new RegExp(`podman rm -f pi-sbx-test`));
});

// A container made before this change carries the operator's own agent proxy, which
// is the shared identity this change removes and no wrapper can take back out.
test("a container created with the shared credential refuses, naming the replacement", async (t) => {
	const stub = stubPodman(t);
	process.env.STUB_SHARED_ENV = "1";
	t.after(() => {
		delete process.env.STUB_SHARED_ENV;
	});
	const names = sandboxNames(workspaces(t), settingsWith("vault-1"));
	let registered = false;
	const provisioning: Provisioning = {
		register: async () => {
			registered = true;
		},
	};
	await assert.rejects(ensureSandbox(names, settingsWith("vault-1"), provisioning), (error: Error) => {
		assert.match(error.message, /carries the shared agent credential/);
		assert.match(error.message, new RegExp(`podman rm -f ${names.container}`));
		return true;
	});
	assert.equal(registered, false, "an agent was minted for a container that cannot use it");
	assert.doesNotMatch(stub.calls().join("\n"), /mise/);
});

test("a failed registration refuses, and nothing runs after it", async (t) => {
	const stub = stubPodman(t);
	const workspace = workspaces(t);
	const names = sandboxNames(workspace, settingsWith("vault-1"));
	const provisioning: Provisioning = {
		register: async () => {
			throw new Error("the connect script failed in pi-sbx-x");
		},
	};
	await assert.rejects(ensureSandbox(names, settingsWith("vault-1"), provisioning), /connect script failed/);
	assert.doesNotMatch(stub.calls().join("\n"), /mise/, "a command ran without an agent");
});

// The key that decrypts the vault, the backups holding a copy of it, and the
// host's own agent credential are all secrets, and none of them may be mounted.
test("the agent's own files are never mountable", () => {
	for (const path of ["~/.config/onecli/stack.env", "~/.config/onecli/backups", "~/.config/onecli/agent.env"]) {
		const { mounts, warnings } = resolveReadOnlyMounts([{ path, required: false }]);
		assert.deepEqual(mounts, [], `${path} was mounted`);
		assert.match(warnings[0] ?? "", /refused: .*never mounted/, `${path} was not refused`);
	}
});

// The documented way to run kubectl in a trusted repo is a read-only credential
// mount, and those roots sit on the deny list too. The credential path has to
// win, with the vault key still refused however it is asked for.
test("a named credential root beats the deny list, and the vault key never does", () => {
	const kube = join(homedir(), ".kube", "config");
	const allowed = resolveReadOnlyMounts([{ path: kube, required: false, credential: true }]);
	assert.equal(allowed.mounts.length, existsSync(kube) ? 1 : 0);
	const key = resolveReadOnlyMounts([{ path: "~/.config/onecli/stack.env", required: false, credential: true }]);
	assert.deepEqual(key.mounts, []);
	assert.match(key.warnings[0] ?? "", /not a known credential path/);
});
