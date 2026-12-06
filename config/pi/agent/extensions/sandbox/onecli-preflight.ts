import { spawn } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";

/**
 * Everything about how this machine runs the stack lives in `bin/onecli-stack`,
 * so this file only runs it and reads the answer: no compose file, no podman
 * output, and a cluster deployment replaces that one script.
 */
export interface PreflightResult {
	ok: boolean;
	version?: string;
	detail?: string;
	fix?: string;
}

const SEAM = "bin/onecli-stack";

/**
 * One agent per container, named after it, so `onecli agents list` and
 * `podman ps` line up and revoking one sandbox leaves the others alone. The name
 * is not passed: the seam takes the container's, so the two cannot drift.
 */
export function agentEnsureArgs(container: string, vault: string): string[] {
	return ["agent-ensure", "--container", container, "--vault", vault];
}

// Above the seam's own worst case (lock 600s + machine 300s + stack 180s), so a
// bounded, named failure from the seam wins over this one, which cannot name a
// piece.
const TIMEOUT_MS = 30 * 60 * 1000;

/**
 * The seam ships beside this extension, so the repo is found by walking up from
 * it. pi loads the extension through a symlink, and the real path is the one
 * that leads back to the checkout.
 */
export function stackCommand(from: string): string | undefined {
	let directory = from;
	for (let depth = 0; depth < 8; depth += 1) {
		const candidate = join(directory, SEAM);
		if (existsSync(candidate)) return candidate;
		const parent = dirname(directory);
		if (parent === directory) return undefined;
		directory = parent;
	}
	return undefined;
}

export function resolveStackCommand(directory = import.meta.dirname): string | undefined {
	try {
		return stackCommand(realpathSync(directory));
	} catch {
		return stackCommand(directory);
	}
}

function parseResult(text: string): PreflightResult | undefined {
	const lines = text.trim().split("\n");
	for (let index = lines.length - 1; index >= 0; index -= 1) {
		const line = lines[index].trim();
		if (!line.startsWith("{")) continue;
		try {
			return JSON.parse(line) as PreflightResult;
		} catch {
			continue;
		}
	}
	return undefined;
}

/**
 * Runs one seam verb. Progress arrives on stderr as `progress: ...` and goes to
 * the session's status line, so a slow machine start does not look like a hang.
 */
export function runStack(
	command: string,
	args: string[],
	onProgress: (line: string) => void,
): Promise<PreflightResult> {
	return new Promise((resolve) => {
		// Its own process group, so the timeout can end the compose or podman work
		// the seam started rather than only the shell that was waiting on it.
		const child = spawn("bash", [command, ...args], { stdio: ["ignore", "pipe", "pipe"], detached: true });
		let stdout = "";
		let stderr = "";
		let pending = "";
		let settled = false;
		const settle = (result: PreflightResult) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			resolve(result);
		};
		const timer = setTimeout(() => {
			if (child.pid) {
				try {
					process.kill(-child.pid, "SIGKILL");
				} catch {
					child.kill("SIGKILL");
				}
			}
			settle({ ok: false, detail: `the OneCLI stack did not settle within ${TIMEOUT_MS / 60000} minutes` });
		}, TIMEOUT_MS);

		child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
		child.stderr.on("data", (chunk: Buffer) => {
			stderr += chunk.toString();
			pending += chunk.toString();
			const lines = pending.split("\n");
			pending = lines.pop() ?? "";
			for (const line of lines) {
				const progress = /^progress: (.*)$/.exec(line.trim());
				if (progress) onProgress(progress[1]);
			}
		});
		child.on("error", (error) => settle({ ok: false, detail: `could not run ${command}: ${error.message}` }));
		child.on("close", (code) => {
			const parsed = parseResult(stdout);
			if (parsed) {
				// The exit code wins when it contradicts the answer: a seam that says
				// ok and then fails did not settle the chain.
				if (parsed.ok && code !== 0) {
					settle({ ok: false, detail: parsed.detail ?? `${command.split("/").pop()} reported ok but exited ${code}` });
					return;
				}
				settle(parsed);
				return;
			}
			const last = stderr
				.split("\n")
				.map((line) => line.trim())
				.filter((line) => line && !line.startsWith("progress: "))
				.pop();
			settle({
				ok: false,
				detail: last ?? `${command.split("/").pop()} ${args.join(" ")} exited ${code}`,
			});
		});
	});
}
