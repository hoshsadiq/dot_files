import type { BashOperations, ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createBashTool } from "@earendil-works/pi-coding-agent";
import {
	createSandboxBashOperations,
	ensureSandbox,
	loadSandboxSettings,
	SandboxUnavailableError,
	sandboxNames,
} from "./container.ts";

/**
 * Routes the `bash` tool and `!` commands into a per-repo Podman container.
 * Without that container, bash refuses to run: the host is never the fallback.
 */
export default function (pi: ExtensionAPI) {
	const workspace = process.cwd();
	if (!loadSandboxSettings(workspace).enabled) return;

	let operations: BashOperations | undefined;
	// One provisioning run per session. A bash call only waits on it, never
	// restarts a container someone stopped.
	let preparation: Promise<string[]> | undefined;

	const start = (): Promise<string[]> => {
		if (!preparation) {
			return Promise.reject(new SandboxUnavailableError("the sandbox is not ready for this session"));
		}
		return preparation;
	};

	const delegate: BashOperations = {
		exec: async (command, cwd, options) => {
			await start();
			if (!operations) throw new SandboxUnavailableError("the sandbox is not ready for this session");
			return operations.exec(command, cwd, options);
		},
	};

	pi.on("session_start", async (_event, ctx) => {
		const settings = loadSandboxSettings(workspace, { projectTrusted: ctx.isProjectTrusted() });
		const names = sandboxNames(workspace, settings);
		operations = createSandboxBashOperations(names);
		ctx.ui.setStatus("sandbox", ctx.ui.theme.fg("muted", `Sandbox: starting ${names.container}`));
		preparation = ensureSandbox(names, settings);
		try {
			const refusals = await preparation;
			ctx.ui.setStatus("sandbox", ctx.ui.theme.fg("accent", `Sandbox: ${names.container}`));
			for (const refusal of refusals) ctx.ui.notify(`Sandbox mount ${refusal}`, "warning");
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			ctx.ui.setStatus("sandbox", ctx.ui.theme.fg("error", "Sandbox: unavailable"));
			ctx.ui.notify(`Sandbox unavailable, bash will refuse to run: ${message}`, "error");
		}
	});

	const bash = createBashTool(workspace, { operations: delegate });

	pi.registerTool({
		...bash,
		async execute(id, params, signal, onUpdate) {
			await start();
			return bash.execute(id, params, signal, onUpdate);
		},
	});

	pi.on("user_bash", async () => {
		await start();
		return { operations: delegate };
	});
}
