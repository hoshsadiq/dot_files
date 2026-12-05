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

function withProxy(caCert: string): SandboxSettings {
	const settings = loadSandboxSettings(process.cwd());
	return { ...settings, proxy: { url: "http://host.containers.internal:8899", caCert } };
}

test("the shipped config names every proxy field", () => {
	const settings = loadSandboxSettings(process.cwd());
	assert.ok(settings.proxy);
	assert.match(settings.proxy.url, /^http:\/\/[^\s]+:\d+$/);
	assert.match(settings.proxy.caCert, /\S/);
});

test("no proxy block means no environment and no mount", () => {
	const settings = loadSandboxSettings(process.cwd());
	assert.deepEqual(resolveProxy({ ...settings, proxy: undefined }), {});
});

test("a resolved CA gives a mount under the container home", (t) => {
	const setup = resolveProxy(withProxy(tempCa(t)));
	assert.equal(setup.warning, undefined);
	assert.equal(setup.mount?.destination.startsWith("/home/dev/"), true);
	assert.equal(setup.url, "http://host.containers.internal:8899");
});

test("a missing CA withholds the whole proxy", (t) => {
	const dir = mkdtempSync(join(tmpdir(), "pi-sbx-noca-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const setup = resolveProxy(withProxy(join(dir, "absent.crt")));
assert.equal(setup.mount, undefined);
	assert.match(setup.warning ?? "", /absent\.crt/);
});

test("a CA under a denied path is refused", () => {
	const setup = resolveProxy(withProxy("~/.ssh/id_ed25519"));
assert.match(setup.warning ?? "", /refused/);
});

test("the mount lands under the container home, not the host home", (t) => {
	const ca = tempCa(t);
	const setup = resolveProxy(withProxy(ca));
	assert.equal(setup.mount?.source, realpathSync(ca));
	assert.equal(setup.mount?.destination.startsWith(homedir()), false);
});
