#!/usr/bin/env node
// Report functions whose cyclomatic complexity is over a limit, so they can be
// split. The measurement is delegated to whatever mature tool is installed:
// this script runs the tool and reads its output, and does no counting of its
// own. When no tool covers a file, it says so instead of guessing.
//
//   CLI:       complexity-lint [--max N] [--tool ID] [--list] [--json] FILE...
//   Extension: installed as complexity-guard, warns after a write or edit that
//              pushed a function over the limit.
//
// Adapters, in preference order per language:
//   go         gocyclo, then lizard
//   python     radon, then lizard
//   typescript lizard
//   swift      lizard
//
// Add a tool by adding one entry to ADAPTERS: a binary, the languages it
// covers, the arguments, and a parser for its output.
//
// Exit: 0 clean, 1 over the limit, 2 usage error.

import { spawnSync } from "node:child_process";
import { extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { realpathSync } from "node:fs";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

// Overridable so a repo can raise or lower the bar without editing this file.
const DEFAULT_MAX = Number(process.env.COMPLEXITY_LINT_MAX) || 10;
const TOOL_TIMEOUT_MS = 60_000;
const MAX_BUFFER = 16 * 1024 * 1024;

export interface Measurement {
  name: string;
  line: number;
  complexity: number;
}

interface Language {
  id: string;
  extensions: string[];
}

export interface Adapter {
  id: string;
  binary: string;
  languages: string[];
  args: (file: string) => string[];
  parse: (stdout: string) => Measurement[];
}

export const LANGUAGES: Language[] = [
  { id: "go", extensions: [".go"] },
  { id: "python", extensions: [".py"] },
  {
    id: "typescript",
    extensions: [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts"],
  },
  { id: "swift", extensions: [".swift"] },
];

/** `13 main big main.go:3:1`, or `3 main (*T).Method m.go:5:1`. */
export function parseGocyclo(stdout: string): Measurement[] {
  const found: Measurement[] = [];
  const row = /^(\d+)\s+\S+\s+(\S+)\s+.+?:(\d+):\d+$/gm;
  let match;
  while ((match = row.exec(stdout)) !== null) {
    found.push({
      complexity: Number(match[1]),
      name: match[2],
      line: Number(match[3]),
    });
  }
  return found;
}

/** `radon cc -s -j`, so a JSON document keyed by file. */
export function parseRadon(stdout: string): Measurement[] {
  const found: Measurement[] = [];
  let data: unknown;
  try {
    data = JSON.parse(stdout);
  } catch {
    return found;
  }
  for (const entries of Object.values(data as Record<string, unknown>)) {
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      const item = entry as { name?: unknown; lineno?: unknown; complexity?: unknown };
      if (typeof item.complexity !== "number") continue;
      found.push({
        name: typeof item.name === "string" ? item.name : "(anonymous)",
        line: typeof item.lineno === "number" ? item.lineno : 0,
        complexity: item.complexity,
      });
    }
  }
  return found;
}

/** Split one CSV row, honouring quoted fields, which lizard uses for names. */
export function splitCsv(line: string): string[] {
  const fields: string[] = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (quoted) {
      if (char === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        current += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      fields.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  fields.push(current);
  return fields;
}

/** `lizard --csv`: NLOC, CCN, token, PARAM, length, location, file, function, long, start, end. */
export function parseLizardCsv(stdout: string): Measurement[] {
  const found: Measurement[] = [];
  for (const line of stdout.split("\n")) {
    if (!line.trim()) continue;
    const fields = splitCsv(line);
    if (fields.length < 11) continue;
    const complexity = Number(fields[1]);
    const start = Number(fields[9]);
    if (!Number.isFinite(complexity) || !Number.isFinite(start)) continue;
    found.push({ name: fields[7] || "(anonymous)", line: start, complexity });
  }
  return found;
}

export const ADAPTERS: Adapter[] = [
  {
    id: "gocyclo",
    binary: "gocyclo",
    languages: ["go"],
    args: (file) => ["-over", "0", file],
    parse: parseGocyclo,
  },
  {
    id: "radon",
    binary: "radon",
    languages: ["python"],
    args: (file) => ["cc", "-s", "-j", file],
    parse: parseRadon,
  },
  {
    id: "lizard",
    binary: "lizard",
    languages: ["go", "python", "typescript", "swift"],
    args: (file) => ["--csv", file],
    parse: parseLizardCsv,
  },
];

export function languageFor(file: string): string | null {
  const extension = extname(file).toLowerCase();
  const language = LANGUAGES.find((entry) => entry.extensions.includes(extension));
  return language ? language.id : null;
}

const installed = new Map<string, boolean>();

/** A binary counts as installed unless the shell says it does not exist. */
export function isInstalled(adapter: Adapter): boolean {
  const cached = installed.get(adapter.binary);
  if (cached !== undefined) return cached;
  const probe = spawnSync(adapter.binary, ["--version"], {
    encoding: "utf8",
    timeout: TOOL_TIMEOUT_MS,
  });
  const missing = (probe.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT";
  installed.set(adapter.binary, !missing);
  return !missing;
}

export function adapterFor(file: string, forced?: string): Adapter | null {
  const language = languageFor(file);
  if (!language) return null;
  const candidates = ADAPTERS.filter(
    (adapter) => adapter.languages.includes(language) && (!forced || adapter.id === forced),
  );
  return candidates.find((adapter) => isInstalled(adapter)) ?? null;
}

/** Which tools could measure a language, so a warning can name them. */
export function toolsFor(file: string): string[] {
  const language = languageFor(file);
  if (!language) return [];
  return ADAPTERS.filter((adapter) => adapter.languages.includes(language)).map(
    (adapter) => adapter.binary,
  );
}

export function measure(
  file: string,
  forced?: string,
): { language: string | null; tool: string | null; functions: Measurement[] } {
  const language = languageFor(file);
  if (!language) return { language: null, tool: null, functions: [] };
  const adapter = adapterFor(file, forced);
  if (!adapter) return { language, tool: null, functions: [] };
  const result = spawnSync(adapter.binary, adapter.args(file), {
    encoding: "utf8",
    timeout: TOOL_TIMEOUT_MS,
    maxBuffer: MAX_BUFFER,
  });
  if (result.error) return { language, tool: null, functions: [] };
  return { language, tool: adapter.id, functions: adapter.parse(result.stdout ?? "") };
}

export interface Finding {
  file: string;
  line: number;
  name: string;
  complexity: number;
  limit: number;
}

export function check(
  file: string,
  max: number,
  forced?: string,
): { language: string | null; tool: string | null; findings: Finding[]; checked: number } {
  const { language, tool, functions } = measure(file, forced);
  const findings = functions
    .filter((fn) => fn.complexity > max)
    .map((fn) => ({ file, line: fn.line, name: fn.name, complexity: fn.complexity, limit: max }));
  return { language, tool, findings, checked: functions.length };
}

function usage(): void {
  process.stderr.write(
    "usage: complexity-lint [--max N] [--tool ID] [--list] [--json] FILE...\n",
  );
}

export function parseArgs(
  argv: string[],
): { max: number; json: boolean; tool?: string; list: boolean; strict: boolean; files: string[] } | null {
  const opts: {
    max: number;
    json: boolean;
    tool?: string;
    list: boolean;
    strict: boolean;
    files: string[];
  } = { max: DEFAULT_MAX, json: false, list: false, strict: false, files: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--json") opts.json = true;
    else if (arg === "--list") opts.list = true;
    else if (arg === "--strict") opts.strict = true;
    else if (arg === "--tool") {
      const value = argv[++i];
      if (!value) return null;
      opts.tool = value;
    } else if (arg === "--max") {
      const value = Number(argv[++i]);
      if (!Number.isInteger(value) || value < 1) return null;
      opts.max = value;
    } else if (arg.startsWith("--")) return null;
    else opts.files.push(arg);
  }
  if (opts.list) return opts;
  return opts.files.length > 0 ? opts : null;
}

/** Which tool each language would use right now, and what to install if none. */
export function toolReport(): string[] {
  const lines: string[] = [];
  for (const language of LANGUAGES) {
    const candidates = ADAPTERS.filter((adapter) => adapter.languages.includes(language.id));
    const chosen = candidates.find((adapter) => isInstalled(adapter));
    const names = candidates.map((adapter) => adapter.binary).join(", ");
    lines.push(
      chosen
        ? `${language.id.padEnd(11)} ${chosen.binary}`
        : `${language.id.padEnd(11)} none installed (install one of: ${names})`,
    );
  }
  return lines;
}

/** pi extension: after a write or edit, warn when a function crossed the limit. */
export default function (pi: ExtensionAPI): void {
  // Complexity before the call, so a pre-existing offender is not reported again.
  const baseline = new Map<string, Map<string, number>>();
  // Highest complexity already warned about, so a repeat edit does not nag.
  const warned = new Map<string, number>();
  // One missing-tool notice per language per session.
  const toldMissing = new Set<string>();

  pi.on("session_start", () => {
    baseline.clear();
    warned.clear();
    toldMissing.clear();
  });

  const missingToolNotice = (ctx: { hasUI: boolean; ui: { notify: (m: string, t: string) => void } }, file: string): void => {
    const language = languageFor(file);
    if (!language || toldMissing.has(language)) return;
    toldMissing.add(language);
    const tools = toolsFor(file).join(", ");
    if (ctx.hasUI) {
      ctx.ui.notify(
        `complexity-guard has no complexity tool for ${language}. Install one of: ${tools}.`,
        "warning",
      );
    }
  };

  pi.on("tool_call", (event, ctx) => {
    if (event.toolName !== "write" && event.toolName !== "edit") return;
    const path = resolve(ctx.cwd, String((event.input as { path?: unknown }).path ?? ""));
    const before = new Map<string, number>();
    for (const fn of measure(path).functions) before.set(fn.name, fn.complexity);
    baseline.set(event.toolCallId, before);
  });

  pi.on("tool_result", (event, ctx) => {
    if (event.toolName !== "write" && event.toolName !== "edit") return;
    if (event.isError) return;
    const path = resolve(ctx.cwd, String((event.input as { path?: unknown }).path ?? ""));

    const measured = measure(path);
    if (measured.language === null) return;
    if (measured.tool === null) {
      missingToolNotice(ctx, path);
      return;
    }

    const before = baseline.get(event.toolCallId) ?? new Map<string, number>();
    const messages: string[] = [];
    for (const fn of measured.functions) {
      if (fn.complexity <= DEFAULT_MAX) continue;
      const was = before.get(fn.name);
      // Report a function that is new, or that this edit made worse. Leave
      // pre-existing debt in the file alone; it is not what was just written.
      if (was !== undefined && was >= fn.complexity) continue;
      const key = `${path}:${fn.name}`;
      if ((warned.get(key) ?? 0) >= fn.complexity) continue;
      warned.set(key, fn.complexity);
      const grew = was === undefined ? "new" : `up from ${was}`;
      messages.push(
        `${fn.name} at line ${fn.line} is complexity ${fn.complexity} (limit ${DEFAULT_MAX}), ${grew}.`,
      );
    }
    if (messages.length === 0) return;

    const warning =
      `complexity-lint (${measured.tool}): this edit added complexity that needs simplifying.\n` +
      messages.map((line) => `- ${line}`).join("\n") +
      `\nSplit each function: extract branch groups into named functions, and replace nested conditionals with early returns.`;

    return {
      content: [...event.content, { type: "text" as const, text: warning }],
      structuredContent: event.structuredContent,
    };
  });
}

function main(): void {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts) {
    usage();
    process.exit(2);
  }

  if (opts.list) {
    process.stdout.write(`${toolReport().join("\n")}\n`);
    return;
  }

  const findings: Finding[] = [];
  const skipped: string[] = [];
  const toldMissing = new Set<string>();
  let checked = 0;
  let status = 0;

  for (const file of opts.files) {
    if (languageFor(file) === null) {
      skipped.push(file);
      continue;
    }
    const result = check(file, opts.max, opts.tool);
    if (result.tool === null) {
      skipped.push(file);
      const language = result.language ?? file;
      if (!toldMissing.has(language)) {
        toldMissing.add(language);
        process.stderr.write(
          `complexity-lint: no complexity tool installed for ${language}. Install one of: ${toolsFor(file).join(", ")}.\n`,
        );
      }
      continue;
    }
    checked += result.checked;
    findings.push(...result.findings);
  }

  if (opts.json) {
    process.stdout.write(`${JSON.stringify(findings, null, 2)}\n`);
  } else {
    for (const finding of findings) {
      process.stdout.write(
        `${finding.file}:${finding.line} ${finding.name} complexity ${finding.complexity} (limit ${finding.limit})\n`,
      );
    }
    const note = skipped.length ? `, ${skipped.length} file(s) skipped with no tool` : "";
    process.stdout.write(
      `complexity-lint: ${findings.length} function(s) over the limit, ${checked} checked${note}\n`,
    );
  }
  if (skipped.length > 0 && opts.strict) status = 2;
  process.exitCode = status === 2 ? 2 : findings.length > 0 ? 1 : 0;
}

/** Run the CLI only when this file is the entry point, never when pi imports it. */
function isEntryPoint(): boolean {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntryPoint()) main();
