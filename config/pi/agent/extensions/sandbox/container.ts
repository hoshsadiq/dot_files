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
	/** Extra mise tools this repo wants in its sandbox, beyond its mise.toml. */
	tools: string[];
	onecli?: OneCLISettings;
}

/** The file the connect script writes: the agent's credential and proxy settings. */
export interface OneCLISettings {
	agentEnv: string;
}

/** What the container needs to reach the gateway, derived from that file. */
export interface OneCLISetup {
	env?: Record<string, string>;
	mounts?: Mount[];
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
/** The operator's own scripts, mounted read-only so `wt` and the rest exist here. */
const DOTFILES_BIN = `${CONTAINER_HOME}/dot_files/bin`;

/**
 * `git worktree` works, and it leaves the herdr workspace and the session
 * bookkeeping behind, which is what `wt` exists to keep in step. Refusing the
 * raw form is the only way an agent that never read the skill stops using it.
 */
const RAW_WORKTREE = /(^|[\s;&|(])git\s+worktree\s+(add|remove|move|prune)\b/;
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
	// The agent's own credential. The certificates beside it are meant to be mounted.
	".config/onecli/agent.env",
	// The stack's own secrets: the key that decrypts the vault, and the backups
	// that hold a copy of that key beside a dump of the whole database.
	".config/onecli/stack.env",
	".config/onecli/backups",
	// The managing key: it can mint an agent for any vault.
	".onecli",
	// Credential stores for the CLIs the proxy serves.
	".config/argocd",
	".config/gcx",
	".config/.jira",
	".config/glab-cli",
	".config/rclone",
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

/**
 * A volume name, never a path. `podman --volume` reads anything with a slash as
 * a bind mount, so a repo naming `/` or the operator's home here would get the
 * host filesystem writable at /cache with the deny list none the wiser.
 */
const VOLUME_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/;

function volumesOf(config: Record<string, unknown>): Partial<SandboxSettings["volumes"]> {
	const volumes = config.volumes;
	if (!volumes || typeof volumes !== "object") return {};
	const clean: Partial<SandboxSettings["volumes"]> = {};
	for (const [key, value] of Object.entries(volumes as Record<string, unknown>)) {
		if (typeof value !== "string") continue;
		if (!VOLUME_NAME.test(value)) {
			throw new SandboxUnavailableError(
				`sandbox volume ${key} must be a volume name, not a path: ${value}`,
			);
		}
		clean[key as keyof SandboxSettings["volumes"]] = value;
	}
	return clean;
}

function mountsOf(config: Record<string, unknown>, key: keyof SandboxSettings["mounts"]): string[] {
	const mounts = config.mounts;
	if (!mounts || typeof mounts !== "object") return [];
	const list = (mounts as Record<string, unknown>)[key];
	return Array.isArray(list) ? list.filter((item): item is string => typeof item === "string") : [];
}

/** A top-level list of names, unlike mountsOf which reads inside `mounts`. */
function listOf(config: Record<string, unknown>, key: string): string[] {
	const list = config[key];
	return Array.isArray(list) ? list.filter((item): item is string => typeof item === "string") : [];
}

function onecliOf(defaults: Record<string, unknown>): OneCLISettings | undefined {
	const onecli = defaults.onecli;
	if (onecli === undefined || onecli === null) return undefined;
	const { agentEnv } = (onecli ?? {}) as Record<string, unknown>;
	if (typeof agentEnv !== "string" || !agentEnv) {
		throw new SandboxUnavailableError("sandbox config needs onecli.agentEnv");
	}
	return { agentEnv };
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
		tools: listOf(override, "tools"),
		onecli: onecliOf(defaults),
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

/** A trailing star matches by prefix, for files whose name carries a number. */
function deniedRoots(): Array<{ label: string; roots: string[]; prefix: boolean }> {
	return [...SECRETS, ...HOST_CACHES].map((label) => {
		const prefix = label.endsWith("*");
		const denied = join(homedir(), prefix ? label.slice(0, -1) : label);
		return { label, roots: [denied, hostPath(denied) ?? denied], prefix };
	});
}

/**
 * Refuses a source that is, contains, or sits inside a denied path. The contains
 * case is the one that matters: mounting `~` would hand over every secret below.
 */
function refusalReason(configured: string, resolved: string): string | undefined {
	for (const { label, roots, prefix } of deniedRoots()) {
		const hit = (path: string, root: string) => (prefix ? path.startsWith(root) : isUnder(path, root));
		if (roots.some((root) => hit(configured, root) || hit(resolved, root))) {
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

/**
 * A credential is the one kind that beats the deny list, because its own list is
 * narrower: CREDENTIAL_ROOTS names every root it may mount, so a denied entry
 * here still has to be on that list.
 */
function credentialMount(
	entry: { path: string; required: boolean },
	absolute: string,
	resolved: string | undefined,
	warnings: string[],
): Mount | undefined {
	// The allow list is decided first, so a path it does not know is refused by
	// name whether or not it is on disk. Otherwise an absent secret reads as
	// "does not exist" and, when the entry is required, throws instead.
	if (!credentialAllowed(resolved ?? absolute)) {
		warnings.push(`${entry.path} refused: not a known credential path`);
		return undefined;
	}
	if (!resolved) {
		if (entry.required) throw new SandboxUnavailableError(`sandbox mount source does not exist: ${entry.path}`);
		warnings.push(`skipped: ${entry.path} does not exist on this host`);
		return undefined;
	}
	warnings.push(`mounted credential ${entry.path} read-only`);
	return { source: resolved, destination: containerDestination(absolute) };
}

export function resolveReadOnlyMounts(
	entries: Array<{ path: string; required: boolean; credential?: boolean }>,
): MountResolution {
	const mounts: Mount[] = [];
	const warnings: string[] = [];
	for (const entry of entries) {
		const absolute = resolve(entry.path.startsWith("~") ? join(homedir(), entry.path.slice(1)) : entry.path);
		const resolved = hostPath(absolute);
		if (entry.credential) {
			const mount = credentialMount(entry, absolute, resolved, warnings);
			if (mount) mounts.push(mount);
			continue;
		}
		// Everything else is held to the deny list, whether or not it is on disk, so
		// a config that names a secret is told off now rather than when it appears.
		const reason = refusalReason(absolute, resolved ?? absolute);
		if (reason) {
			warnings.push(`${entry.path} ${reason}`);
			continue;
		}
		if (!resolved) {
			if (entry.required) throw new SandboxUnavailableError(`sandbox mount source does not exist: ${entry.path}`);
			warnings.push(`skipped: ${entry.path} does not exist on this host`);
			continue;
		}
		mounts.push({ source: resolved, destination: containerDestination(absolute) });
	}
	return { mounts, warnings };
}

function readAgentEnv(path: string): Record<string, string> | undefined {
	let text: string;
	try {
		const absolute = path.startsWith("~") ? join(homedir(), path.slice(1)) : path;
		text = readFileSync(absolute, "utf8");
	} catch {
		return undefined;
	}
	const values: Record<string, string> = {};
	for (const line of text.split("\n")) {
		const match = /^export ([A-Za-z_][A-Za-z0-9_]*)=(?:'(.*)'|"?(.*?)"?)$/.exec(line.trim());
		if (match) values[match[1]] = match[2] ?? match[3] ?? "";
	}
	return values;
}

interface Placements {
	mounts: Mount[];
	bundle: string;
	nodeCa: string;
}

function placeCertificates(values: Record<string, string>): Placements | { warning: string } {
	const certs = [...new Set([values.SSL_CERT_FILE, values.NODE_EXTRA_CA_CERTS].filter((p): p is string => Boolean(p)))];
	const { mounts, warnings } = resolveReadOnlyMounts(certs.map((path) => ({ path, required: false })));
	if (mounts.length !== certs.length) {
		const reason = warnings[0] ?? "a gateway certificate is missing";
		return { warning: `${reason}, so nothing in the sandbox has a credential path` };
	}
	const placed = new Map(certs.map((path, index) => [path, mounts[index].destination]));
	const bundle = placed.get(values.SSL_CERT_FILE ?? "") ?? mounts[0].destination;
	return { mounts, bundle, nodeCa: placed.get(values.NODE_EXTRA_CA_CERTS ?? "") ?? bundle };
}

/** Point the API address at the host by the name a container can resolve. */
function containerApiHost(value: string | undefined): string {
	return (value ?? "").replace(/\/\/(127\.0\.0\.1|localhost)(:|$)/, "//host.containers.internal$2");
}

function gatewayEnv(values: Record<string, string>, proxy: string, placed: Placements): Record<string, string> {
	const env: Record<string, string> = {
		HTTPS_PROXY: proxy,
		HTTP_PROXY: proxy,
		https_proxy: proxy,
		http_proxy: proxy,
		SSL_CERT_FILE: placed.bundle,
		CURL_CA_BUNDLE: placed.bundle,
		REQUESTS_CA_BUNDLE: placed.bundle,
		GIT_SSL_CAINFO: placed.bundle,
		PGSSLROOTCERT: placed.bundle,
		NODE_EXTRA_CA_CERTS: placed.nodeCa,
		ONECLI_API_HOST: containerApiHost(values.ONECLI_API_HOST),
	};
	// The sandbox's calls to this machine must not go through the gateway: the
	// gateway refuses private destinations, so a proxied call to the OneCLI api
	// on 10256 comes back as a refusal that looks like an outage.
	const noProxy = directHosts(values.NO_PROXY);
	env.NO_PROXY = noProxy;
	env.no_proxy = noProxy;
	return env;
}

/** Everything that must never be proxied, whichever agent file wrote it. */
function directHosts(configured: string | undefined): string {
	const hosts = [...(configured ?? "").split(","), "localhost", "127.0.0.1", "host.containers.internal"];
	return [...new Set(hosts.map((host) => host.trim()).filter(Boolean))].join(",");
}

/**
 * Everything the container needs to send its traffic through the gateway: the
 * proxy URL carrying the agent's own credential, the certificates to trust, and
 * those certificates mounted where the variables point.
 *
 * Nothing is emitted unless both certificates mount, because a proxy whose CA
 * the client cannot read fails every request it is handed.
 */
export function resolveOnecli(settings: SandboxSettings): OneCLISetup {
	const onecli = settings.onecli;
	if (!onecli) return {};
	const values = readAgentEnv(onecli.agentEnv);
	if (!values) return { warning: `${onecli.agentEnv} does not exist, so nothing in the sandbox has a credential path` };
	const proxy = values.HTTPS_PROXY ?? values.https_proxy;
	if (!proxy) return { warning: `${onecli.agentEnv} carries no HTTPS_PROXY` };
	const placed = placeCertificates(values);
	if ("warning" in placed) return placed;
	return { env: gatewayEnv(values, proxy, placed), mounts: placed.mounts }; 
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

function containerEnvironment(names: SandboxNames, settings: SandboxSettings, onecli?: OneCLISetup): string[] {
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
		PATH: `/usr/local/bin:/mise/data/shims:${DOTFILES_BIN}:${CONTAINER_HOME}/.local/bin:/usr/bin:/bin`,
		GOCACHE: "/cache/go-build",
		GOMODCACHE: "/cache/go-mod",
		npm_config_cache: "/cache/npm",
		PIP_CACHE_DIR: "/cache/pip",
		CARGO_HOME: "/cache/cargo",
		UV_CACHE_DIR: "/cache/uv",
		// Go reads guest vCPUs, so the limit comes from the container's cpu count.
		GOMAXPROCS: cpus,
		GOFLAGS: `-p=${cpus}`,
		// Each of these is a flag that stops a CLI refusing to start. The proxy
		// replaces or re-signs whatever the client sends, so none is a credential.
		GH_TOKEN: "injected-by-proxy",
		GITLAB_TOKEN: "injected-by-proxy",
		JIRA_API_TOKEN: "injected-by-proxy",
		ARGOCD_AUTH_TOKEN: "injected-by-proxy",
		AWS_ACCESS_KEY_ID: "AKIAIOSFODNN7EXAMPLE",
		AWS_SECRET_ACCESS_KEY: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
	};
	// Every https client in the container goes through the gateway, and each one
	// has to trust the certificate it mints. A client none of these names
	// covers fails closed rather than leaking a request.
	if (onecli?.env) Object.assign(env, onecli.env);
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

export async function onecliObstacle(names: SandboxNames, onecli: OneCLISetup): Promise<string | undefined> {
	for (const mount of onecli.mounts ?? []) {
		if (!(await containerHasMount(names.container, mount.destination))) return "predates the gateway certificate mount";
	}
	return undefined;
}

export async function createContainer(
	names: SandboxNames,
	settings: SandboxSettings,
	onecli?: OneCLISetup,
): Promise<string[]> {
	const entries = [
		...settings.mounts.readOnly.map((path) => ({ path, required: false })),
		...settings.mounts.repoReadOnly.map((path) => ({ path, required: true })),
		...settings.mounts.credentials.map((path) => ({ path, required: true, credential: true })),
	];
	const { mounts, warnings } = resolveReadOnlyMounts(entries);
	for (const mount of onecli?.mounts ?? []) mounts.push(mount);
	logLines(names, warnings);
	mkdirSync(names.scratchDir, { recursive: true, mode: 0o700 });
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
	// A linked worktree keeps its git metadata outside the workspace, in the
	// parent repo, so the directory the client would have detached otherwise.
	const gitDir = gitCommonDir(names.workspace);
	if (gitDir) args.push("--volume", `${gitDir}:${gitDir}:rw,z`);
	for (const mount of mounts) args.push("--volume", `${mount.source}:${mount.destination}:ro,z`);
	args.push(...containerEnvironment(names, settings, onecli));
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
async function runMiseInstall(names: SandboxNames, extra: string[]): Promise<string[]> {
	const { wanted, warning } = await workspaceTools(names);
	if (warning) return [warning];
	// A repo may name tools its mise.toml does not, so a sandbox gets what its
	// work needs without editing the host's shared tool pins.
	const all = [...new Set([...wanted, ...extra])];
	if (all.length === 0) return [];
	const result = await podman(
		["exec", "--workdir", names.workspace, names.container, "mise", "install", "--yes", "--", ...all],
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
	onecli?: OneCLISetup,
): Promise<string[]> {
	return withRepoLock(names.lockFile, async () => {
		let warnings: string[] = [];
		if (!(await containerExists(names.container))) warnings = await createContainer(names, settings, onecli);
		if (!(await containerRunning(names.container))) {
			const result = await podman(["start", names.container], 2 * 60 * 1000);
			if (result.code !== 0) {
				throw new SandboxUnavailableError(`podman start failed for ${names.container}: ${result.stderr.trim()}`);
			}
		}
		const installWarnings = await runMiseInstall(names, settings.tools);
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

export function createSandboxBashOperations(names: SandboxNames): BashOperations {
	return {
		exec: async (command, cwd, { onData, signal, timeout, env }) => {
			if (signal?.aborted) throw new Error("aborted");
			if (RAW_WORKTREE.test(command)) {
				throw new Error(
					"git worktree is refused here. Use wt: `wt <branch>` creates one, `wt spawn` creates and starts an agent in it, `wt rm <branch>` removes it and closes its workspace. Raw git worktree leaves the herdr workspace and the session store behind.",
				);
			}
			const pidFile = `/tmp/pi-sbx-${randomUUID()}.pid`;
			const args = ["exec", "--workdir", cwd || names.workspace];
			for (const [key, value] of forwardedEnvironment(env)) args.push("--env", `${key}=${value}`);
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
