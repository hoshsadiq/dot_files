/**
 * Keeps pi's theme in step with the macOS appearance.
 *
 * The source of truth is zsh-appearance-control's cache file, which its launch
 * agent rewrites on every appearance change. That file is read here instead of
 * querying the OS, so there is no timer and no `defaults` subprocess: the only
 * work happens when the file changes.
 *
 * The directory is watched rather than the file, because ZAC_CACHE_ATOMIC makes
 * the dispatcher replace the file instead of overwriting it in place.
 *
 * Themes are applied as theme objects, not names: passing a name makes pi write
 * it into settings.json, which would leave this machine's last appearance
 * pinned in a tracked config file.
 */

import { readFileSync, watch, type FSWatcher } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const CACHE_DIR =
	process.env.ZAC_CACHE_DIR ??
	join(process.env.XDG_CACHE_HOME ?? join(homedir(), ".cache"), "zac");
const APPEARANCE_FILE = "appearance";

/** true for dark, false for light, undefined while the file is missing or unreadable. */
function readAppearance(): boolean | undefined {
	try {
		const value = readFileSync(join(CACHE_DIR, APPEARANCE_FILE), "utf8").trim();
		return value === "1" ? true : value === "0" ? false : undefined;
	} catch {
		return undefined;
	}
}

function themeForMode(dark: boolean): string {
	return dark ? "catppuccin-mocha" : "catppuccin-latte";
}

export default function (pi: ExtensionAPI) {
	let watcher: FSWatcher | undefined;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let applied: boolean | undefined;

	pi.on("session_start", async (_event, ctx) => {
		const apply = (dark: boolean | undefined) => {
			if (dark === undefined || dark === applied) {
				return;
			}
			const theme = ctx.ui.getTheme(themeForMode(dark));
			if (!theme) {
				return;
			}
			applied = dark;
			ctx.ui.setTheme(theme);
		};

		apply(readAppearance());

		try {
			watcher = watch(CACHE_DIR, (_eventType, filename) => {
				if (filename && filename !== APPEARANCE_FILE) {
					return;
				}
				// A single change fires more than one event, so coalesce them.
				clearTimeout(timer);
				timer = setTimeout(() => apply(readAppearance()), 100);
			});
		} catch {
			// No cache directory yet: the theme stays as configured until one appears
			// and a session restarts.
		}
	});

	pi.on("session_shutdown", () => {
		clearTimeout(timer);
		watcher?.close();
		watcher = undefined;
	});
}
