import { statSync } from "node:fs";
import { basename, dirname, resolve, sep } from "node:path";

/**
 * The one place that decides whether two paths are the same file, or whether
 * one contains the other. Every access decision goes through this module,
 * because three defects in this extension came from a second spelling of the
 * same comparison that forgot about case.
 *
 * There are two questions here, and they are not the same question.
 *
 * - `denyContains` asks "might this reach a denied path". Answering yes too
 *   often only refuses more, so it folds case whenever folding might help.
 * - `allowContains` asks "may this run without a grant". Answering yes too often
 *   lets a case variant pass as inside the project, so a folded match has to be
 *   proven by the filesystem: the two directories must report the same inode.
 *
 * Nothing here infers case behaviour from a platform name, a volume, or a probe
 * file. Inference is what produced a bypass on a case-sensitive mount, because a
 * probe of one directory said nothing about the directory being judged.
 *
 * Realpath does not help either: on this volume it returns the spelling it was
 * given, so `realpathSync("foo")` and `realpathSync("Foo")` differ as strings
 * while naming one directory. Comparing canonical paths as strings would
 * therefore refuse a legitimate case variant a grant already covers.
 */

function fold(text: string): string {
	return text.toLowerCase();
}

function contains(parent: string, child: string): boolean {
	if (child === parent) return true;
	return child.startsWith(parent.endsWith(sep) ? parent : `${parent}${sep}`);
}

interface Node {
	dev: number;
	ino: number;
}

function nodeOf(path: string): Node | undefined {
	try {
		const stats = statSync(path);
		return { dev: stats.dev, ino: stats.ino };
	} catch {
		return undefined;
	}
}

/** True when both paths exist and the filesystem says they are one node. */
function sameNode(left: string, right: string): boolean {
	const a = nodeOf(left);
	if (!a) return false;
	const b = nodeOf(right);
	return b !== undefined && a.dev === b.dev && a.ino === b.ino;
}

/** The deepest ancestor of `path` that exists. */
function existingAncestor(path: string): string | undefined {
	let head = resolve(path);
	for (;;) {
		if (nodeOf(head)) return head;
		const parent = dirname(head);
		if (parent === head) return undefined;
		head = parent;
	}
}

/**
 * The same number of leading components as `parent`, taken from `child`. When
 * `parent` is `/a/b`, this is the `/a/b` part of `/a/B/c/d`, case included.
 */
function matchingPrefix(parent: string, child: string): string | undefined {
	const wanted = parent.split(sep).filter(Boolean).length;
	const parts = child.split(sep).filter(Boolean);
	if (parts.length < wanted) return undefined;
	return wanted === 0 ? sep : `${sep}${parts.slice(0, wanted).join(sep)}`;
}

/**
 * A folded match is only trusted when the directory it lands in is the same
 * directory as the parent, inode for inode. That covers a case-variant name on a
 * folding volume and refuses to cover a case-sensitive mount below it.
 */
function provenByNode(parent: string, child: string): boolean {
	const anchor = existingAncestor(child);
	if (!anchor) return false;
	const prefix = matchingPrefix(parent, anchor);
	if (prefix === undefined) return false;
	return sameNode(parent, prefix);
}

/** Deny-side containment. Over-matching refuses more, which is the safe way to be wrong. */
export function denyContains(parent: string, child: string): boolean {
	if (contains(parent, child)) return true;
	return contains(fold(parent), fold(child));
}

/** Allow-side containment. A folded match must be proven by the filesystem. */
export function allowContains(parent: string, child: string): boolean {
	if (contains(parent, child)) return true;
	if (!contains(fold(parent), fold(child))) return false;
	return provenByNode(parent, child);
}

/** Allow-side equality, with the same proof rule. */
export function allowSamePath(left: string, right: string): boolean {
	if (left === right) return true;
	if (fold(left) !== fold(right)) return false;
	return sameNode(left, right);
}

/** True when a session file grant covers this exact file. */
export function grantedFile(files: Iterable<string>, path: string): boolean {
	for (const file of files) {
		if (allowSamePath(file, path)) return true;
	}
	return false;
}

/** Basename used by the deny patterns, which match without regard to case. */
export function baseName(path: string): string {
	return basename(path);
}
