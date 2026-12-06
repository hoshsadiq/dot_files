import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { loadSandboxSettings, resolveOnecli, type SandboxSettings } from "./container.ts";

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
		assert.equal(mount.destination.startsWith(homedir()), false);
		assert.equal(mount.destination.startsWith("/home/dev/"), true);
	}
});
