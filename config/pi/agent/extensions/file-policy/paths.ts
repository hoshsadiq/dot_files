import { statSync } from "node:fs";
import { basename, dirname, resolve, sep } from "node:path";

/**
 * The one place that decides whether two paths are the same file, or whether
 * one contains the other. Every access decision goes through this module,
 * because three defects in this extension came from a second spelling of the
 * same comparison that forgot about case.
 *
 * There are two questions here and they are not the same question:
 *
 * - `denyContains` answers "might this reach a denied path". Answering yes too
 *   often only refuses more, so it folds case whenever the volume might.
 * - `allowContains` answers "may this run without a grant". Answering yes too
 *   often lets a case-variant sibling pass as inside the project, so it folds
 *   only when the volume has been shown to fold, by inode.
 */

const folding = new Map<number, boolean>();

function swapCase(text: string): string {
	return text.replace(/[a-z]/gi, (letter) =>
		letter === letter.toLowerCase() ? letter.toUpperCase() : letter.toLowerCase(),
	);
}

/** The deepest ancestor of `path` that exists, or undefined when none does. */
function existingAncestor(path: string): string | undefined {
	let head = resolve(path);
	for (;;) {
		try {
			statSync(head);
			return head;
		} catch {
			const parent = dirname(head);
			if (parent === head) return undefined;
			head = parent;
		}
	}
}

/**
 * True only when the volume holding `path` is shown to ignore case: flipping the
 * case of a name that exists resolves to the same inode. No platform guess, so
 * a case-sensitive volume such as /dev reports false and nothing folds there.
 */
export function volumeFoldsCase(path: string): boolean {
	const existing = existingAncestor(path);
	if (!existing) return false;
	let device: number;
	try {
		device = statSync(existing).dev;
	} catch {
		return false;
	}
	const known = folding.get(device);
	if (known !== undefined) return known;
	let folds = false;
	const flipped = swapCase(existing);
	if (flipped !== existing) {
		try {
			const a = statSync(existing);
			const b = statSync(flipped);
			folds = a.ino === b.ino && a.dev === b.dev;
		} catch {
			folds = false;
		}
	}
	folding.set(device, folds);
	return folds;
}

function contains(parent: string, child: string): boolean {
	if (child === parent) return true;
	return child.startsWith(parent.endsWith(sep) ? parent : `${parent}${sep}`);
}

function fold(text: string): string {
	return text.toLowerCase();
}

/** Deny-side containment. Over-matching refuses more, which is the safe way to be wrong. */
export function denyContains(parent: string, child: string): boolean {
	if (contains(parent, child)) return true;
	return contains(fold(parent), fold(child));
}

/** Allow-side containment. Folds only where the volume is shown to fold. */
export function allowContains(parent: string, child: string): boolean {
	if (contains(parent, child)) return true;
	if (!volumeFoldsCase(parent)) return false;
	return contains(fold(parent), fold(child));
}

/** Allow-side equality, with the same rule as `allowContains`. */
export function allowSamePath(left: string, right: string): boolean {
	if (left === right) return true;
	if (!volumeFoldsCase(left)) return false;
	return fold(left) === fold(right);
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
