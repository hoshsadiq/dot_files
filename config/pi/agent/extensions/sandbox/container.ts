import { execFileSync, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import type { BashOperations } from "@earendil-works/pi-coding-agent";

export interface SandboxSettings {
	enabled: boolean;
	image: string;
	memory: string;
	cpus: number;
	pidsLimit: number;
	volumes: { cache: string; mise: string; modules: string };
	mounts: { readOnly: string[]; repoReadOnly: string[]; credentials: string[] };
	proxy?: ProxySettings;
}

/** The shared host proxy a sandbox authenticates through, never with a real token. */
export interface ProxySettings {
	url: string;
	/** The proxy CA, mounted read-only so the container can verify minted certs. */
	caCert: string;
	/** Generated per machine by `mise run proxy:ca`, so the repo carries no real one. */
	placeholderFile: string;
}

export interface ProxySetup {
	url?: string;
	env: Record<string, string>;
	mount?: Mount;
	/** The git config this container needs, mounted read-only beside the CA. */
	gitConfig?: string;
	warning?: string;
}

export interface SandboxNames {
	workspace: string;
	repo: string;
	container: string;
	cacheVolume: string;
	miseVolume: string;
	modulesVolume: string;
	lockFile: string;
	logFile: string;
	/** Host side /tmp for this container, so its scratch files are readable here. */
	scratchDir: string;
}

export interface Mount {
	source: string;
	destination: string;
}

export interface MountResolution {
	mounts: Mount[];
	warnings: string[];
}

/** The sandbox could not be brought up, so nothing may run. */
export class SandboxUnavailableError extends Error {}

/** Runs inside the container: $1 is the pid file, $2 the command. */
const WRAPPER = `printf '%s\\n' "$$" > "$1"
trap 'rm -f "$1"' EXIT
bash -c "$2" &
child=$!
{ wait "$child"; } 2>/dev/null
exit $?`;

const CONTAINER_HOME = "/home/dev";
const KILL_GRACE_SECONDS = 0.5;
const LOCK_WAIT_MS = 15 * 60 * 1000;
const KILLED_EXIT = 137;

/** Never mountable, whatever a config or a repo asks for. */
const SECRETS = [
	".ssh",
	".gnupg",
	".aws",
	".kube",
	".config/gh",
	".config/gcloud",
	".config/containers",
	// The proxy CA key, not its certificate: the sandbox is handed ca.crt, and
	// anything that can mint certificates this proxy's clients trust must stay out.
	".config/iron-proxy/ca.key",
	// The generated placeholder takes this directory out of reach anyway, and the
	// log records the paths other sandboxes asked for.
	".config/iron-proxy/placeholder",
	".config/iron-proxy/proxy.log",
	".config/iron-proxy/proxy.log.1",
	".config/sops",
	".docker",
	".netrc",
	".npmrc",
	".pi/agent",
	".cargo/credentials.toml",
	".terraform.d",
];

/** Host caches: volumes replace them, so a mount would only hide the wrong data. */
const HOST_CACHES = [".cache", ".local/share/mise", ".local/state", "Library/Caches"];

/**
 * Denied by default, yet usable when a trusted repo names them read-only. A
 * cluster-backed repo cannot lint, diff or deploy without its kubeconfig, and
 * the alternative is running kubectl on the host instead of in the sandbox.
 */
const CREDENTIAL_ROOTS = [".kube", ".aws", ".config/gcloud", ".docker/config.json"];

/** Host binaries: wrong architecture for the container. */
const HOST_BINARIES = ["/bin", "/sbin", "/usr", "/lib", "/lib64", "/opt/homebrew", "/nix", "/etc"];

const defaultsPath = join(import.meta.dirname, "config.json");

function readJson(path: string): Record<string, unknown> | undefined {
	try {
		return JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
	} catch {
		return undefined;
	}
}

function parseMemory(value: unknown): number | undefined {
	if (typeof value !== "string") return undefined;
	const match = /^(\d+(?:\.\d+)?)\s*([kmg]?)b?$/i.exec(value.trim());
	if (!match) return undefined;
	const scale = { "": 1, k: 1024, m: 1024 ** 2, g: 1024 ** 3 }[match[2].toLowerCase() as "" | "k" | "m" | "g"];
	return Math.round(Number.parseFloat(match[1]) * (scale ?? 1));
}

function positiveNumber(value: unknown, fallback: number): number {
	const parsed = Number(value);
	return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function volumesOf(config: Record<string, unknown>): Partial<SandboxSettings["volumes"]> {
	const volumes = config.volumes;
	return volumes && typeof volumes === "object" ? (volumes as Partial<SandboxSettings["volumes"]>) : {};
}

function mountsOf(config: Record<string, unknown>, key: keyof SandboxSettings["mounts"]): string[] {
	const mounts = config.mounts;
	if (!mounts || typeof mounts !== "object") return [];
	const list = (mounts as Record<string, unknown>)[key];
	return Array.isArray(list) ? list.filter((item): item is string => typeof item === "string") : [];
}

function proxyOf(defaults: Record<string, unknown>): ProxySettings | undefined {
	const proxy = defaults.proxy;
	if (proxy === undefined || proxy === null) return undefined;
	const { url, caCert, placeholderFile } = (proxy ?? {}) as Record<string, unknown>;
	if (typeof url !== "string" || typeof caCert !== "string" || typeof placeholderFile !== "string") {
		throw new SandboxUnavailableError("sandbox config needs proxy.url, proxy.caCert and proxy.placeholderFile");
	}
	if (!url || !caCert || !placeholderFile) {
		throw new SandboxUnavailableError("sandbox config has an empty proxy.url, proxy.caCert or proxy.placeholderFile");
	}
	return { url, caCert, placeholderFile };
}

function readOverride(workspace: string, projectTrusted: boolean): Record<string, unknown> {
	return projectTrusted ? (readJson(join(workspace, ".pi", "sandbox.json")) ?? {}) : {};
}

/**
 * The defaults are the ceiling: a repo may lower a limit, never raise one, and
 * may not switch the sandbox off.
 */
function buildSettings(defaults: Record<string, unknown>, override: Record<string, unknown>): SandboxSettings {
	const ceilingMemory = parseMemory(defaults.memory) ?? 1024 ** 3;
	const ceilingCpus = positiveNumber(defaults.cpus, 1);
	const ceilingPids = positiveNumber(defaults.pidsLimit, 512);
	const wantedMemory = parseMemory(override.memory) ?? ceilingMemory;
	return {
		enabled: defaults.enabled !== false && process.env.PI_SANDBOX !== "off",
		image: typeof override.image === "string" ? override.image : String(defaults.image),
		memory: `${Math.min(wantedMemory, ceilingMemory)}b`,
		cpus: Math.min(positiveNumber(override.cpus, ceilingCpus), ceilingCpus),
		pidsLimit: Math.min(positiveNumber(override.pidsLimit, ceilingPids), ceilingPids),
		volumes: { ...volumesOf(defaults), ...volumesOf(override) } as SandboxSettings["volumes"],
		mounts: {
			readOnly: [...mountsOf(defaults, "readOnly"), ...mountsOf(override, "readOnly")],
			repoReadOnly: [...mountsOf(defaults, "repoReadOnly"), ...mountsOf(override, "repoReadOnly")],
			// Credentials are never a default. Only a trusted repo may ask, by name.
			credentials: mountsOf(override, "credentials"),
		},
		// A repo may not redirect the proxy or name its own CA. There is one
		// proxy, and letting a config point the sandbox elsewhere would hand the
		// placeholder to whatever answers.
		proxy: proxyOf(defaults),
	};
}

/** Defaults from config.json, then the repo's own `.pi/sandbox.json` when trusted. */
export function loadSandboxSettings(
	workspace: string,
	options: { projectTrusted: boolean } = { projectTrusted: false },
): SandboxSettings {
	const defaults = readJson(defaultsPath);
	if (!defaults) throw new SandboxUnavailableError(`sandbox config missing or unreadable: ${defaultsPath}`);
	return buildSettings(defaults, readOverride(workspace, options.projectTrusted));
}

/**
 * Container and volume names derive from the workspace path, so every pi process
 * in the same checkout (a session, its subagents, a nested review) shares one.
 */
export function sandboxNames(workspace: string, settings: SandboxSettings): SandboxNames {
	const absolute = resolve(workspace);
	const slug = basename(absolute)
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-|-$/g, "");
	const repo = `${slug}-${createHash("sha256").update(absolute).digest("hex").slice(0, 8)}`;
	return {
		workspace: absolute,
		repo,
		container: `pi-sbx-${repo}`,
		cacheVolume: settings.volumes.cache,
		miseVolume: `${settings.volumes.mise}-${repo}`,
		modulesVolume: `${settings.volumes.modules}-${repo}`,
		lockFile: join(tmpdir(), "pi-sbx-locks", `${repo}.lock`),
		logFile: join(tmpdir(), "pi-sbx-logs", `${repo}.log`),
		scratchDir: join(tmpdir(), "pi-scratch", `pi-sbx-${repo}`),
	};
}

function hostPath(path: string): string | undefined {
	try {
		return realpathSync(path);
	} catch {
		return undefined;
	}
}

function isUnder(path: string, root: string): boolean {
	return path === root || path.startsWith(`${root}/`);
}

/** A path under the host home keeps its shape under the container home. */
function containerDestination(absolute: string): string {
	const home = homedir();
	return isUnder(absolute, home) ? join(CONTAINER_HOME, absolute.slice(home.length)) : join(CONTAINER_HOME, absolute);
}

function deniedRoots(): Array<{ label: string; roots: string[] }> {
	return [...SECRETS, ...HOST_CACHES].map((label) => {
		const denied = join(homedir(), label);
		return { label, roots: [denied, hostPath(denied) ?? denied] };
	});
}

/**
 * Refuses a source that is, contains, or sits inside a denied path. The contains
 * case is the one that matters: mounting `~` would hand over every secret below.
 */
function refusalReason(configured: string, resolved: string): string | undefined {
	for (const { label, roots } of deniedRoots()) {
		if (roots.some((root) => isUnder(configured, root) || isUnder(resolved, root))) {
			return `refused: ${label} is never mounted into the sandbox`;
		}
		if (roots.some((root) => isUnder(root, resolved))) {
			return `refused: this source contains ${label}, which is never mounted`;
		}
	}
	const binaryRoot = HOST_BINARIES.find((root) => isUnder(resolved, root) || isUnder(configured, root));
	if (binaryRoot) return `refused: ${binaryRoot} holds host binaries, which do not run in the sandbox`;
	return undefined;
}

/**
 * Resolved sources, mounted read-only at their path under the container's home.
 * A repo-requested source that does not resolve is an error, a configured
 * default that does not resolve is skipped, and a denied source is logged.
 */
/** A path a trusted repo may mount despite the deny list, pinned to known roots. */
function credentialAllowed(resolved: string): boolean {
	return CREDENTIAL_ROOTS.some((label) => {
		const root = join(homedir(), label);
		return isUnder(resolved, hostPath(root) ?? root);
	});
}

export function resolveReadOnlyMounts(
	entries: Array<{ path: string; required: boolean; credential?: boolean }>,
): MountResolution {
	const mounts: Mount[] = [];
	const warnings: string[] = [];
	for (const entry of entries) {
		const absolute = resolve(entry.path.startsWith("~") ? join(homedir(), entry.path.slice(1)) : entry.path);
		const resolved = hostPath(absolute);
		if (!resolved) {
			if (entry.required) throw new SandboxUnavailableError(`sandbox mount source does not exist: ${entry.path}`);
			warnings.push(`skipped: ${entry.path} does not exist on this host`);
			continue;
		}
		if (entry.credential) {
			if (!credentialAllowed(resolved)) {
				warnings.push(`${entry.path} refused: not a known credential path`);
				continue;
			}
			mounts.push({ source: resolved, destination: containerDestination(absolute) });
			warnings.push(`mounted credential ${entry.path} read-only`);
			continue;
		}
		const reason = refusalReason(absolute, resolved);
		if (reason) {
			warnings.push(`${entry.path} ${reason}`);
			continue;
		}
		mounts.push({ source: resolved, destination: containerDestination(absolute) });
	}
	return { mounts, warnings };
}

/**
 * The environment that puts one sandboxed command in front of the proxy.
 *
 * It routes github.com and nothing else: git gets a url-scoped proxy, and gh
 * gets the variables its wrapper reads. Everything else in the sandbox keeps
 * its own direct egress, so a stale allowlist entry can never look like a
 * network outage to a toolchain.
 *
 * Nothing is emitted unless the CA resolves to a mountable file, because a
 * proxy without a trusted CA fails every request it is handed.
 */
export function resolveProxy(settings: SandboxSettings): ProxySetup {
	const proxy = settings.proxy;
	if (!proxy) return { env: {} };
	const { mounts, warnings } = resolveReadOnlyMounts([{ path: proxy.caCert, required: false }]);
	const mount = mounts[0];
	if (!mount) {
		const reason = warnings[0] ?? `${proxy.caCert} does not exist on this host`;
		return { env: {}, warning: `${reason}, so git and gh have no credential path` };
	}
	const placeholderPath = resolve(proxy.placeholderFile.replace(/^~(?=\/|$)/, homedir()));
	const placeholder = existsSync(placeholderPath) ? readFileSync(placeholderPath, "utf8").trim() : "";
	if (!placeholder) {
		return {
			env: {},
			warning: `${proxy.placeholderFile} is missing, so git and gh have no credential path. Run mise run proxy:ca`,
		};
	}
	// The value is written into a shell environment and into a config file by
	// proxy:start, so anything outside this alphabet is a corrupted placeholder
	// rather than a stricter one.
	if (!/^[A-Za-z0-9._-]+$/.test(placeholder)) {
		return {
			env: {},
			warning: `${proxy.placeholderFile} holds characters a placeholder cannot carry, so git and gh have no credential path`,
		};
	}
	return {
		url: proxy.url,
		// Rides on each exec, so a toolchain install during session start never
		// picks it up.
		env: { GH_TOKEN: placeholder },
		mount,
		gitConfig: gitConfigFor(proxy, mount),
	};
}

/**
 * The git settings this container needs, as a config file rather than a pile of
 * GIT_CONFIG_* variables. It mounts over `~/.config/git/config`, which git reads
 * after `~/.gitconfig`, so the url-scoped entries here win where both speak.
 *
 * The proxy and the CA are not here: they arrive in the container environment,
 * which is where a global HTTPS_PROXY has to live anyway.
 */
export function gitConfigFor(_proxy: ProxySettings, _mount: Mount): string {
	return [
		"# Written by the pi sandbox extension for this container.",
		"[credential]",
		// An empty value resets the helper list, so gh alone answers for github.com
		// however the host gitconfig is configured.
		"\thelper =",
		'[credential "https://github.com"]',
		"\thelper = !gh auth git-credential",
		"",
	].join("\n");
}

function logLines(names: SandboxNames, lines: string[]): void {
	if (lines.length === 0) return;
	mkdirSync(dirname(names.logFile), { recursive: true });
	const stamp = new Date().toISOString();
	for (const line of lines) appendFileSync(names.logFile, `${stamp} ${names.container} ${line}\n`);
}

interface PodmanResult {
	code: number | null;
	stdout: string;
	stderr: string;
}

function podman(args: string[], timeoutMs = 0): Promise<PodmanResult> {
	return new Promise((resolvePromise, rejectPromise) => {
		const child = spawn("podman", args, { stdio: ["ignore", "pipe", "pipe"] });
		let stdout = "";
		let stderr = "";
		child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
		child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
		const timer = timeoutMs > 0 ? setTimeout(() => child.kill("SIGKILL"), timeoutMs) : undefined;
		child.on("error", (error) => {
			if (timer) clearTimeout(timer);
			rejectPromise(new SandboxUnavailableError(`podman could not run: ${error.message}`));
		});
		child.on("close", (code) => {
			if (timer) clearTimeout(timer);
			resolvePromise({ code, stdout, stderr });
		});
	});
}

/**
 * The shared git directory for a checkout, when it sits outside it. A linked
 * worktree stores only a `gitdir:` pointer in .git, so without this every git
 * command inside the sandbox fails with "not a git repository".
 */
export function gitCommonDir(workspace: string): string | undefined {
	let reported: string;
	try {
		reported = execFileSync("git", ["-C", workspace, "rev-parse", "--path-format=absolute", "--git-common-dir"], {
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		});
	} catch {
		return undefined;
	}
	const path = reported.trim();
	if (!path) return undefined;
	const real = hostPath(path);
	if (!real || isUnder(real, workspace)) return undefined;
	return real;
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

/** Warnings become one status line, so keep the first meaningful line only. */
function firstLine(text: string): string {
	const line = text
		.split("\n")
		.map((part) => part.trim())
		.find((part) => part.length > 0);
	return line ? (line.length > 160 ? `${line.slice(0, 157)}...` : line) : "no output";
}

function containerEnvironment(names: SandboxNames, settings: SandboxSettings, proxy?: ProxySetup): string[] {
	const cpus = String(settings.cpus);
	const env: Record<string, string> = {
		HOME: CONTAINER_HOME,
		MISE_DATA_DIR: "/mise/data",
		MISE_CACHE_DIR: "/mise/cache",
		MISE_GLOBAL_CONFIG_FILE: `${CONTAINER_HOME}/.config/mise/config.toml`,
		MISE_TRUSTED_CONFIG_PATHS: names.workspace,
		MISE_YES: "1",
		// The host's global [tools] arrive with the mounted config; installing them
		// on demand would drill the operator's whole toolset into every repo volume.
		MISE_AUTO_INSTALL: "false",
		// mise installs the workspace tools at container start, but a bare
		// `go build` only finds them when the shim directory leads PATH. It sits
		// behind /usr/local/bin so the gh wrapper there wins over a mise gh that a
		// repo happens to declare, which would otherwise dial out unproxied.
		PATH: `/usr/local/bin:/mise/data/shims:${CONTAINER_HOME}/.local/bin:/usr/bin:/bin`,
		GOCACHE: "/cache/go-build",
		GOMODCACHE: "/cache/go-mod",
		npm_config_cache: "/cache/npm",
		PIP_CACHE_DIR: "/cache/pip",
		CARGO_HOME: "/cache/cargo",
		UV_CACHE_DIR: "/cache/uv",
		// Go reads guest vCPUs, so the limit comes from the container's cpu count.
		GOMAXPROCS: cpus,
		GOFLAGS: `-p=${cpus}`,
	};
	// The proxy is container wide, so every https client needs it and every one
	// of them has to trust the certificate it mints. These are the names the
	// common clients read; a client none of them covers fails closed.
	if (proxy?.mount) {
		Object.assign(env, {
			HTTPS_PROXY: proxy.url,
			SSL_CERT_FILE: proxy.mount.destination,
			CURL_CA_BUNDLE: proxy.mount.destination,
			REQUESTS_CA_BUNDLE: proxy.mount.destination,
			NODE_EXTRA_CA_CERTS: proxy.mount.destination,
			GIT_SSL_CAINFO: proxy.mount.destination,
		});
	}
	return Object.entries(env).flatMap(([key, value]) => ["--env", `${key}=${value}`]);
}

async function containerExists(name: string): Promise<boolean> {
	const result = await podman(["container", "exists", name]);
	return result.code === 0;
}

async function containerRunning(name: string): Promise<boolean> {
	const result = await podman(["container", "inspect", "--format", "{{.State.Running}}", name]);
	return result.code === 0 && result.stdout.trim() === "true";
}

async function containerStatus(name: string): Promise<string> {
	const state = await podman(["container", "inspect", "--format", "{{.State.Status}}", name]);
	return state.stdout.trim();
}

/**
 * Whether an existing container already carries a mount. A container created
 * before the CA existed keeps its old mounts, so the env that names that CA has
 * to be withheld rather than handed to a command that cannot use it.
 */
export async function containerHasMount(name: string, destination: string): Promise<boolean> {
	const result = await podman(["container", "inspect", "--format", "{{range .Mounts}}{{.Destination}}\n{{end}}", name]);
	if (result.code !== 0) return false;
	return result.stdout.split("\n").some((line) => line.trim() === destination);
}

/**
 * Whether gh resolves to the image wrapper. A container from an older image has
 * a gh that dials out directly, and one that will send the placeholder to
 * GitHub, so the credential path is withheld rather than half offered.
 */
export async function ghIsWrapped(name: string): Promise<boolean> {
	const result = await podman(["exec", name, "sh", "-c", "command -v gh"]);
	return result.code === 0 && result.stdout.trim() === "/usr/local/bin/gh";
}

/**
 * Why this container cannot use the proxy, or nothing. Both facts come from
 * outside the config: a reused container keeps the mounts and the image it was
 * created with, so the host's view of the proxy says nothing about the
 * container's ability to reach it.
 */
export async function proxyObstacle(names: SandboxNames, proxy: ProxySetup): Promise<string | undefined> {
	if (!proxy.mount) return undefined;
	if (!(await containerHasMount(names.container, proxy.mount.destination))) return "predates the proxy CA mount";
	if (!(await ghIsWrapped(names.container))) return "has no gh wrapper, so gh would bypass the proxy";
	return undefined;
}

export async function createContainer(
	names: SandboxNames,
	settings: SandboxSettings,
	proxy?: ProxySetup,
): Promise<string[]> {
	const entries = [
		...settings.mounts.readOnly.map((path) => ({ path, required: false })),
		...settings.mounts.repoReadOnly.map((path) => ({ path, required: true })),
		...settings.mounts.credentials.map((path) => ({ path, required: true, credential: true })),
	];
	const { mounts, warnings } = resolveReadOnlyMounts(entries);
	if (proxy?.mount) mounts.push(proxy.mount);
	logLines(names, warnings);
	mkdirSync(names.scratchDir, { recursive: true, mode: 0o700 });
	// Written before the container exists and mounted read-only, so git reads a
	// config file rather than a set of variables nothing can inspect later.
	const gitConfig = resolveProxy(settings).gitConfig;
	if (gitConfig) writeFileSync(join(names.scratchDir, "gitconfig"), gitConfig, { mode: 0o644 });
	const args = [
		"create",
		"--name",
		names.container,
		"--init",
		"--pull",
		"never",
		"--userns",
		"keep-id:uid=1000,gid=1000",
		"--memory",
		settings.memory,
		"--memory-swap",
		settings.memory,
		"--cpus",
		String(settings.cpus),
		"--pids-limit",
		String(settings.pidsLimit),
		"--cap-drop",
		"ALL",
		"--security-opt",
		"no-new-privileges",

		"--workdir",
		names.workspace,
		"--label",
		`pi-sbx.repo=${names.repo}`,
		"--label",
		`pi-sbx.workspace=${names.workspace}`,
		"--volume",
		`${names.workspace}:${names.workspace}:rw,z`,
		"--volume",
		`${names.modulesVolume}:${names.workspace}/node_modules:rw`,
		"--volume",
		`${names.miseVolume}:/mise:rw`,
		"--volume",
		`${names.cacheVolume}:/cache:rw`,
		// The container's /tmp is this session's scratch directory on the host, so
		// a file written inside is readable here, and it is wiped like any scratch.
		"--volume",
		`${names.scratchDir}:/tmp:rw,z`,
	];
	if (gitConfig) {
		args.push("--volume", `${join(names.scratchDir, "gitconfig")}:${CONTAINER_HOME}/.config/git/config:ro,z`);
	}
	// A linked worktree keeps its git metadata outside the workspace, in the
	// parent repo, so the directory the client would have detached otherwise.
	const gitDir = gitCommonDir(names.workspace);
	if (gitDir) args.push("--volume", `${gitDir}:${gitDir}:rw,z`);
	for (const mount of mounts) args.push("--volume", `${mount.source}:${mount.destination}:ro,z`);
	args.push(...containerEnvironment(names, settings, proxy));
	args.push(settings.image, "sleep", "infinity");
	const result = await podman(args, 5 * 60 * 1000);
	if (result.code !== 0) {
		throw new SandboxUnavailableError(`podman create failed for ${names.container}: ${result.stderr.trim()}`);
	}
	return warnings;
}

/** One host-side lock per repo, so two sessions never install into one volume at once. */
async function withRepoLock<T>(lockFile: string, run: () => Promise<T>): Promise<T> {
	mkdirSync(dirname(lockFile), { recursive: true });
	const deadline = Date.now() + LOCK_WAIT_MS;
	for (;;) {
		try {
			writeFileSync(lockFile, String(process.pid), { flag: "wx" });
			break;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
			if (lockIsStale(lockFile)) {
				rmSync(lockFile, { force: true });
				continue;
			}
			if (Date.now() > deadline) {
				throw new SandboxUnavailableError(`another session holds the sandbox lock ${lockFile}`);
			}
			await sleep(500);
		}
	}
	try {
		return await run();
	} finally {
		rmSync(lockFile, { force: true });
	}
}

function lockIsStale(lockFile: string): boolean {
	let pid = Number.NaN;
	try {
		pid = Number.parseInt(readFileSync(lockFile, "utf8").trim(), 10);
	} catch {
		return false;
	}
	if (!Number.isInteger(pid) || pid <= 0) return true;
	try {
		process.kill(pid, 0);
		return false;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "ESRCH";
	}
}

interface MiseTool {
	requested_version?: string;
	source?: { path?: string };
}

/**
 * Only tools the workspace's own config asks for. The full global config is
 * mounted, so its [settings], [env] and [tool_alias] apply, but its tool pins
 * belong to the host and are not drilled into a per-repo volume.
 */
export async function workspaceTools(names: SandboxNames): Promise<{ wanted: string[]; warning?: string }> {
	const listing = await podman(["exec", "--workdir", names.workspace, names.container, "mise", "ls", "--current", "--json"]);
	if (listing.code !== 0) {
		return { wanted: [], warning: `mise ls failed, no tools installed: ${firstLine(listing.stderr)}` };
	}
	const tools = JSON.parse(listing.stdout) as Record<string, MiseTool[]>;
	// mise may report either the mount path or its realpath, so accept both.
	const roots = [names.workspace, hostPath(names.workspace) ?? names.workspace];
	const wanted: string[] = [];
	for (const [name, versions] of Object.entries(tools)) {
		for (const entry of versions) {
			const source = entry.source?.path;
			if (!source || !roots.some((root) => isUnder(source, root))) continue;
			wanted.push(`${name}@${entry.requested_version ?? "latest"}`);
		}
	}
	return { wanted };
}

/**
 * A missing toolchain degrades the container, it never removes bash. One
 * unresolvable pin, a private registry or an undeclared backend provider, used
 * to reject provisioning and leave the session with no way to run anything.
 */
async function runMiseInstall(names: SandboxNames): Promise<string[]> {
	const { wanted, warning } = await workspaceTools(names);
	if (warning) return [warning];
	if (wanted.length === 0) return [];
	const result = await podman(
		["exec", "--workdir", names.workspace, names.container, "mise", "install", "--yes", "--", ...wanted],
		30 * 60 * 1000,
	);
	if (result.code === 0) return [];
	return [`mise install failed, some tools are missing: ${firstLine(result.stderr || result.stdout)}`];
}

/**
 * Create, start and provision the container, once per session. A container
 * already running for this repo is reused. The lock covers creation too, so two
 * sessions starting together cannot race on one container name.
 */
export async function ensureSandbox(
	names: SandboxNames,
	settings: SandboxSettings,
	proxy?: ProxySetup,
): Promise<string[]> {
	return withRepoLock(names.lockFile, async () => {
		let warnings: string[] = [];
		if (!(await containerExists(names.container))) warnings = await createContainer(names, settings, proxy);
		if (!(await containerRunning(names.container))) {
			const result = await podman(["start", names.container], 2 * 60 * 1000);
			if (result.code !== 0) {
				throw new SandboxUnavailableError(`podman start failed for ${names.container}: ${result.stderr.trim()}`);
			}
		}
		const installWarnings = await runMiseInstall(names);
		return [...warnings, ...installWarnings];
	});
}

/** Only PI_* travels in from the host; everything else is the container's own env. */
function forwardedEnvironment(env: NodeJS.ProcessEnv | undefined): Array<[string, string]> {
	if (!env) return [];
	return Object.entries(env).filter(
		(entry): entry is [string, string] => entry[0].startsWith("PI_") && typeof entry[1] === "string",
	);
}

const KILL_SCRIPT = `pid="$(cat "$1" 2>/dev/null)" || exit 0
[ -n "$pid" ] || exit 0
kill -TERM -"$pid" 2>/dev/null || exit 0
sleep ${KILL_GRACE_SECONDS}
kill -KILL -"$pid" 2>/dev/null || true`;

/** TERM, a short grace, then KILL, so a command that ignores TERM still dies. */
async function killProcessGroup(names: SandboxNames, pidFile: string): Promise<void> {
	await podman(["exec", names.container, "bash", "-c", KILL_SCRIPT, "pi-sbx-kill", pidFile]);
}

type Outcome = { exitCode: number } | { refusal: string } | { cancelled: "aborted" | "timeout" };

/**
 * A stopped container is refused, and a command's own exit code is passed
 * through untouched. `podman exec` returns 125 for both a dead container and a
 * command that exited 125, so the state decides which one happened.
 */
async function classifyExit(
	names: SandboxNames,
	code: number | null,
	flags: { timedOut: boolean; aborted: boolean },
): Promise<Outcome> {
	if (flags.timedOut) return { cancelled: "timeout" };
	if (flags.aborted) return { cancelled: "aborted" };
	if (code === 125 && (await containerStatus(names.container)) !== "running") {
		return {
			refusal:
				`sandbox container ${names.container} is not running; nothing ran on the host. ` +
				"Restart the pi session to bring the sandbox back.",
		};
	}
	return { exitCode: code ?? KILLED_EXIT };
}

/**
 * The only bash backend: every command is a `podman exec`. A container that is
 * not running is an error, never a reason to fall back to the host.
 *
 * `sandboxEnv` rides on each exec rather than on the container, so the toolchain
 * install that runs alongside a session keeps reaching the network directly.
 * Provisioning is the one step that must not depend on the proxy being up. It is
 * read per call, so a session that finds the proxy usable only after the
 * container is up still puts it in front of the next command.
 */
export function createSandboxBashOperations(
	names: SandboxNames,
	sandboxEnv: () => Record<string, string> = () => ({}),
): BashOperations {
	return {
		exec: async (command, cwd, { onData, signal, timeout, env }) => {
			if (signal?.aborted) throw new Error("aborted");
			const pidFile = `/tmp/pi-sbx-${randomUUID()}.pid`;
			const args = ["exec", "--workdir", cwd || names.workspace];
			for (const [key, value] of forwardedEnvironment(env)) args.push("--env", `${key}=${value}`);
			for (const [key, value] of Object.entries(sandboxEnv())) args.push("--env", `${key}=${value}`);
			// setsid gives the command its own process group so a cancelled call can be
			// killed whole. The wrapper runs the command as a child and waits on it with
			// stderr dropped, so a signal death reports 128 + signal quietly.
			args.push(names.container, "setsid", "--wait", "bash", "-c", WRAPPER, "pi-sbx", pidFile, command);

			return new Promise((resolvePromise, rejectPromise) => {
				const child = spawn("podman", args, { stdio: ["ignore", "pipe", "pipe"] });
				let timedOut = false;
				let stopping: Promise<void> | undefined;
				child.stdout.on("data", (chunk: Buffer) => onData(chunk));
				child.stderr.on("data", (chunk: Buffer) => onData(chunk));

				const stop = () => {
					child.kill("SIGTERM");
					stopping ??= killProcessGroup(names, pidFile).catch(() => {});
					return stopping;
				};
				const onAbort = () => void stop();
				signal?.addEventListener("abort", onAbort, { once: true });
				const timer =
					timeout && timeout > 0
						? setTimeout(() => {
								timedOut = true;
								void stop();
							}, timeout * 1000)
						: undefined;

				const finish = () => {
					if (timer) clearTimeout(timer);
					signal?.removeEventListener("abort", onAbort);
				};

				child.on("error", (error) => {
					finish();
					rejectPromise(new SandboxUnavailableError(`podman exec could not run: ${error.message}`));
				});
				child.on("close", async (code) => {
					finish();
					if (stopping) await stopping;
					const outcome = await classifyExit(names, code, { timedOut, aborted: signal?.aborted === true });
					if ("cancelled" in outcome) {
						rejectPromise(new Error(outcome.cancelled === "timeout" ? `timeout:${timeout}` : "aborted"));
						return;
					}
					if ("refusal" in outcome) {
						rejectPromise(new SandboxUnavailableError(outcome.refusal));
						return;
					}
					resolvePromise({ exitCode: outcome.exitCode });
				});
			});
		},
	};
}
