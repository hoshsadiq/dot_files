import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { loadSandboxSettings, resolveOnecli, resolveReadOnlyMounts, type SandboxSettings } from "./container.ts";

const PROXY = "http://x:oc_agent_test@host.containers.internal:10255";

function agentHome(t: { after: (fn: () => void) => void }): { env: string; ca: string; bundle: string } {
	const dir = mkdtempSync(join(tmpdir(), "pi-sbx-onecli-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const ca = join(dir, "gateway-ca.pem");
	const bundle = join(dir, "ca-bundle.pem");
	for (const path of [ca, bundle]) writeFileSync(path, "-----BEGIN CERTIFICATE-----\nx\n-----END CERTIFICATE-----\n");
	const env = join(dir, "agent.env");
	writeFileSync(
		env,
		[
			`export HTTPS_PROXY='${PROXY}'`,
			`export SSL_CERT_FILE='${bundle}'`,
			`export NODE_EXTRA_CA_CERTS='${ca}'`,
			"export ONECLI_API_HOST='http://localhost:10256'",
			"export NO_PROXY='localhost,127.0.0.1'",
		].join("\n"),
	);
	return { env, ca, bundle };
}

function withAgentEnv(agentEnv: string): SandboxSettings {
	return { ...loadSandboxSettings(process.cwd()), onecli: { agentEnv } };
}

test("the shipped config names the agent's env file", () => {
	const settings = loadSandboxSettings(process.cwd());
	assert.ok(settings.onecli);
	assert.match(settings.onecli.agentEnv, /onecli\/agent\.env$/);
});

test("no onecli block means no environment and no mount", () => {
	assert.deepEqual(resolveOnecli({ ...loadSandboxSettings(process.cwd()), onecli: undefined }), {});
});

test("a complete agent.env yields the proxy environment and both certificate mounts", (t) => {
	const { env, ca, bundle } = agentHome(t);
	const setup = resolveOnecli(withAgentEnv(env));
	assert.equal(setup.warning, undefined);
	assert.equal(setup.env?.HTTPS_PROXY, PROXY);
	assert.equal(setup.env?.GIT_SSL_CAINFO, setup.env?.SSL_CERT_FILE);
	assert.match(setup.env?.SSL_CERT_FILE ?? "", /^\/home\/dev\//);
	assert.match(setup.env?.NODE_EXTRA_CA_CERTS ?? "", /gateway-ca\.pem$/);
	assert.equal(setup.mounts?.length, 2);
	assert.deepEqual(
		setup.mounts?.map((mount) => mount.source).sort(),
		[realpathSync(bundle), realpathSync(ca)].sort(),
	);
});

test("the API address is rewritten to the name a container resolves", (t) => {
	const { env } = agentHome(t);
	const setup = resolveOnecli(withAgentEnv(env));
	assert.equal(setup.env?.ONECLI_API_HOST, "http://host.containers.internal:10256");
});

// Proxying a call to this machine hands it to a gateway that refuses private
// destinations, so the address that call uses has to be excluded by name.
test("this machine is never proxied, whichever agent file wrote NO_PROXY", (t) => {
	const { env } = agentHome(t);
	const setup = resolveOnecli(withAgentEnv(env));
	for (const value of [setup.env?.NO_PROXY ?? "", setup.env?.no_proxy ?? ""]) {
		assert.equal(value.split(",").includes("host.containers.internal"), true);
		assert.equal(value.split(",").includes("localhost"), true);
	}
});

test("a NO_PROXY entry the file already carried survives the merge", (t) => {
	const { env } = agentHome(t);
	writeFileSync(env, `${readFileSync(env, "utf8")}export NO_PROXY='localhost,127.0.0.1,.corp.example'\n`);
	const setup = resolveOnecli(withAgentEnv(env));
	assert.equal(setup.env?.NO_PROXY?.split(",").includes(".corp.example"), true);
});

test("an absent agent.env withholds the whole gateway", (t) => {
	const dir = mkdtempSync(join(tmpdir(), "pi-sbx-noenv-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const setup = resolveOnecli(withAgentEnv(join(dir, "agent.env")));
	assert.equal(setup.env, undefined);
	assert.match(setup.warning ?? "", /agent\.env does not exist/);
});

test("an agent.env without a proxy URL withholds the gateway", (t) => {
	const { env } = agentHome(t);
	writeFileSync(env, "export NO_PROXY='localhost'\n");
	const setup = resolveOnecli(withAgentEnv(env));
	assert.equal(setup.env, undefined);
	assert.match(setup.warning ?? "", /no HTTPS_PROXY/);
});

test("a missing certificate withholds the gateway rather than half of it", (t) => {
	const { env } = agentHome(t);
	writeFileSync(env, `export HTTPS_PROXY='${PROXY}'\nexport SSL_CERT_FILE='${join(tmpdir(), "absent.pem")}'\n`);
	const setup = resolveOnecli(withAgentEnv(env));
	assert.equal(setup.env, undefined);
	assert.match(setup.warning ?? "", /absent\.pem/);
});

test("the credentials live under the container home, never the host home", (t) => {
	const { env } = agentHome(t);
	const setup = resolveOnecli(withAgentEnv(env));
	for (const mount of setup.mounts ?? []) {
		assert.equal(mount.destination.startsWith("/home/dev/"), true);
		assert.equal(mount.destination.startsWith(realpathSync(tmpdir())), false);
	}
});

// The key that decrypts the vault, and the backups holding a copy of it, are
// secrets on the same footing as agent.env. A denied path is refused whether or
// not it exists, so the check does not wait for a file to appear.
test("the vault key and its backups are never mountable", () => {
	for (const path of ["~/.config/onecli/stack.env", "~/.config/onecli/backups", "~/.config/onecli"]) {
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
