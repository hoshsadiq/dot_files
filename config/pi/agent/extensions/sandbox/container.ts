import { spawn } from "node:child_process";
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
	mounts: { readOnly: string[] };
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
}

export interface Mount {
	source: string;
	destination: string;
}

/** The sandbox could not be brought up, so nothing may run. */
export class SandboxUnavailableError extends Error {}

const CONTAINER_HOME = "/home/dev";
const SIGTERM_EXIT = 128 + 15;
const LOCK_WAIT_MS = 15 * 60 * 1000;

/** Never mountable, whatever a config or a repo asks for. */
const SECRETS = [".ssh", ".gnupg", ".aws", ".kube", ".config/gh", ".docker", ".netrc", ".npmrc", ".pi/agent"];

/** Host caches: volumes replace them, so a mount would only hide the wrong data. */
const HOST_CACHES = [".cache", ".local/share/mise", ".local/state", "Library/Caches"];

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

/**
 * Defaults from config.json, then the repo's own `.pi/sandbox.json` when the
 * project is trusted. A repo cannot switch the sandbox off, only retune it.
 */
export function loadSandboxSettings(workspace: string, options: { projectTrusted: boolean } = { projectTrusted: false }): SandboxSettings {
	const defaults = readJson(defaultsPath);
	if (!defaults) throw new SandboxUnavailableError(`sandbox config missing or unreadable: ${defaultsPath}`);
	const overridePath = join(workspace, ".pi", "sandbox.json");
	const override = options.projectTrusted ? (readJson(overridePath) ?? {}) : {};
	const merged = {
		...defaults,
		...override,
		volumes: {
			...((defaults.volumes as SandboxSettings["volumes"]) ?? {}),
			...((override.volumes as Partial<SandboxSettings["volumes"]>) ?? {}),
		},
		mounts: {
			readOnly: [
				...(((defaults.mounts as SandboxSettings["mounts"])?.readOnly) ?? []),
				...(((override.mounts as SandboxSettings["mounts"])?.readOnly) ?? []),
			],
		},
	} as SandboxSettings;
	merged.enabled = defaults.enabled !== false && process.env.PI_SANDBOX !== "off";
	return merged;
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

function refusalReason(configured: string, resolved: string): string | undefined {
	const home = homedir();
	for (const secret of [...SECRETS, ...HOST_CACHES]) {
		const denied = join(home, secret);
		if (isUnder(configured, denied) || isUnder(resolved, hostPath(denied) ?? denied)) {
			return `refused: ${secret} is never mounted into the sandbox`;
		}
	}
	const binaryRoot = HOST_BINARIES.find((root) => isUnder(resolved, root) || isUnder(configured, root));
	if (binaryRoot) return `refused: ${binaryRoot} holds host binaries, which do not run in the sandbox`;
	return undefined;
}

/**
 * Resolved sources, mounted read-only at their path under the container's home.
 * A source that does not resolve is an error and a denied source is logged,
 * never mounted.
 */
export function resolveReadOnlyMounts(configured: string[]): { mounts: Mount[]; refusals: string[] } {
	const mounts: Mount[] = [];
	const refusals: string[] = [];
	for (const entry of configured) {
		const absolute = resolve(entry.startsWith("~") ? join(homedir(), entry.slice(1)) : entry);
		const resolved = hostPath(absolute);
		if (!resolved) {
			throw new SandboxUnavailableError(`sandbox mount source does not exist: ${entry}`);
		}
		const reason = refusalReason(absolute, resolved);
		if (reason) {
			refusals.push(`${entry} ${reason}`);
			continue;
		}
		mounts.push({ source: resolved, destination: containerDestination(absolute) });
	}
	return { mounts, refusals };
}

function logRefusals(names: SandboxNames, refusals: string[]): void {
	if (refusals.length === 0) return;
	mkdirSync(dirname(names.logFile), { recursive: true });
	const stamp = new Date().toISOString();
	for (const refusal of refusals) appendFileSync(names.logFile, `${stamp} ${names.container} ${refusal}\n`);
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

function sleep(ms: number): Promise<void> {
	return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

function containerEnvironment(names: SandboxNames, settings: SandboxSettings): string[] {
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

export async function createContainer(names: SandboxNames, settings: SandboxSettings): Promise<string[]> {
	const { mounts, refusals } = resolveReadOnlyMounts(settings.mounts.readOnly);
	logRefusals(names, refusals);
	const args = [
		"create",
		"--name",
		names.container,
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
		"--tmpfs",
		"/tmp:rw,mode=1777",
		"--workdir",
		names.workspace,
		"--label",
		`pi-sbx.repo=${names.repo}`,
		"--label",
		`pi-sbx.workspace=${names.workspace}`,
		"--volume",
		`${names.workspace}:${names.workspace}:rw`,
		"--volume",
		`${names.modulesVolume}:${names.workspace}/node_modules:rw`,
		"--volume",
		`${names.miseVolume}:/mise:rw`,
		"--volume",
		`${names.cacheVolume}:/cache:rw`,
	];
	for (const mount of mounts) args.push("--volume", `${mount.source}:${mount.destination}:ro`);
	args.push(...containerEnvironment(names, settings));
	args.push(settings.image, "sleep", "infinity");
	const result = await podman(args, 5 * 60 * 1000);
	if (result.code !== 0) {
		throw new SandboxUnavailableError(`podman create failed for ${names.container}: ${result.stderr.trim()}`);
	}
	return refusals;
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
export async function workspaceTools(names: SandboxNames): Promise<string[]> {
	const listing = await podman(["exec", "--workdir", names.workspace, names.container, "mise", "ls", "--current", "--json"]);
	if (listing.code !== 0) {
		throw new SandboxUnavailableError(`mise ls failed in ${names.container}: ${listing.stderr.trim()}`);
	}
	const tools = JSON.parse(listing.stdout) as Record<string, MiseTool[]>;
	const workspace = hostPath(names.workspace) ?? names.workspace;
	const wanted: string[] = [];
	for (const [name, versions] of Object.entries(tools)) {
		for (const entry of versions) {
			const source = entry.source?.path;
			if (!source || !isUnder(source, workspace)) continue;
			wanted.push(`${name}@${entry.requested_version ?? "latest"}`);
		}
	}
	return wanted;
}

export async function installTools(names: SandboxNames): Promise<void> {
	await withRepoLock(names.lockFile, async () => {
		const wanted = await workspaceTools(names);
		if (wanted.length === 0) return;
		const result = await podman(
			["exec", "--workdir", names.workspace, names.container, "mise", "install", "--yes", "--", ...wanted],
			30 * 60 * 1000,
		);
		if (result.code !== 0) {
			throw new SandboxUnavailableError(
				`mise install failed in ${names.container}: ${(result.stderr || result.stdout).trim()}`,
			);
		}
	});
}

/**
 * Create, start and provision the container. Called once per session; a
 * container already running for this repo is reused.
 */
export async function ensureSandbox(names: SandboxNames, settings: SandboxSettings): Promise<string[]> {
	let refusals: string[] = [];
	if (!(await containerExists(names.container))) refusals = await createContainer(names, settings);
	if (!(await containerRunning(names.container))) {
		const result = await podman(["start", names.container], 2 * 60 * 1000);
		if (result.code !== 0) {
			throw new SandboxUnavailableError(`podman start failed for ${names.container}: ${result.stderr.trim()}`);
		}
	}
	await installTools(names);
	return refusals;
}

/** Only PI_* travels in from the host; everything else is the container's own env. */
function forwardedEnvironment(env: NodeJS.ProcessEnv | undefined): Array<[string, string]> {
	if (!env) return [];
	return Object.entries(env).filter(
		(entry): entry is [string, string] => entry[0].startsWith("PI_") && typeof entry[1] === "string",
	);
}

async function killProcessGroup(names: SandboxNames, pidFile: string): Promise<void> {
	await podman(["exec", names.container, "bash", "-c", `kill -TERM -"$(cat ${pidFile})" 2>/dev/null || true`]);
}

/**
 * The only bash backend: every command is a `podman exec`. A container that is
 * not running is an error, never a reason to fall back to the host.
 */
export function createSandboxBashOperations(names: SandboxNames): BashOperations {
	return {
		exec: async (command, cwd, { onData, signal, timeout, env }) => {
			if (signal?.aborted) throw new Error("aborted");
			const pidFile = `/tmp/pi-sbx-${randomUUID()}.pid`;
			const args = ["exec", "--workdir", cwd || names.workspace];
			for (const [key, value] of forwardedEnvironment(env)) args.push("--env", `${key}=${value}`);
			// setsid gives the command its own process group, so an aborted or timed out
			// call can be killed whole. --wait keeps the exit code and the output.
			const script = `printf '%s\\n' "$$" > ${pidFile}\ntrap 'rm -f ${pidFile}' EXIT\n${command}`;
			args.push(names.container, "setsid", "--wait", "bash", "-c", script);

			return new Promise((resolvePromise, rejectPromise) => {
				const child = spawn("podman", args, { stdio: ["ignore", "pipe", "pipe"] });
				let timedOut = false;
				child.stdout.on("data", (chunk: Buffer) => onData(chunk));
				child.stderr.on("data", (chunk: Buffer) => onData(chunk));

				const stop = async () => {
					child.kill("SIGTERM");
					await killProcessGroup(names, pidFile);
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
					if (signal?.aborted && code !== 0) return rejectPromise(new Error("aborted"));
					if (timedOut) return rejectPromise(new Error(`timeout:${timeout}`));
					if (code === 125) {
						const state = await podman(["container", "inspect", "--format", "{{.State.Status}}", names.container]);
						rejectPromise(
							new SandboxUnavailableError(
								`sandbox container ${names.container} is ${state.stdout.trim() || "unavailable"}; ` +
									"nothing ran on the host. Restart the pi session to bring the sandbox back.",
							),
						);
						return;
					}
					resolvePromise({ exitCode: code === null ? SIGTERM_EXIT : code });
				});
			});
		},
	};
}
