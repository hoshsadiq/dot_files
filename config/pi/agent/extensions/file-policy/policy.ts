import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";

export interface PolicyConfig {
	denyPaths: string[];
	denyPatterns: string[];
	globalPolicy: string;
	projectPolicy: string;
	logPath: string;
}

/**
 * Every built-in tool that touches a path, and the argument that names it.
 * grep and find take a search root there, not a single file.
 */
const FILE_TOOLS: Record<string, { arg: string; required: boolean; searchRoot: boolean }> = {
	read: { arg: "path", required: true, searchRoot: false },
	write: { arg: "path", required: true, searchRoot: false },
	edit: { arg: "path", required: true, searchRoot: false },
	ls: { arg: "path", required: false, searchRoot: false },
	grep: { arg: "path", required: false, searchRoot: true },
	find: { arg: "path", required: false, searchRoot: true },
};

export interface Candidate {
	tool: string;
	arg: string;
	path: string;
	searchRoot: boolean;
}

export interface DenyEntry {
	/** The text as written in config.json, because the reason must name it. */
	label: string;
	path: string;
}

export interface Grants {
	files: Set<string>;
	dirs: Set<string>;
}

export interface Policy {
	config: PolicyConfig;
	deny: DenyEntry[];
	patterns: string[];
	globalGrants: string[];
	projectGrants: string[];
}

export interface GrantFile {
	paths: string[];
	refused: string[];
}

export type Verdict =
	| { kind: "allow" }
	| { kind: "deny"; reason: string }
	| { kind: "ask"; reason: string };

export function newGrants(): Grants {
	return { files: new Set(), dirs: new Set() };
}

export function expandHome(text: string): string {
	if (text === "~") return homedir();
	if (text.startsWith("~/")) return join(homedir(), text.slice(2));
	return text;
}

/**
 * Resolve symlinks in the deepest ancestor that exists, then append the rest.
 * A write target that does not exist yet still resolves, and a link inside the
 * project pointing at ~/.ssh resolves to the secret itself.
 */
export function canonicalise(target: string): string {
	let head = resolve(expandHome(target));
	const tail: string[] = [];
	for (;;) {
		try {
			const real = realpathSync(head);
			return join(real, ...tail);
		} catch {
			const parent = dirname(head);
			if (parent === head) return join(head, ...tail);
			tail.unshift(basename(head));
			head = parent;
		}
	}
}

export function isInside(parent: string, child: string): boolean {
	if (child === parent) return true;
	return child.startsWith(parent.endsWith(sep) ? parent : `${parent}${sep}`);
}

function patternMatches(pattern: string, name: string): boolean {
	const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&");
	return new RegExp(`^${escaped.replace(/\*/g, ".*").replace(/\?/g, ".")}$`).test(name);
}

export function loadConfig(path: string): PolicyConfig {
	// denyPaths keep their ~ form: the refusal reason must name the entry the operator wrote.
	const raw = JSON.parse(readFileSync(path, "utf8")) as Partial<PolicyConfig>;
	const strings = (value: unknown, field: string): string[] => {
		if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
			throw new Error(`config.json field "${field}" must be a list of strings`);
		}
		return value as string[];
	};
	const text = (value: unknown, field: string): string => {
		if (typeof value !== "string" || value.length === 0) {
			throw new Error(`config.json field "${field}" must be a non-empty string`);
		}
		return value;
	};
	// fs does not expand ~, so the two absolute paths are expanded here and
	// nothing downstream has to remember.
	const absolute = (value: unknown, field: string): string => {
		const expanded = expandHome(text(value, field));
		if (!isAbsolute(expanded)) throw new Error(`config.json field "${field}" must be absolute or start with ~`);
		return expanded;
	};
	return {
		denyPaths: strings(raw.denyPaths, "denyPaths"),
		denyPatterns: strings(raw.denyPatterns, "denyPatterns"),
		globalPolicy: absolute(raw.globalPolicy, "globalPolicy"),
		projectPolicy: text(raw.projectPolicy, "projectPolicy"),
		logPath: absolute(raw.logPath, "logPath"),
	};
}

export function buildPolicy(config: PolicyConfig): Policy {
	return {
		config,
		deny: config.denyPaths.map((label) => ({ label, path: canonicalise(label) })),
		patterns: config.denyPatterns,
		globalGrants: [],
		projectGrants: [],
	};
}

/** The deny entry that covers this path, if any. A hard-coded deny outranks every grant. */
export function denyEntryFor(policy: Policy, path: string): DenyEntry | undefined {
	for (const entry of policy.deny) {
		if (isInside(entry.path, path)) return entry;
	}
	const name = basename(path);
	for (const pattern of policy.patterns) {
		if (patternMatches(pattern, name)) return { label: pattern, path };
	}
	return undefined;
}

/**
 * The deny entry that sits inside this path. A grant of ~ or a search root over
 * it would reach ~/.ssh without naming it, which is the same act as reading it.
 */
export function denyInside(policy: Policy, path: string): DenyEntry | undefined {
	for (const entry of policy.deny) {
		if (isInside(path, entry.path)) return entry;
	}
	return undefined;
}

/** Why a directory cannot be granted, or undefined when it can. */
export function scopeRefusal(policy: Policy, directory: string): string | undefined {
	const direct = denyEntryFor(policy, directory);
	if (direct) return `${directory} is on the hard-coded deny list (${direct.label})`;
	const inside = denyInside(policy, directory);
	if (inside) return `${directory} contains ${inside.label}, which is on the hard-coded deny list`;
	return undefined;
}

/** Why a grant file entry is unusable, or undefined when it is fine. */
function grantRefusal(policy: Policy, label: string, expanded: string, path: string): string | undefined {
	if (!isAbsolute(expanded)) return `"${label}" is not an absolute path or a ~ path`;
	const direct = denyEntryFor(policy, path);
	if (direct) return `"${label}" is on the hard-coded deny list (${direct.label})`;
	const inside = denyInside(policy, path);
	if (inside) return `"${label}" contains the deny-listed ${inside.label}`;
	return undefined;
}

/** Grants from one policy file. Entries naming a denied path are dropped here, not honoured later. */
export function readGrants(policy: Policy, file: string): GrantFile {
	const result: GrantFile = { paths: [], refused: [] };
	if (!existsSync(file)) return result;
	let raw: { allow?: unknown };
	try {
		raw = JSON.parse(readFileSync(file, "utf8")) as { allow?: unknown };
	} catch (error) {
		result.refused.push(`${file} is not valid JSON (${error instanceof Error ? error.message : String(error)})`);
		return result;
	}
	const allow = Array.isArray(raw.allow) ? raw.allow : [];
	for (const entry of allow) {
		if (typeof entry !== "string" || entry.length === 0) {
			result.refused.push(`${file} holds a non-string allow entry`);
			continue;
		}
		const expanded = expandHome(entry);
		const path = canonicalise(expanded);
		const refusal = grantRefusal(policy, entry, expanded, path);
		if (refusal) {
			result.refused.push(refusal);
			continue;
		}
		result.paths.push(path);
	}
	return result;
}

export function candidateFor(tool: string, input: Record<string, unknown>, cwd: string): Candidate | undefined {
	const spec = FILE_TOOLS[tool];
	if (!spec) return undefined;
	const value = input[spec.arg];
	const raw = typeof value === "string" && value.length > 0 ? value : spec.required ? undefined : cwd;
	if (raw === undefined) return undefined;
	return { tool, arg: spec.arg, path: canonicalise(resolve(cwd, expandHome(raw))), searchRoot: spec.searchRoot };
}

function subject(candidate: Candidate): string {
	return candidate.searchRoot
		? `${candidate.tool}'s "${candidate.arg}" argument (the search root) ${candidate.path}`
		: `${candidate.tool} of ${candidate.path}`;
}

export function decide(policy: Policy, candidate: Candidate, projectRoot: string, grants: Grants): Verdict {
	const denied = denyEntryFor(policy, candidate.path);
	if (denied) {
		return {
			kind: "deny",
			reason: `${subject(candidate)} is on the hard-coded deny list (${denied.label}). No policy entry can allow it.`,
		};
	}
	// A recursive tool on an ancestor of a secret reads the secret. Refusing the
	// root keeps grep and find out of the deny list without a directory walk.
	if (candidate.searchRoot) {
		const inside = denyInside(policy, candidate.path);
		if (inside) {
			return {
				kind: "deny",
				reason: `${subject(candidate)} would reach ${inside.label}, which is on the hard-coded deny list. No policy entry can allow it.`,
			};
		}
	}
	if (isInside(projectRoot, candidate.path)) return { kind: "allow" };
	const granted = (paths: Iterable<string>): boolean => {
		for (const path of paths) {
			if (isInside(path, candidate.path)) return true;
		}
		return false;
	};
	if (grants.files.has(candidate.path) || granted(grants.dirs)) return { kind: "allow" };
	if (granted(policy.globalGrants) || granted(policy.projectGrants)) return { kind: "allow" };
	return { kind: "ask", reason: `${subject(candidate)} is outside the project root ${projectRoot}.` };
}

/** How an operator without a prompt widens access. */
export function widenHint(config: PolicyConfig): string {
	return `Widen access by adding the directory to the "allow" list in ${config.globalPolicy}, or to ${config.projectPolicy} in a trusted repo, or run an interactive session and pick a grant.`;
}

/** A file grants the directory holding it. A directory grants itself. */
export function dirScope(path: string): string {
	try {
		return statSync(path).isDirectory() ? path : dirname(path);
	} catch {
		return dirname(path);
	}
}

export function gitRoot(from: string): string | undefined {
	let head = from;
	for (;;) {
		if (existsSync(join(head, ".git"))) return head;
		const parent = dirname(head);
		if (parent === head) return undefined;
		head = parent;
	}
}

/** The git root of the path in question, falling back to its own directory. */
export function projectScope(path: string): string {
	const directory = dirScope(path);
	return gitRoot(directory) ?? directory;
}

function displayPath(path: string): string {
	const home = homedir();
	return path !== home && isInside(home, path) ? `~${path.slice(home.length)}` : path;
}

/** Append one directory to the global policy file, keeping every entry already there. */
export function addGlobalGrant(file: string, directory: string): void {
	let current: Record<string, unknown> = {};
	if (existsSync(file)) {
		try {
			current = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
		} catch {
			current = {};
		}
	}
	const allow = Array.isArray(current.allow) ? current.allow.filter((item): item is string => typeof item === "string") : [];
	const known = new Set(allow.map((entry) => canonicalise(entry)));
	if (!known.has(directory)) allow.push(displayPath(directory));
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, `${JSON.stringify({ ...current, allow }, null, "\t")}\n`, { mode: 0o600 });
}

export function logRefusal(logPath: string, refusal: { tool: string; path: string; reason: string }): void {
	try {
		mkdirSync(dirname(logPath), { recursive: true });
		appendFileSync(logPath, `${JSON.stringify({ time: new Date().toISOString(), ...refusal })}\n`);
	} catch {
		// A log that cannot be written must not turn a refusal into a crash.
	}
}
