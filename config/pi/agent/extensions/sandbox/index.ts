import type { BashOperations, ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createBashTool } from "@earendil-works/pi-coding-agent";
import {
	createSandboxBashOperations,
	ensureSandbox,
	loadSandboxSettings,
	onecliObstacle,
	resolveOnecli,
	SandboxUnavailableError,
	type OneCLISetup,
	type SandboxNames,
	type SandboxSettings,
	sandboxNames,
} from "./container.ts";
import { resolveStackCommand, runStack } from "./onecli-preflight.ts";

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

/**
 * The whole credential chain, settled before a container exists, because the
 * proxy environment is fixed at creation. A session with no agent file has
 * nothing to wire, and keeps its warning instead of refusing bash.
 */
async function gatewayChain(onecli: OneCLISetup, status: Status): Promise<OneCLISetup | undefined> {
	if (!onecli.env) return undefined;
	const result = await runStack(seam(), ["ensure"], status);
	if (!result.ok) throw refuse(result.detail ?? "the OneCLI stack is not up", result.fix);
	return onecli;
}

/** A created container still has to reach the gateway the environment names. */
async function reachableFrom(container: string, status: Status): Promise<void> {
	const result = await runStack(seam(), ["probe", "--from-container", container], status);
	if (!result.ok) throw refuse(result.detail ?? "the gateway is unreachable", result.fix);
}

/**
 * Reusing a container keeps its old mounts and its old image, so the credential
 * path is offered only when the container can use it. Half a gateway fails in
 * ways that look like anything but a gateway.
 */
async function announceGateway(names: SandboxNames, onecli: OneCLISetup, notify: Notify): Promise<void> {
	if (onecli.warning) {
		notify(`Sandbox gateway: ${onecli.warning}`, "warning");
		return;
	}
	const obstacle = await onecliObstacle(names, onecli);
	if (obstacle) {
		notify(
			`Sandbox gateway: ${names.container} ${obstacle}, so this session has no credential path. ` +
				`Run \`podman rm -f ${names.container}\`, then restart pi.`,
			"warning",
		);
	}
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
	// One provisioning run per session, covering the credential path too. A bash
	// call only waits on it, never restarts a container someone stopped.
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
			const names = sandboxNames(workspace, resolved);
			const onecli = resolveOnecli(resolved);
			operations = createSandboxBashOperations(names);
			status(`starting ${names.container}`);
			// The credential path is part of preparation, so a command that starts
			// before it is settled waits rather than running unauthenticated.
			preparation = (async () => {
				const gateway = await gatewayChain(onecli, status);
				const warnings = await ensureSandbox(names, resolved, gateway);
				if (gateway) await reachableFrom(names.container, status);
				ctx.ui.setStatus("sandbox", ctx.ui.theme.fg("accent", `Sandbox: ${names.container}`));
				for (const warning of warnings) notify(`Sandbox mount ${warning}`, "warning");
				await announceGateway(names, gateway ?? onecli, notify);
			})();
			await preparation;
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
