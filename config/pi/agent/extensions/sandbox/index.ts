import type { BashOperations, ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createBashTool } from "@earendil-works/pi-coding-agent";
import {
	createSandboxBashOperations,
	ensureSandbox,
	loadSandboxSettings,
	proxyObstacle,
	resolveProxy,
	SandboxUnavailableError,
	type SandboxSettings,
	sandboxNames,
} from "./container.ts";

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
		if (configError) {
			ctx.ui.setStatus("sandbox", ctx.ui.theme.fg("error", "Sandbox: misconfigured"));
			ctx.ui.notify(`Sandbox unavailable, bash will refuse to run: ${configError}`, "error");
			return;
		}
		try {
			const resolved = loadSandboxSettings(workspace, { projectTrusted: ctx.isProjectTrusted() });
			const names = sandboxNames(workspace, resolved);
			const proxy = resolveProxy(resolved);
			let proxyEnv: Record<string, string> = {};
			operations = createSandboxBashOperations(names, () => proxyEnv);
			ctx.ui.setStatus("sandbox", ctx.ui.theme.fg("muted", `Sandbox: starting ${names.container}`));
			// The credential path is part of preparation, so a command that starts
			// before it is settled waits rather than running unauthenticated.
			preparation = (async () => {
				const warnings = await ensureSandbox(names, resolved, proxy.mount);
				ctx.ui.setStatus("sandbox", ctx.ui.theme.fg("accent", `Sandbox: ${names.container}`));
				for (const warning of warnings) ctx.ui.notify(`Sandbox mount ${warning}`, "warning");
				// Reusing a container keeps its old mounts and its old image, so the
				// credential path is offered only when the container can use it. Half
				// a proxy fails in ways that look like anything but a proxy.
				const obstacle = await proxyObstacle(names, proxy);
				if (proxy.warning) {
					ctx.ui.notify(`Sandbox proxy: ${proxy.warning}`, "warning");
					return;
				}
				if (obstacle) {
					ctx.ui.notify(
						`Sandbox proxy: ${names.container} ${obstacle}, so this session has no credential path. ` +
							`Run \`mise run sandbox:build\` and \`podman rm -f ${names.container}\`, then restart pi.`,
						"warning",
					);
					return;
				}
				proxyEnv = proxy.env;
			})();
			await preparation;
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			ctx.ui.setStatus("sandbox", ctx.ui.theme.fg("error", "Sandbox: unavailable"));
			ctx.ui.notify(`Sandbox unavailable, bash will refuse to run: ${message}`, "error");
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
