#!/usr/bin/env node
// Prose lint and prose guard in one script.
//
//   CLI:       prose-lint [--max-sentence N] [--max-paragraph N] [--max-item N] [--json] FILE...
//              cat doc.md | prose-lint -
//   Extension: installed as prose-guard, blocks a markdown write, a bash
//              heredoc into a .md, or a commit / PR / MR message that fails.
//
// Rules, carriage extraction and the pi event handler all live here, so there
// is no subprocess and nothing to keep in sync.
//
// Exit: 0 clean, 1 violations, 2 usage error.

import { readFileSync, realpathSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export interface Limits {
  maxSentence: number;
  maxParagraph: number;
  maxItem: number;
}

export interface Finding {
  file: string;
  line: number;
  rule: string;
  text?: string;
}

interface Unit {
  line: number;
  kind: "paragraph" | "list item";
  text?: string;
  parts?: string[];
}

export const DEFAULTS: Limits = { maxSentence: 35, maxParagraph: 6, maxItem: 5 };

const MAX_BLOCKS = 3;

const EXCLUDE_SEGMENTS = new Set([
  "skills",
  ".agents",
  "config",
  "backup",
  "resources",
  "userscripts",
  "node_modules",
  ".git",
]);
const EXCLUDE_NAMES = new Set(["AGENTS.md", "CLAUDE.md", "SKILL.md", "TONE.md", "PROSE.md"]);

const MESSAGE_COMMANDS: Array<[RegExp, string]> = [
  [/\bgit\s+commit\b/, "commit message"],
  [/\bgh\s+pr\s+(?:create|edit)\b/, "PR body"],
  [/\bglab\s+mr\s+(?:create|update)\b/, "merge request body"],
];

const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+/;
const FENCE = /^\s*(?:`{3,}|~{3,})/;
const INLINE_CODE = /`[^`]*`/g;
const LINK = /!?\[([^\]]*)\]\([^)]*\)/g;
const AUTOLINK = /<https?:\/\/[^>]*>/g;
const BARE_URL = /https?:\/\/\S+/g;
const SENTENCE_SPLIT = /(?<=[.!?])\s+/;

function usage(): void {
  process.stderr.write(
    "usage: prose-lint [--max-sentence N] [--max-paragraph N] [--max-item N] [--json] FILE...\n",
  );
}

export function parseArgs(
  argv: string[],
): (Limits & { json: boolean; files: string[] }) | null {
  const opts = { ...DEFAULTS, json: false, files: [] as string[] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--json") opts.json = true;
    else if (["--max-sentence", "--max-paragraph", "--max-item"].includes(arg)) {
      const value = Number(argv[++i]);
      if (!Number.isInteger(value) || value < 1) return null;
      const key = arg.slice(2).replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
      opts[key as keyof Limits] = value;
    } else if (arg.startsWith("--")) return null;
    else opts.files.push(arg);
  }
  return opts.files.length > 0 ? opts : null;
}

export function stripInline(text: string): string {
  return text
    .replace(INLINE_CODE, "")
    .replace(LINK, "$1")
    .replace(AUTOLINK, "")
    .replace(BARE_URL, "");
}

/** Line number and prose text for every line outside frontmatter and fences. */
export function proseLines(lines: string[]): Array<[number, string]> {
  const out: Array<[number, string]> = [];
  let inFence = false;
  let start = 0;
  if (lines[0]?.trim() === "---") {
    start = 1;
    while (start < lines.length) {
      if (lines[start].trim() === "---") {
        start++;
        break;
      }
      start++;
    }
  }
  for (let index = start; index < lines.length; index++) {
    const text = lines[index];
    if (FENCE.test(text)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    out.push([index + 1, stripInline(text)]);
  }
  return out;
}

function emitBlock(block: Array<[number, string]>, units: Unit[]): void {
  const first = block[0][1].trim();
  if (first.startsWith("#") || first.startsWith("<") || first.includes("|")) return;
  if (!LIST_ITEM.test(first)) {
    units.push({
      line: block[0][0],
      kind: "paragraph",
      text: block.map(([, text]) => text).join(" "),
    });
    return;
  }
  let current: Unit | null = null;
  for (const [line, text] of block) {
    if (LIST_ITEM.test(text)) {
      if (current) units.push(current);
      current = { line, kind: "list item", parts: [text] };
    } else if (current) {
      current.parts!.push(text);
    }
  }
  if (current) units.push(current);
}

/** Paragraphs and list items, grouped for length checks. */
export function collectUnits(lines: string[]): Unit[] {
  const units: Unit[] = [];
  let block: Array<[number, string]> = [];
  let previous = 0;
  for (const [line, text] of proseLines(lines)) {
    const blank = text.trim() === "";
    if (blank || line !== previous + 1) {
      if (block.length) emitBlock(block, units);
      block = [];
      if (blank) {
        previous = line;
        continue;
      }
    }
    previous = line;
    block.push([line, text]);
  }
  if (block.length) emitBlock(block, units);
  return units;
}

function head(sentence: string): string {
  return sentence.length > 60 ? `${sentence.slice(0, 57)}...` : sentence;
}

export function lintMarkdown(name: string, source: string, limits: Limits): Finding[] {
  const lines = source.split(/\r?\n/);
  const findings: Finding[] = [];

  for (const [line, text] of proseLines(lines)) {
    if (text.includes("\u2014")) findings.push({ file: name, line, rule: "em dash" });
    if (text.includes("\u2013")) findings.push({ file: name, line, rule: "en dash" });
    if (text.includes(";")) findings.push({ file: name, line, rule: "semicolon" });
  }

  for (const unit of collectUnits(lines)) {
    const raw = unit.parts ? unit.parts.join(" ") : (unit.text ?? "");
    const sentences = raw.split(SENTENCE_SPLIT).filter((s) => s.trim() !== "");
    for (const sentence of sentences) {
      const words = sentence.trim().split(/\s+/).filter(Boolean).length;
      if (words > limits.maxSentence) {
        findings.push({
          file: name,
          line: unit.line,
          rule: `sentence of ${words} words`,
          text: head(sentence),
        });
      }
    }
    const max = unit.kind === "list item" ? limits.maxItem : limits.maxParagraph;
    if (sentences.length > max) {
      findings.push({
        file: name,
        line: unit.line,
        rule: `${unit.kind} of ${sentences.length} sentences`,
      });
    }
  }
  return findings;
}

/** Docs and READMEs only. Rule files and config markdown are lists, not prose. */
export function isProseFile(path: string): boolean {
  if (!/\.mdx?$/i.test(path)) return false;
  if (EXCLUDE_NAMES.has(basename(path))) return false;
  return !path.split(/[\\/]/).some((segment) => EXCLUDE_SEGMENTS.has(segment));
}

/** Bodies of every heredoc in a shell command, in order. */
export function heredocBodies(command: string): string[] {
  const lines = command.split("\n");
  const bodies: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const marker = /<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1/.exec(lines[i]);
    if (!marker) continue;
    const body: string[] = [];
    for (let j = i + 1; j < lines.length; j++) {
      if (lines[j].trim() === marker[2]) {
        i = j;
        break;
      }
      body.push(lines[j]);
    }
    if (body.length) bodies.push(body.join("\n"));
  }
  return bodies;
}

/** A bash call that redirects into prose markdown is the same write in disguise. */
export function bashMarkdownText(command: string): string | null {
  const mentionsMarkdown = command
    .split(/\s+/)
    .some((token) => isProseFile(token.replace(/^['"]|['"]$/g, "")));
  if (!mentionsMarkdown) return null;
  const bodies = heredocBodies(command);
  return bodies.length ? bodies.join("\n\n") : null;
}

/** Quoted values of the flags that carry a commit or PR message. */
function messageFlagValues(command: string): string[] {
  const values: string[] = [];
  const flag = /(?:^|\s)(?:-m|--message|--body|--description)(?:=|\s+)(?:"([^"]*)"|'([^']*)')/g;
  let match;
  while ((match = flag.exec(command)) !== null) {
    const value = match[1] ?? match[2] ?? "";
    if (value) values.push(value);
  }
  return values;
}

/** The message a commit or PR command would save, or null when it is not one. */
export function messageText(command: string): string | null {
  if (!MESSAGE_COMMANDS.some(([pattern]) => pattern.test(command))) return null;
  const parts = [...messageFlagValues(command), ...heredocBodies(command)];
  return parts.length ? parts.join("\n\n") : null;
}

/** Label for the block reason, so the message names what it is protecting. */
export function messageLabel(command: string): string {
  const found = MESSAGE_COMMANDS.find(([pattern]) => pattern.test(command));
  return found ? found[1] : "message";
}

/** pi extension: block prose a tool call is about to save. */
export default function (pi: ExtensionAPI): void {
  const blocks = new Map<string, number>();

  pi.on("session_start", () => blocks.clear());

  pi.on("tool_call", (event, ctx) => {
    let target = "";
    let text = "";

    if (event.toolName === "write" || event.toolName === "edit") {
      target = String((event.input as { path?: unknown }).path ?? "");
      if (!isProseFile(target)) return;
      if (event.toolName === "write") {
        text = String((event.input as { content?: unknown }).content ?? "");
      } else {
        const edits = (event.input as { edits?: unknown }).edits;
        text = Array.isArray(edits)
          ? edits.map((edit) => String((edit as { newText?: unknown }).newText ?? "")).join("\n\n")
          : "";
      }
    } else if (event.toolName === "bash") {
      const command = String((event.input as { command?: unknown }).command ?? "");
      const markdown = bashMarkdownText(command);
      if (markdown) {
        target = command.match(/[\w./-]*\.mdx?/)?.[0] ?? "markdown";
        text = markdown;
      } else {
        const message = messageText(command);
        if (!message) return;
        target = messageLabel(command);
        text = message;
      }
    } else {
      return;
    }

    const findings = lintMarkdown(target, text, DEFAULTS);
    if (findings.length === 0) return;

    const count = blocks.get(target) ?? 0;
    if (count >= MAX_BLOCKS) {
      if (ctx.hasUI) {
        ctx.ui.notify(
          `prose-guard let ${basename(target)} through with ${findings.length} prose finding(s)`,
          "warning",
        );
      }
      return;
    }
    blocks.set(target, count + 1);

    const list = findings
      .slice(0, 8)
      .map((finding) => `- ${finding.rule}${finding.text ? `: ${finding.text}` : ""}`)
      .join("\n");
    return {
      block: true,
      reason:
        `prose-lint found ${findings.length} issue(s) in the ${target} you are writing:\n${list}\n` +
        "Rewrite to fit the writing budget, then retry.",
    };
  });
}

function main(): void {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts) {
    usage();
    process.exit(2);
  }

  const findings: Finding[] = [];
  let stdinUsed = false;
  let status = 0;
  for (const name of opts.files) {
    let source: string;
    try {
      if (name === "-") {
        if (stdinUsed) continue;
        stdinUsed = true;
        source = readFileSync(0, "utf8");
      } else {
        source = readFileSync(name, "utf8");
      }
    } catch (error) {
      process.stderr.write(`prose-lint: ${name}: ${(error as Error).message}\n`);
      status = 2;
      continue;
    }
    findings.push(...lintMarkdown(name, source, opts));
  }

  if (opts.json) {
    process.stdout.write(`${JSON.stringify(findings, null, 2)}\n`);
  } else {
    for (const finding of findings) {
      const detail = finding.text ? ` (${finding.text})` : "";
      process.stdout.write(`${finding.file}:${finding.line}: ${finding.rule}${detail}\n`);
    }
    process.stdout.write(
      `prose-lint: ${findings.length} finding(s) in ${opts.files.length} file(s)\n`,
    );
  }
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
