import { statSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";

/**
 * The one place that decides whether two paths are the same file, or whether
 * one contains the other. Every access decision goes through `within` or
 * `samePath`, because a second comparison spelled out somewhere else forgets to
 * fold case and lets a case variant walk past a deny entry. Three separate
 * defects in this extension came from exactly that mistake.
 */

let folds: boolean | undefined;

/** True when the volume treats ~/.SSH and ~/.ssh as one directory. */
export function volumeFoldsCase(): boolean {
	if (folds === undefined) folds = detectCaseFolding(process.cwd());
	return folds;
}

function swapCase(path: string): string {
	return path.replace(/[a-z]/gi, (letter) =>
		letter === letter.toLowerCase() ? letter.toUpperCase() : letter.toLowerCase(),
	);
}

/**
 * Probes the deepest ancestor whose case flip still exists and compares inode
 * numbers. Falls back to the platform's usual answer when nothing answers.
 */
function detectCaseFolding(from: string): boolean {
	let path = resolve(from);
	for (;;) {
		const flipped = swapCase(path);
		if (flipped !== path) {
			try {
				return statSync(flipped).ino === statSync(path).ino;
			} catch {
				// Not a case variant of anything, so try the parent.
			}
		}
		const parent = dirname(path);
		if (parent === path) return process.platform === "darwin" || process.platform === "win32";
		path = parent;
	}
}

function fold(path: string): string {
	return volumeFoldsCase() ? path.toLowerCase() : path;
}

/** True when both paths name the same file on this volume. */
export function samePath(left: string, right: string): boolean {
	return fold(left) === fold(right);
}

/** True when `child` is `parent` or sits below it on this volume. */
export function within(parent: string, child: string): boolean {
	if (samePath(parent, child)) return true;
	const prefix = fold(parent.endsWith(sep) ? parent : `${parent}${sep}`);
	return fold(child).startsWith(prefix);
}
