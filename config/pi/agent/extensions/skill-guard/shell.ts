/**
 * Shell command walker for skill-guard.
 *
 * A guard that only reads the first word of a bash command is bypassed by
 * `bash -c 'mise x'`, `sudo env mise x`, `xargs mise x` or `$(mise x)`. This
 * walker turns one command string into every simple command it would run:
 * quote-aware splitting at top level, command substitutions, wrapper prefixes,
 * `-c` interpreters, literal `eval`, literal variables and script files.
 *
 * Out of reach, and deliberately so: a command whose name comes from a variable
 * set outside the tool call, and a program that shells out on its own
 * (`python -c "os.system('mise x')"`).
 */

import { readFileSync } from "node:fs";
import { basename, resolve } from "node:path";

const MAX_DEPTH = 4;

/** Interpreters whose `-c` argument is a command string. */
const INTERPRETERS = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish"]);

/** Front ends that run the words that follow them. */
const PREFIXES = new Set(["sudo", "doas", "env", "command", "exec", "time", "nohup", "xargs", "builtin"]);

/** Wrapper options that consume the word after them. */
const OPTION_VALUES = new Set(["-u", "-g", "-C", "-n", "-I", "-P", "-L", "-s", "-d", "-p"]);

export interface WalkOptions {
  /** Resolves script paths for `bash script.sh`. Defaults to the process cwd. */
  cwd?: string;
}

interface Char {
  ch: string;
  index: number;
  /** Outside quotes and not escaped, so syntax rather than data. */
  active: boolean;
  /** A quote character that opens or closes a quoted run, so not part of the word. */
  quote: boolean;
  /** A `$` here starts a variable: outside quotes, or inside double quotes. */
  expandable: boolean;
  /** Belongs to the word text: everything but a quote or the backslash itself. */
  literal: boolean;
}

/**
 * Every simple command in `text`, as argv arrays with quotes and known
 * variables already resolved.
 */
export function walkShell(text: string, options: WalkOptions = {}): string[][] {
  const variables = assignments(text);
  return walk(text, variables, options, 0);
}

function walk(
  text: string,
  variables: Map<string, string>,
  options: WalkOptions,
  depth: number,
): string[][] {
  if (depth > MAX_DEPTH) return [];
  const found: string[][] = [];
  for (const segment of splitTopLevel(text)) {
    for (const body of substitutions(segment)) {
      found.push(...walk(body, variables, options, depth + 1));
    }
    const argv = fields(segment, variables);
    if (argv.length > 0) found.push(...unwrap(argv, variables, options, depth));
  }
  return found;
}

/** Characters with their quoting state, so every consumer agrees on what is data. */
export function* chars(text: string): Generator<Char> {
  let quote = "";
  let escaped = false;
  for (let index = 0; index < text.length; index++) {
    const ch = text[index];
    if (escaped) {
      escaped = false;
      yield { ch, index, active: false, quote: false, expandable: false, literal: true };
      continue;
    }
    if (ch === "\\" && quote !== "'") {
      escaped = true;
      yield { ch, index, active: false, quote: false, expandable: false, literal: false };
      continue;
    }
    const next = toggleQuote(quote, ch);
    const isQuote = next !== quote;
    yield {
      ch,
      index,
      active: quote === "" && !isQuote,
      quote: isQuote,
      expandable: !isQuote && quote !== "'",
      literal: !isQuote,
    };
    quote = next;
  }
}

/** The quote state after `ch`, unchanged when `ch` is not a quote character. */
function toggleQuote(quote: string, ch: string): string {
  if (ch === "'" && quote !== '"') return quote === "'" ? "" : "'";
  if (ch === '"' && quote !== "'") return quote === '"' ? "" : '"';
  return quote;
}

/** Split at top-level operators, honouring quotes and escapes. */
export function splitTopLevel(text: string): string[] {
  const source = stripComments(text);
  const parts: string[] = [];
  let current = "";
  let discard = 0;
  for (const { ch, index, active, quote } of chars(source)) {
    if (discard > 0) {
      discard--;
      continue;
    }
    const width = active && !quote ? operatorWidth(source, index) : 0;
    if (width === 0) {
      current += ch;
      continue;
    }
    parts.push(current);
    current = "";
    discard = width - 1;
  }
  parts.push(current);
  return parts.map((part) => part.trim()).filter((part) => part !== "");
}

/** Remove `#` comments that start a word, leaving quoted hashes alone. */
function stripComments(text: string): string {
  let out = "";
  let comment = false;
  for (const { ch, active, quote } of chars(text)) {
    if (comment) {
      if (ch !== "\n") continue;
      comment = false;
    }
    if (active && !quote && ch === "#" && /(^|[\s;|&()])$/.test(out)) {
      comment = true;
      continue;
    }
    out += ch;
  }
  return out;
}

/** Length of the operator at `index`: 2 for `&&`/`||`, 1 for a single separator. */
function operatorWidth(text: string, index: number): number {
  const pair = text.slice(index, index + 2);
  if (pair === "&&" || pair === "||") return 2;
  return ";\n|&()".includes(text[index]) ? 1 : 0;
}

/** Bodies of `$( ... )` and backtick substitutions, with nesting respected. */
export function substitutions(segment: string): string[] {
  const bodies: string[] = [];
  for (const { ch, index, active } of chars(segment)) {
    if (!active) continue;
    if (ch === "$" && segment[index + 1] === "(") {
      const end = closingParen(segment, index + 1);
      if (end > 0) bodies.push(segment.slice(index + 2, end));
      continue;
    }
    if (ch !== "`") continue;
    const end = segment.indexOf("`", index + 1);
    if (end > 0) bodies.push(segment.slice(index + 1, end));
  }
  return bodies;
}

/** Index of the paren closing the one at `open`, or -1. */
function closingParen(text: string, open: number): number {
  let level = 0;
  for (const { ch, index, active } of chars(text)) {
    if (index < open || !active) continue;
    if (ch === "(") level++;
    if (ch === ")") level--;
    if (level === 0) return index;
  }
  return -1;
}

/** Accumulates words between unquoted separators. */
class Words {
  private readonly done: string[] = [];
  private current = "";
  private started = false;

  /** Marks a word as present even when it adds no text, as `""` does. */
  touch(): void {
    this.started = true;
  }

  add(text: string): void {
    this.current += text;
    this.started = true;
  }

  break(): void {
    if (this.started) this.done.push(this.current);
    this.current = "";
    this.started = false;
  }

  result(): string[] {
    this.break();
    return this.done;
  }
}

/** Split one segment into words, removing quotes and expanding known variables. */
export function fields(segment: string, variables: Map<string, string> = new Map()): string[] {
  const words = new Words();
  let discard = 0;
  for (const { ch, index, active, quote, expandable, literal } of chars(segment)) {
    if (discard > 0) {
      discard--;
      continue;
    }
    const read = variableAt(segment, ch, index, expandable, variables);
    if (read) {
      words.add(read.value);
      discard = read.end - index;
      continue;
    }
    if (!quote && active && /\s/.test(ch)) {
      words.break();
      continue;
    }
    if (literal) words.add(ch);
    else if (quote) words.touch();
  }
  return words.result();
}

/** The variable a `$` starts here, when this `$` starts one at all. */
function variableAt(
  text: string,
  ch: string,
  index: number,
  expandable: boolean,
  variables: Map<string, string>,
): { value: string; end: number } | undefined {
  if (!expandable || ch !== "$") return undefined;
  return readVariable(text, index, variables);
}

/** `$NAME`, `${NAME}`, `${NAME:-default}` resolved from known assignments only. */
function readVariable(
  text: string,
  start: number,
  variables: Map<string, string>,
): { value: string; end: number } | undefined {
  if (text[start + 1] === "{") return bracedVariable(text, start, variables);
  const name = /^[A-Za-z_][A-Za-z0-9_]*/.exec(text.slice(start + 1));
  if (!name) return undefined;
  const end = start + name[0].length;
  return { value: variables.get(name[0]) ?? text.slice(start, end + 1), end };
}

function bracedVariable(
  text: string,
  start: number,
  variables: Map<string, string>,
): { value: string; end: number } | undefined {
  const close = text.indexOf("}", start + 2);
  if (close < 0) return undefined;
  const [name, fallback] = text.slice(start + 2, close).split(":-");
  const literal = text.slice(start, close + 1);
  return { value: variables.get(name) ?? fallback ?? literal, end: close };
}

/**
 * Literal `NAME=value` assignments anywhere in the command. A quoted assignment
 * elsewhere counts too, which can only over-report a value, never hide one.
 */
function assignments(text: string): Map<string, string> {
  const variables = new Map<string, string>();
  const pattern = /(?:^|[\s;|&(])([A-Za-z_][A-Za-z0-9_]*)=("[^"]*"|'[^']*'|[^\s;&|()]*)/g;
  for (const [, name, raw] of text.matchAll(pattern)) {
    variables.set(name, raw.startsWith('"') || raw.startsWith("'") ? raw.slice(1, -1) : raw);
  }
  return variables;
}

/** Recurse into whatever command this argument list really runs. */
function unwrap(
  argv: string[],
  variables: Map<string, string>,
  options: WalkOptions,
  depth: number,
): string[][] {
  if (depth > MAX_DEPTH) return [argv];
  const bare = withoutAssignments(argv);
  const carried = carriedText(bare, options);
  if (carried !== undefined) return walk(carried, variables, options, depth + 1);
  const inner = afterWrapper(bare, depth);
  return inner === undefined ? [bare] : unwrap(inner, variables, options, depth + 1);
}

/** Drop leading `NAME=value` words, which run the command that follows them. */
function withoutAssignments(argv: string[]): string[] {
  let index = 0;
  while (index < argv.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(argv[index])) index++;
  return index === 0 ? argv : argv.slice(index);
}

/** The command a prefix word runs, so `sudo env xargs mise x` yields `mise x`. */
function afterWrapper(argv: string[], depth: number): string[] | undefined {
  if (depth > MAX_DEPTH) return undefined;
  const name = basename(argv[0] ?? "");
  if (!PREFIXES.has(name)) return undefined;
  const rest = afterOptions(argv, name);
  if (rest.length === 0 || rest.length === argv.length) return undefined;
  return rest;
}

/** The command string an interpreter or `eval` carries, if it carries one. */
function carriedText(argv: string[], options: WalkOptions): string | undefined {
  const name = basename(argv[0] ?? "");
  if (name === "eval") return argv.slice(1).join(" ");
  if (!INTERPRETERS.has(name)) return undefined;
  const inline = argv.findIndex((word, index) => index > 0 && /^-[a-zA-Z]*c$/.test(word));
  if (inline > 0) return argv[inline + 1];
  const script = argv.slice(1).find((word) => !word.startsWith("-"));
  return script === undefined ? undefined : readScript(script, options.cwd);
}

/**
 * Words after a wrapper's own options. `sudo -u root cmd`, `env -i A=b cmd`,
 * `xargs -n1 cmd` and `command -v cmd` all land on `cmd`.
 */
function afterOptions(argv: string[], name: string): string[] {
  let index = 1;
  while (index < argv.length) {
    const word = argv[index];
    if (name === "env" && /^[A-Za-z_][A-Za-z0-9_]*=/.test(word)) {
      index++;
      continue;
    }
    if (!word.startsWith("-") || word === "-") break;
    index += OPTION_VALUES.has(word) ? 2 : 1;
  }
  return argv.slice(index);
}

function readScript(script: string, cwd?: string): string | undefined {
  const candidates = [script];
  if (cwd && !script.startsWith("/")) candidates.unshift(resolve(cwd, script));
  for (const candidate of candidates) {
    try {
      return readFileSync(candidate, "utf-8");
    } catch {
      continue;
    }
  }
  return undefined;
}

/**
 * Whether a command owns `argv`. The pattern is a command word followed by the
 * literal arguments that must come right after it: `mise` matches `mise run x`
 * and `/usr/bin/mise ls`, `mise run` matches only the second.
 */
export function matchesCommand(pattern: string, argv: string[]): boolean {
  const want = pattern.split(/\s+/).filter((word) => word !== "");
  if (want.length === 0 || argv.length < want.length) return false;
  return want.every((word, index) =>
    index === 0 ? basename(word) === basename(argv[index]) : word === argv[index],
  );
}

/** The pattern that owned the command, or undefined. */
export function ownedBy(patterns: string[], text: string, options: WalkOptions = {}): string | undefined {
  for (const argv of walkShell(text, options)) {
    const hit = patterns.find((pattern) => matchesCommand(pattern, argv));
    if (hit !== undefined) return hit;
  }
  return undefined;
}
