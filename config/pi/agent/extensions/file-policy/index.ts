import { join } from "node:path";
import { CONFIG_DIR_NAME, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
	addGlobalGrant,
	buildPolicy,
	type Candidate,
	candidateFor,
	canonicalise,
	decide,
	dirScope,
	type Grants,
	gitRoot,
	loadConfig,
	logRefusal,
	newGrants,
	type Policy,
	projectScope,
	readGrants,
	scopeRefusal,
	widenHint,
} from "./policy.ts";

/** Six outcomes, widest last before the refusal. */
const OUTCOMES = [
	"allow once",
	"allow this file for the session",
	"allow this directory for the session",
	"allow this project for the session",
	"always allow this directory",
	"deny",
];

/**
 * The only answers that widen access. Everything else, deny included, must
 * refuse: an allowlist cannot be defeated by a label nobody thought about.
 */
const GRANTS = OUTCOMES.filter((outcome) => outcome !== "deny");

/**
 * A test run points this at its own config so it never writes the operator's
 * real grant file or log. Nothing a model can do sets an environment variable.
 */
const CONFIG_PATH = process.env.PI_FILE_POLICY_CONFIG || join(import.meta.dirname, "config.json");

export default function (pi: ExtensionAPI) {
	const sessions = new Map<string, Grants>();
	let policy: Policy | undefined;
	let configError: string | undefined;
	let warnings: string[] = [];

	function grantsFor(id: string): Grants {
		let grants = sessions.get(id);
		if (!grants) {
			grants = newGrants();
			sessions.set(id, grants);
		}
		return grants;
	}

	function load(ctx: ExtensionContext): void {
		const loaded = loadPolicy(ctx);
		policy = loaded.policy;
		configError = loaded.configError;
		warnings = loaded.warnings;
	}

	pi.on("session_start", async (_event, ctx) => {
		load(ctx);
		if (!ctx.hasUI) return;
		if (configError) {
			ctx.ui.notify(`File policy misconfigured, every file tool call will refuse: ${configError}`, "error");
			return;
		}
		for (const warning of warnings) ctx.ui.notify(warning, "warning");
	});

	pi.on("session_shutdown", async (_event, ctx) => {
		sessions.delete(ctx.sessionManager.getSessionId());
	});

	pi.on("tool_call", async (event, ctx) => {
		const input = (event.input ?? {}) as Record<string, unknown>;
		const candidate = candidateFor(event.toolName, input, ctx.cwd);
		if (!candidate) return;
		if (!policy && !configError) load(ctx);
		if (!policy) return unchecked(candidate, configError);
		const grants = grantsFor(ctx.sessionManager.getSessionId());
		const verdict = decide(policy, candidate, projectRootOf(ctx), grants);
		if (verdict.kind === "allow") return;
		if (verdict.kind === "ask") return ask(ctx, policy, candidate, grants, verdict.reason);
		return refuse(policy, candidate, verdict.reason);
	});
}

/** No config means no deny list, so nothing is checked and nothing passes. */
function unchecked(candidate: Candidate, configError: string | undefined): { block: true; reason: string } {
	return {
		block: true,
		reason: `Refused: ${candidate.path} was not checked, the file policy has no config (${configError ?? "unknown error"}). Fix config.json and restart.`,
	};
}

async function ask(
	ctx: ExtensionContext,
	policy: Policy,
	candidate: Candidate,
	grants: Grants,
	title: string,
): Promise<{ block: true; reason: string } | undefined> {
	if (!ctx.hasUI) return refuse(policy, candidate, `${title} ${widenHint(policy.config)}`);
	const choice = await ctx.ui.select(title, OUTCOMES);
	if (!choice || !GRANTS.includes(choice)) {
		return refuse(policy, candidate, `${candidate.tool} of ${candidate.path} was not granted (${choice ?? "dismissed"}).`);
	}
	const refused = apply(choice, candidate, grants, policy);
	return refused ? refuse(policy, candidate, `${refused}, so the call is still refused.`) : undefined;
}

/** The root is compared against resolved candidates, so it must be resolved too. */
function projectRootOf(ctx: ExtensionContext): string {
	return canonicalise(gitRoot(ctx.cwd) ?? ctx.cwd);
}

/** Log the refusal, then stop the call. Every path that blocks goes through here. */
function refuse(policy: Policy, candidate: Candidate, reason: string): { block: true; reason: string } {
	const text = `Refused: ${reason}`;
	logRefusal(policy.config.logPath, { tool: candidate.tool, path: candidate.path, reason: text });
	return { block: true, reason: text };
}

/**
 * Widen access as the operator asked, or say why that scope cannot be created.
 * A scope holding a deny entry would hand over the secret it contains.
 */
function apply(choice: string, candidate: Candidate, grants: Grants, policy: Policy): string | undefined {
	if (choice === "allow this file for the session") {
		grants.files.add(candidate.path);
		return undefined;
	}
	const scope = grantScope(choice, candidate);
	if (!scope) return undefined;
	const refused = scopeRefusal(policy, scope);
	if (refused) return `the grant was not created: ${refused}`;
	if (choice === "always allow this directory") {
		const problem = addGlobalGrant(policy.config.globalPolicy, scope);
		if (problem) return `the grant was not written: ${problem}`;
	}
	grants.dirs.add(scope);
	return undefined;
}

function grantScope(choice: string, candidate: Candidate): string | undefined {
	if (choice === "allow this project for the session") return projectScope(candidate.path);
	if (choice === "allow this directory for the session") return dirScope(candidate.path);
	if (choice === "always allow this directory") return dirScope(candidate.path);
	return undefined;
}

interface Loaded {
	policy?: Policy;
	configError?: string;
	warnings: string[];
}

function loadPolicy(ctx: ExtensionContext): Loaded {
	try {
		const config = loadConfig(CONFIG_PATH);
		const policy = buildPolicy(config);
		const global = readGrants(policy, config.globalPolicy);
		policy.globalGrants = global.paths;
		const warnings = logGrantRefusals(config.logPath, config.globalPolicy, global.refused);
		policy.protectedPaths = [
			join(projectRootOf(ctx), CONFIG_DIR_NAME, config.projectPolicy),
			canonicalise(import.meta.dirname),
		];
		if (ctx.isProjectTrusted()) {
			const file = policy.protectedPaths[0];
			const project = readGrants(policy, file);
			policy.projectGrants = project.paths;
			warnings.push(...logGrantRefusals(config.logPath, file, project.refused));
		}
		return { policy, warnings };
	} catch (error) {
		return { configError: `${CONFIG_PATH}: ${error instanceof Error ? error.message : String(error)}`, warnings: [] };
	}
}

function logGrantRefusals(logPath: string, file: string, refused: string[]): string[] {
	return refused.map((entry) => {
		const reason = `Refused a grant in ${file}: ${entry}`;
		logRefusal(logPath, { tool: "policy", path: file, reason });
		return reason;
	});
}
