import type { BashOperations, ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createBashTool } from "@earendil-works/pi-coding-agent";
import {
	createSandboxBashOperations,
	ensureSandbox,
	loadSandboxSettings,
	SandboxUnavailableError,
	type Provisioning,
	type SandboxSettings,
	sandboxNames,
} from "./container.ts";
import { agentEnsureArgs, resolveStackCommand, runStack } from "./onecli-preflight.ts";

type Status = (line: string) => void;
type Notify = (message: string, level: "warning" | "error") => void;

function refuse(detail: string, fix?: string): SandboxUnavailableError {
	return new SandboxUnavailableError(`${detail}${fix ? `. By hand: ${fix}` : ""}`);
}

/** The seam ships in the repo that installs this extension, so find it once. */
function seam(): string {
	const command = resolveStackCommand();
	if (!command) {
		throw refuse(
			"the OneCLI stack command bin/onecli-stack is missing from the checkout that installs this extension",
			"git -C ~/dot_files pull, so the checkout has it",
		);
	}
	return command;
}

/** The gateway has to answer before an agent can be registered against it. */
async function gatewayChain(status: Status): Promise<void> {
	const result = await runStack(seam(), ["ensure"], status);
	if (!result.ok) throw refuse(result.detail ?? "the OneCLI stack is not up", result.fix);
}

/**
 * Every sandbox gets its own agent, named after its container, registered
 * through the seam on the host. Provisioning waits on it and a rejection refuses
 * bash, so a session never runs commands that would answer 401 later.
 */
function registration(vault: string, status: Status): Provisioning {
	return {
		narrate: (line) => status(line),
		register: async (names) => {
			status(`registering ${names.container} on vault ${vault}`);
			const result = await runStack(seam(), agentEnsureArgs(names.container, vault), status);
			if (!result.ok) {
				throw refuse(result.detail ?? `the agent for ${names.container} was not registered`, result.fix);
			}
		},
	};
}

/**
 * An agent outlives its container, so a ghost is cleared on the way in as well
 * as by prune. A cleanup that fails is a warning: the session's own agent is
 * already registered, and nobody should lose bash over somebody else's leftover.
 */
async function clearGhosts(vault: string, notify: Notify): Promise<void> {
	const result = await runStack(seam(), ["agent-reconcile", "--vault", vault], () => {});
	if (!result.ok) {
		notify(`Sandbox agents for removed containers were not cleared: ${result.detail ?? "unknown"}`, "warning");
	}
}

/** A created container still has to reach the gateway the agent names. */
async function reachableFrom(container: string, status: Status): Promise<void> {
	const result = await runStack(seam(), ["probe", "--from-container", container], status);
	if (!result.ok) throw refuse(result.detail ?? "the gateway is unreachable", result.fix);
}

/**
 * Routes the `bash` tool and `!` commands into a per-repo Podman container.
 * A missing container, a broken config or a failed start refuses bash. pi's
 * loader swallows an extension that throws at load time and keeps the built-in
 * bash, so every failure here is registered, never raised.
 */
export default function (pi: ExtensionAPI) {
	const workspace = process.cwd();
	let settings: SandboxSettings | undefined;
	let configError: string | undefined;
	try {
		settings = loadSandboxSettings(workspace);
	} catch (error) {
		configError = error instanceof Error ? error.message : String(error);
	}
	if (settings && !settings.enabled) return;

	let operations: BashOperations | undefined;
	// One provisioning run per session, covering the agent too. A bash call only
	// waits on it, never restarts a container someone stopped.
	let preparation: Promise<void> | undefined;

	async function ready(): Promise<void> {
		if (configError) throw new SandboxUnavailableError(configError);
		if (!preparation || !operations) {
			throw new SandboxUnavailableError("the sandbox is not ready for this session");
		}
		await preparation;
	}

	const delegate: BashOperations = {
		exec: async (command, cwd, options) => {
			await ready();
			if (!operations) throw new SandboxUnavailableError("the sandbox is not ready for this session");
			return operations.exec(command, cwd, options);
		},
	};

	pi.on("session_start", async (_event, ctx) => {
		const status: Status = (line) => ctx.ui.setStatus("sandbox", ctx.ui.theme.fg("muted", `Sandbox: ${line}`));
		const notify: Notify = (message, level) => ctx.ui.notify(message, level);
		if (configError) {
			ctx.ui.setStatus("sandbox", ctx.ui.theme.fg("error", "Sandbox: misconfigured"));
			notify(`Sandbox unavailable, bash will refuse to run: ${configError}`, "error");
			return;
		}
		try {
			const resolved = loadSandboxSettings(workspace, { projectTrusted: ctx.isProjectTrusted() });
			if (!resolved.onecli) {
				throw refuse("sandbox config needs onecli.vault, the vault a sandbox agent is registered against");
			}
			const vault = resolved.onecli.vault;
			const names = sandboxNames(workspace, resolved);
			operations = createSandboxBashOperations(names);
			status(`starting ${names.container}`);
			// The agent is part of preparation, so a command that starts before it
			// exists waits rather than running without a credential path.
			preparation = (async () => {
				await gatewayChain(status);
				const warnings = await ensureSandbox(names, resolved, registration(vault, status));
				status(`checking ${names.container} can reach the gateway`);
				await reachableFrom(names.container, status);
				ctx.ui.setStatus("sandbox", ctx.ui.theme.fg("accent", `Sandbox: ${names.container}`));
				for (const warning of warnings) notify(`Sandbox: ${warning}`, "warning");
			})();
			await preparation;
			// After the session is usable, so a slow pass cannot hold up the first
			// command, and a failure is only a warning.
			void clearGhosts(vault, notify);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			ctx.ui.setStatus("sandbox", ctx.ui.theme.fg("error", "Sandbox: unavailable"));
			notify(`Sandbox unavailable, bash will refuse to run: ${message}`, "error");
		}
	});

	const bash = createBashTool(workspace, { operations: delegate });
	// pi's bash tool reads the session from a fifth argument its declared type
	// stops short of, and that argument is what puts PI_* into the environment.
	type BashParams = Parameters<typeof bash.execute>[1];
	type BashUpdate = Parameters<typeof bash.execute>[3];
	const runBash = bash.execute as unknown as (
		id: string,
		params: BashParams,
		signal: AbortSignal | undefined,
		onUpdate: BashUpdate,
		ctx: unknown,
	) => Promise<Awaited<ReturnType<typeof bash.execute>>>;

	pi.registerTool({
		...bash,
		async execute(id, params, signal, onUpdate, ctx) {
			await ready();
			return runBash(id, params, signal, onUpdate, ctx);
		},
	});

	pi.on("user_bash", async () => {
		await ready();
		return { operations: delegate };
	});
}
