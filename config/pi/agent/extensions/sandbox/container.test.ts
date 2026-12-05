import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { loadSandboxSettings, resolveProxy, type SandboxSettings } from "./container.ts";

function tempCa(t: { after: (fn: () => void) => void }): string {
	const dir = mkdtempSync(join(tmpdir(), "pi-sbx-ca-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const path = join(dir, "ca.crt");
	writeFileSync(path, "-----BEGIN CERTIFICATE-----\nnot a real cert\n-----END CERTIFICATE-----\n");
	return path;
}

function withProxy(caCert: string, placeholderFile: string): SandboxSettings {
	const settings = loadSandboxSettings(process.cwd());
	return {
		...settings,
		proxy: { url: "http://host.containers.internal:8899", caCert, placeholderFile },
	};
}

function tempPlaceholder(t: { after: (fn: () => void) => void }, value = "pi-sbx-abc"): string {
	const dir = mkdtempSync(join(tmpdir(), "pi-sbx-placeholder-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const path = join(dir, "placeholder");
	writeFileSync(path, `${value}\n`);
	return path;
}

test("the shipped config names every proxy field", () => {
	const settings = loadSandboxSettings(process.cwd());
	assert.ok(settings.proxy, "config.json must carry a proxy block");
	assert.match(settings.proxy.url, /^https?:\/\/[^\s]+:\d+$/, "url needs a scheme, a host and a port");
	assert.match(settings.proxy.placeholderFile, /\S/, "the placeholder path cannot be empty");
});

test("no proxy block means no environment at all", () => {
	const settings = loadSandboxSettings(process.cwd());
	assert.deepEqual(resolveProxy({ ...settings, proxy: undefined }), { env: {} });
});

test("a resolved CA yields a gitconfig and nothing but the placeholder in env", (t) => {
	const ca = tempCa(t);
	const setup = resolveProxy(withProxy(ca, tempPlaceholder(t)));
	assert.equal(setup.warning, undefined);
	assert.equal(setup.mount?.destination.startsWith("/home/dev/"), true);

	assert.deepEqual(setup.env, { GH_TOKEN: "pi-sbx-abc" }, "the placeholder is read and trimmed, and nothing else is exported");

	const config = setup.gitConfig ?? "";
	assert.match(config, /^\[credential\]\n\thelper =\n/m, "an empty helper resets whatever the host gitconfig set");
	assert.match(config, /\[credential "https:\/\/github\.com"\]\n\thelper = !gh auth git-credential/);
	assert.match(config, /\[http "https:\/\/github\.com"\]\n\tproxy = http:\/\/host\.containers\.internal:8899/);
	assert.match(config, new RegExp(`sslCAInfo = ${setup.mount?.destination.replace(/[/.]/g, "\\$&")}`));
	// Nothing global, or every other https client in the sandbox would sit behind
	// the allowlist instead of using its own egress.
	for (const key of ["HTTPS_PROXY", "SSL_CERT_FILE", "GIT_SSL_CAINFO", "GIT_CONFIG_COUNT", "SANDBOX_PROXY_URL"]) {
		assert.equal(setup.env[key], undefined, `${key} must not be exported`);
	}
});

test("a missing CA withholds the environment rather than half of it", (t) => {
	const dir = mkdtempSync(join(tmpdir(), "pi-sbx-noca-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const setup = resolveProxy(withProxy(join(dir, "absent.crt"), tempPlaceholder(t)));
	assert.deepEqual(setup.env, {});
	assert.match(setup.warning ?? "", /absent\.crt/);
});

test("a missing placeholder withholds the environment too", (t) => {
	const ca = tempCa(t);
	const setup = resolveProxy(withProxy(ca, join(ca, "..", "no-placeholder")));
	assert.deepEqual(setup.env, {});
	assert.equal(setup.gitConfig, undefined, "no config file either, so git stays as it was");
	assert.match(setup.warning ?? "", /proxy:ca/);
});

test("a CA under a denied path is refused", (t) => {
	const setup = resolveProxy(withProxy("~/.ssh/id_ed25519", tempPlaceholder(t)));
	assert.deepEqual(setup.env, {});
	assert.match(setup.warning ?? "", /refused/);
});

test("the mount lands under the container home, not the host home", (t) => {
	const ca = tempCa(t);
	const setup = resolveProxy(withProxy(ca, tempPlaceholder(t)));
	assert.equal(setup.mount?.source, realpathSync(ca));
	assert.equal(setup.mount?.destination.startsWith(homedir()), false, "a host path must not leak into the container");
});
