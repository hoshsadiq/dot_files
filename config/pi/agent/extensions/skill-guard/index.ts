/**
 * Skill guard — enforces a skill's `metadata.auto-load` declaration.
 *
 * A skill that owns a set of files or commands declares them in its own
 * frontmatter:
 *
 *   metadata:
 *     auto-load:
 *       globs: ["**\/*.go"]
 *       commands: ["mise"]
 *
 * The guard blocks the first edit or write to a matching file, and the first
 * bash command matching one of the skill's command patterns, until that skill's
 * SKILL.md has been read or the skill was force-loaded with /skill:<name>. The
 * block reason names the skill, so the model loads it and retries. After
 * MAX_BLOCKS blocks for one skill the guard steps aside and notifies the user
 * rather than looping.
 *
 * Commands are matched by shell.ts, which follows wrappers and substitutions
 * rather than reading the first word of the command.
 */

import { readFileSync, realpathSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import {
  isToolCallEventType,
  parseFrontmatter,
  type ExtensionAPI,
  type ExtensionContext,
  type ToolCallEvent,
} from "@earendil-works/pi-coding-agent";
import { ownedBy } from "./shell.ts";

const DEFAULT_TOOLS = ["edit", "write"];
const MAX_BLOCKS = 2;

interface AutoLoad {
  globs: string[];
  commands: string[];
  tools?: string[];
}

interface Router {
  name: string;
  filePath: string;
  baseDir: string;
  globs: string[];
  commands: string[];
  tools: Set<string>;
}

interface SkillRef {
  name: string;
  filePath: string;
  baseDir: string;
}

/** A tool call the guard has something to say about. */
interface Target {
  /** What the call is about, for the block reason. */
  what: string;
  router: Router;
}

/** Convert a glob with **, * and ? into a regular expression. */
export function globToRegExp(glob: string): RegExp {
  let out = "";
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === "*") {
      if (glob[i + 1] === "*") {
        i++;
        if (glob[i + 1] === "/") {
          i++;
          out += "(?:.*/)?";
        } else {
          out += ".*";
        }
      } else {
        out += "[^/]*";
      }
    } else if (ch === "?") {
      out += "[^/]";
    } else {
      out += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${out}$`);
}

export function matchesAny(globs: string[], path: string): boolean {
  return globs.some((glob) => globToRegExp(glob).test(path));
}

/** Read a skill's `metadata.auto-load` value, or undefined when it declares none. */
export function normaliseAutoLoad(raw: unknown): AutoLoad | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const value = raw as Record<string, unknown>;
  const globs = words(value.globs);
  const commands = words(value.commands);
  if (globs.length === 0 && commands.length === 0) return undefined;
  const tools = words(value.tools);
  return { globs, commands, tools: tools.length > 0 ? tools : undefined };
}

/** A frontmatter value as a list of non-empty strings, whether list or scalar. */
function words(raw: unknown): string[] {
  if (typeof raw === "string") return raw.length > 0 ? [raw] : [];
  if (!Array.isArray(raw)) return [];
  return raw.filter((entry): entry is string => typeof entry === "string" && entry.length > 0);
}

function loadRouters(skills: SkillRef[]): Router[] {
  const routers: Router[] = [];
  for (const skill of skills) {
    let frontmatter: Record<string, unknown>;
    try {
      frontmatter = parseFrontmatter(readFileSync(skill.filePath, "utf-8")).frontmatter;
    } catch {
      continue;
    }
    const metadata = frontmatter.metadata;
    if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) continue;
    const autoLoad = normaliseAutoLoad((metadata as Record<string, unknown>)["auto-load"]);
    if (!autoLoad) continue;
    routers.push({
      name: skill.name,
      filePath: skill.filePath,
      baseDir: skill.baseDir,
      globs: autoLoad.globs,
      commands: autoLoad.commands,
      tools: new Set(autoLoad.tools ?? DEFAULT_TOOLS),
    });
  }
  return routers;
}

/** The file a path points at, falling back to the path when it does not resolve. */
function realPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

function isInside(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

/** The router a bash command belongs to, matched through wrappers and substitutions. */
function commandTarget(routers: Router[], command: string, cwd: string): Target | undefined {
  for (const router of routers) {
    const hit = ownedBy(router.commands, command, { cwd });
    if (hit !== undefined) return { what: `running ${hit}`, router };
  }
  return undefined;
}

/** The router that owns a file a write or edit is about to change. */
function fileTarget(routers: Router[], tool: string, path: string, cwd: string): Target | undefined {
  const absolute = resolve(cwd, path);
  const rel = relative(cwd, absolute);
  if (rel.startsWith("..") || isAbsolute(rel)) return undefined;
  if (routers.some((router) => isInside(router.baseDir, absolute))) return undefined;
  for (const router of routers) {
    if (!router.tools.has(tool)) continue;
    if (matchesAny(router.globs, rel)) return { what: `editing ${rel}`, router };
  }
  return undefined;
}

/** Whether a command reads the skill, so the guard can treat it as loaded. */
function namesSkill(command: string, router: Router): boolean {
  return command.includes(router.filePath) || command.includes(`/skills/${router.name}/SKILL.md`);
}

export default function (pi: ExtensionAPI) {
  let routers: Router[] = [];
  let signature = "";
  const loaded = new Set<string>();
  const blockCounts = new Map<string, number>();

  // Reloading routers must not forget what was already read: the skill set changing
  // says nothing about the conversation.
  const refresh = (skills: SkillRef[]) => {
    const next = skills.map((skill) => skill.filePath).join("\n");
    if (next === signature) return;
    signature = next;
    routers = loadRouters(skills);
  };

  // Reload keeps the same conversation, so a read before it still counts. Only a
  // different conversation starts with nothing loaded.
  pi.on("session_start", (event) => {
    if (event.reason === "reload") return;
    loaded.clear();
    blockCounts.clear();
  });

  pi.on("before_agent_start", (event) => {
    refresh(event.systemPromptOptions.skills);
  });

  // /skill:<name> injects the skill body without a read tool call.
  pi.on("input", (event) => {
    const match = /^\/skill:(\S+)/.exec(event.text.trim());
    if (match) loaded.add(match[1]);
  });

  /** Record a load, and name the target a call would need a skill for. */
  const targetOf = (event: ToolCallEvent, ctx: ExtensionContext): Target | undefined => {
    if (isToolCallEventType("read", event)) return reading(event.input.path, ctx.cwd);
    if (isToolCallEventType("bash", event)) return running(event.input.command, ctx.cwd);
    if (isToolCallEventType("edit", event)) return fileTarget(routers, "edit", event.input.path, ctx.cwd);
    if (isToolCallEventType("write", event)) return fileTarget(routers, "write", event.input.path, ctx.cwd);
    return undefined;
  };

  const reading = (path: string, cwd: string): undefined => {
    // Skills are symlinked, so the same file arrives as either spelling.
    const absolute = realPath(resolve(cwd, path));
    const router = routers.find((candidate) => realPath(candidate.filePath) === absolute);
    if (router) loaded.add(router.name);
    return undefined;
  };

  const running = (command: string, cwd: string): Target | undefined => {
    for (const router of routers) {
      if (namesSkill(command, router)) loaded.add(router.name);
    }
    return commandTarget(routers, command, cwd);
  };

  /** Block the call, until the same skill has been refused MAX_BLOCKS times. */
  const refuse = (target: Target, ctx: ExtensionContext) => {
    const { name, filePath } = target.router;
    const blocks = blockCounts.get(name) ?? 0;
    if (blocks >= MAX_BLOCKS) {
      if (ctx.hasUI) ctx.ui.notify(`skill-guard let ${target.what} through without ${name}`, "warning");
      return undefined;
    }
    blockCounts.set(name, blocks + 1);
    return {
      block: true,
      reason:
        `Load the ${name} skill before ${target.what}. ` +
        `Read ${filePath} first; it routes to the skills this change needs.`,
    };
  };

  pi.on("tool_call", (event, ctx) => {
    if (routers.length === 0) return;
    const target = targetOf(event, ctx);
    if (target === undefined || loaded.has(target.router.name)) return;
    return refuse(target, ctx);
  });
}
