/**
 * OpenRouter live catalog — add models pi's catalog does not know yet.
 *
 * pi's model catalog comes from pi.dev and lags new upstream snapshots: OpenRouter
 * publishes a dated model (say `...-1017`) days or weeks before pi.dev serves it. This
 * extension closes that gap without waiting for pi.dev and without touching the network
 * on the startup path.
 *
 * On `session_start` it fires one background refresh and returns immediately, so startup
 * never waits on the network. When the cached snapshot is stale it fetches OpenRouter's
 * model list, converts the plain chat models pi is missing, checks them, and merges them
 * into `~/.pi/agent/models.json`. pi reads that file once at startup, so the entries
 * become usable on the next session.
 *
 * Deliberate limits, each with a reason:
 *   - Only chat models. Image-output entries need an images implementation pi has no
 *     route for here, suffixed variants (`:free`, `:batch`, `:thinking`) are not the same
 *     request path as the base model, and a model whose endpoints reject tool use cannot
 *     answer pi at all, since pi always sends its tools. All three are skipped unless the
 *     config opts in.
 *   - ZDR is required by default, read from the authenticated `/api/v1/endpoints/zdr`
 *     list. The endpoints come back in the routing order, cheapest first, because
 *     `zdr: true` alone is not enough: OpenRouter narrows to one endpoint before applying
 *     the guardrail, and that endpoint can be the one the account rejects. Naming the ZDR
 *     endpoints is what makes those models answer.
 *   - Each new model is probed with a one-token request before it is written. The ZDR list
 *     is global rather than account-aware, so it advertises endpoints the account's privacy
 *     setting then refuses, Google's among them. A probe is the only ground truth available,
 *     and at roughly 0.25 s it runs off the startup path, once per model, with the result
 *     cached. It is skipped when no API key can be found.
 *   - Routing is written once per id, on creation, and never rewritten after that. The
 *     weighted provider order belongs to ai-assets/bin/openrouter-pin.py, which replaces
 *     the whole routing object for a slug, so a later pin is left alone.
 *   - An entry is removed again once pi's own catalog publishes the id, so pi.dev always
 *     wins and the generated set cannot shadow it.
 *
 * Config, all optional, at `~/.pi/agent/openrouter-catalog.json`:
 *   { "enabled": true, "ttlHours": 12, "requireZdr": true, "probe": true,
 *     "probeConcurrency": 4, "excludeProviders": [], "includeVariants": false,
 *     "includeImageOutput": false, "maxEntries": 0 }
 *
 * Environment:
 *   PI_OFFLINE                     present: skip the fetch, like pi does
 *   PI_OPENROUTER_CATALOG=0        kill switch
 *   PI_OPENROUTER_CATALOG_DEBUG=1  log what it does
 */

import { execFileSync } from "node:child_process";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const MODELS_URL = "https://openrouter.ai/api/v1/models";
// The only place ZDR capability is published. Authenticated.
const ZDR_URL = "https://openrouter.ai/api/v1/endpoints/zdr";
const CHAT_URL = "https://openrouter.ai/api/v1/chat/completions";
const FETCH_TIMEOUT_MS = 5000;
const PROBE_TIMEOUT_MS = 15000;
const DEFAULT_TTL_HOURS = 12;

const AGENT_DIR = join(homedir(), ".pi", "agent");
const MODELS_PATH = join(AGENT_DIR, "models.json");
const STORE_PATH = join(AGENT_DIR, "models-store.json");
const CONFIG_PATH = join(AGENT_DIR, "openrouter-catalog.json");
const STATE_PATH = join(AGENT_DIR, "openrouter-catalog.state.json");
const BACKUP_PATH = join(AGENT_DIR, "models.json.bak");
const LOG_PATH = join(AGENT_DIR, "openrouter-catalog.log");

export interface Config {
  enabled: boolean;
  ttlHours: number;
  requireZdr: boolean;
  /** Check each new model with a one-token request and keep only the ones that answer. */
  probe: boolean;
  probeConcurrency: number;
  /** Provider keys to drop before deciding whether a model has a usable ZDR endpoint.
   *  Matched lowercased against the provider name ("google") and the tag's segments
   *  ("google-vertex"). An endpoint is dropped when any of its keys is listed. */
  excludeProviders: string[];
  includeVariants: boolean;
  includeImageOutput: boolean;
  maxEntries: number;
}

const DEFAULT_CONFIG: Config = {
  enabled: true,
  ttlHours: DEFAULT_TTL_HOURS,
  requireZdr: true,
  probe: true,
  probeConcurrency: 4,
  excludeProviders: [],
  includeVariants: false,
  includeImageOutput: false,
  maxEntries: 0,
};

interface ProbeRecord {
  /** The routing order that was probed, so a change of endpoints re-probes. */
  sig: string;
  ok: boolean;
  at: string;
}

interface State {
  fetchedAt?: string;
  generated?: string[];
  probed?: Record<string, ProbeRecord>;
  /** Routing this extension wrote, so a later run can remove exactly its own. */
  routing?: Record<string, string>;
}

export interface RunResult {
  action: "skipped" | "unchanged" | "written" | "failed";
  reason?: string;
  added: string[];
  removed: string[];
}

function debug(...parts: unknown[]): void {
  if (process.env.PI_OPENROUTER_CATALOG_DEBUG !== "1") return;
  // Written to a file as well as stderr: a parent pi can swallow an extension's console
  // output, and this is the only way to see what a live session did.
  const line = `${new Date().toISOString()} ${parts.map((part) => (typeof part === "string" ? part : JSON.stringify(part))).join(" ")}\n`;
  try {
    appendFileSync(LOG_PATH, line);
  } catch {
    // a log that cannot be written must never break a refresh
  }
  console.error("[openrouter-catalog]", ...parts);
}

function readJson<T>(path: string): T | undefined {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return undefined;
  }
}

function chosen<T>(value: T | undefined, fallback: () => T): T {
  return value === undefined ? fallback() : value;
}

export function loadConfig(path = CONFIG_PATH): Config {
  return { ...DEFAULT_CONFIG, ...chosen(readJson<Partial<Config>>(path), () => ({})) };
}

function priceOf(pricing: Record<string, unknown> | undefined, key: string): number {
  const raw = pricing?.[key];
  const parsed = typeof raw === "string" ? Number.parseFloat(raw) : raw;
  return typeof parsed === "number" && Number.isFinite(parsed) ? parsed : 0;
}

function positive(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

/** pi thinking level to the OpenRouter effort name that satisfies it. */
const LEVEL_EFFORTS: Record<string, string> = {
  off: "none",
  minimal: "minimal",
  low: "low",
  medium: "medium",
  high: "high",
  xhigh: "xhigh",
  max: "max",
};

function supportedEfforts(reasoning: unknown): Set<string> | undefined {
  if (!reasoning || typeof reasoning !== "object") return undefined;
  const efforts = (reasoning as { supported_efforts?: unknown }).supported_efforts;
  if (!Array.isArray(efforts)) return undefined;
  return new Set(efforts.map((effort) => String(effort).toLowerCase()));
}

function thinkingLevelMap(reasoning: unknown): Record<string, string | null> | undefined {
  const supported = supportedEfforts(reasoning);
  if (!supported) return undefined;
  const map: Record<string, string | null> = {};
  for (const [level, effort] of Object.entries(LEVEL_EFFORTS)) {
    map[level] = supported.has(effort) ? effort : null;
  }
  return map;
}

/** The compat flags pi's own OpenRouter entries carry. Model-specific quirks are left alone. */
const OPENROUTER_COMPAT = {
  sendSessionAffinityHeaders: true,
  supportsDeveloperRole: false,
  supportsStrictMode: true,
  thinkingFormat: "openrouter",
};

const IMAGE_LIMITS = {
  images: { resize: { jpegQuality: 80, maxBytes: 4718592, maxHeight: 2000, maxWidth: 2000 } },
};

interface OpenRouterModel {
  id?: unknown;
  name?: unknown;
  context_length?: unknown;
  architecture?: { input_modalities?: unknown; output_modalities?: unknown };
  pricing?: Record<string, unknown>;
  reasoning?: unknown;
  supported_parameters?: unknown;
  top_provider?: { max_completion_tokens?: unknown };
}

function inputModalities(raw: OpenRouterModel): string[] {
  const modalities = raw.architecture?.input_modalities;
  if (!Array.isArray(modalities)) return [];
  return modalities.filter((modality) => modality === "text" || modality === "image");
}

function costOf(pricing: Record<string, unknown> | undefined): Record<string, number> {
  return {
    input: priceOf(pricing, "prompt") * 1e6,
    output: priceOf(pricing, "completion") * 1e6,
    cacheRead: priceOf(pricing, "input_cache_read") * 1e6,
    cacheWrite: 0,
  };
}

export function toEntry(raw: OpenRouterModel): Record<string, unknown> | undefined {
  const id = typeof raw.id === "string" ? raw.id : "";
  const contextWindow = positive(raw.context_length);
  const maxTokens = positive(raw.top_provider?.max_completion_tokens);
  const input = inputModalities(raw);
  if (!id || !contextWindow || !maxTokens || input.length === 0) return undefined;

  const entry: Record<string, unknown> = {
    id,
    name: typeof raw.name === "string" ? raw.name : id,
    provider: "openrouter",
    api: "openai-completions",
    baseUrl: "https://openrouter.ai/api/v1",
    type: "chat",
    contextWindow,
    maxTokens,
    input,
    cost: costOf(raw.pricing),
    compat: { ...OPENROUTER_COMPAT },
  };

  const levels = thinkingLevelMap(raw.reasoning);
  if (levels) {
    entry.reasoning = true;
    entry.thinkingLevelMap = levels;
  }
  if (input.includes("image")) entry.inputLimits = IMAGE_LIMITS;
  return entry;
}

/** pi always sends its tools, so a model whose endpoints reject tool use cannot answer. */
function supportsTools(raw: OpenRouterModel): boolean {
  const parameters = raw.supported_parameters;
  return Array.isArray(parameters) && parameters.includes("tools");
}

export function selectable(raw: OpenRouterModel, config: Config): boolean {
  const id = typeof raw.id === "string" ? raw.id : "";
  if (!id || !supportsTools(raw)) return false;
  if (!config.includeVariants && (id.includes(":") || id.startsWith("~"))) return false;
  const outputs = raw.architecture?.output_modalities;
  const textOnly = !Array.isArray(outputs) || outputs.every((modality) => modality === "text");
  return config.includeImageOutput || textOnly;
}

function knownIds(storePath = STORE_PATH): Set<string> {
  const ids = new Set<string>();
  const store = readJson<{ openrouter?: { models?: { id?: string }[] } }>(storePath);
  for (const model of store?.openrouter?.models ?? []) if (model.id) ids.add(model.id);
  return ids;
}

/** Model ids pi itself serves, straight from `pi --list-models`.
 *
 *  The bundled catalog is not importable from an extension and the store holds only the
 *  pi.dev overlay, so this is the only way to see the full set. It matters: without it an
 *  id pi already serves, under a different api, gets duplicated here as openai-completions.
 *  The child runs with this extension switched off, so it cannot recurse. */
function knownFromCli(): string[] {
  try {
    const output = execFileSync("pi", ["--list-models"], {
      encoding: "utf8",
      timeout: 20000,
      stdio: ["ignore", "pipe", "ignore"],
      env: { ...process.env, PI_OPENROUTER_CATALOG: "0", PI_OFFLINE: "1" },
    });
    const ids = output.split("\n").flatMap((line) => {
      const [provider, id] = line.trim().split(/\s+/);
      return provider === "openrouter" && id ? [id] : [];
    });
    debug(`pi --list-models returned ${ids.length} openrouter id(s)`);
    return ids;
  } catch (error) {
    debug("pi --list-models failed:", error instanceof Error ? error.message : error);
    return [];
  }
}

function cacheFresh(state: State, ttlHours: number): boolean {
  if (!state.fetchedAt) return false;
  const age = Date.now() - Date.parse(state.fetchedAt);
  return Number.isFinite(age) && age < ttlHours * 3600_000;
}

const ENTRY_STRING_FIELDS = ["id", "api", "baseUrl"] as const;
const COST_FIELDS = ["input", "output", "cacheRead", "cacheWrite"] as const;

/** Structural check. A malformed models.json makes pi ignore the whole file, so this
 *  refuses the write rather than risking every existing override. */
export function validEntry(entry: unknown): boolean {
  if (!entry || typeof entry !== "object") return false;
  const candidate = entry as Record<string, unknown>;
  const stringsOk = ENTRY_STRING_FIELDS.every((key) => {
    const value = candidate[key];
    return typeof value === "string" && value.length > 0;
  });
  const cost = candidate.cost as Record<string, unknown> | undefined;
  const costOk = Boolean(cost) && COST_FIELDS.every((key) => typeof cost?.[key] === "number");
  return (
    stringsOk &&
    candidate.api === "openai-completions" &&
    typeof candidate.contextWindow === "number" &&
    typeof candidate.maxTokens === "number" &&
    Array.isArray(candidate.input) &&
    candidate.input.length > 0 &&
    costOk
  );
}

function writeAtomic(path: string, contents: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.tmp-${process.pid}`;
  writeFileSync(temporary, contents, { mode: 0o600 });
  renameSync(temporary, path);
}

interface ModelsFile {
  providers?: { openrouter?: { models?: unknown[]; modelOverrides?: Record<string, unknown> } };
}

interface ZdrEndpoint {
  /** Lowercased keys naming the endpoint: provider name, full tag, tag's first segment. */
  keys: string[];
  tag: string;
  price: number;
  maxOut: number;
  priceOut: number;
  priceCache: number;
}

type ZdrMap = Map<string, ZdrEndpoint[]>;

interface Candidate {
  id: string;
  entry: Record<string, unknown>;
  /** The routing this extension would write, empty when ZDR is not required. */
  routing: Record<string, unknown>;
}

interface Plan {
  configFile: ModelsFile;
  generated: string[];
  added: Record<string, unknown>[];
  removed: string[];
  routingChanged: boolean;
  probed: Record<string, ProbeRecord>;
  routing: Record<string, string>;
}

function idsOf(entries: unknown[]): string[] {
  return entries
    .map((entry) => (entry as { id?: unknown })?.id)
    .filter((id): id is string => typeof id === "string");
}

function providerOf(file: ModelsFile): {
  provider: { models?: unknown[]; modelOverrides?: Record<string, unknown> };
  existing: unknown[];
  overrides: Record<string, unknown>;
} {
  const provider = (file.providers ??= {}).openrouter ??= {};
  const existing = Array.isArray(provider.models) ? provider.models : [];
  const overrides = (provider.modelOverrides ??= {});
  return { provider, existing, overrides };
}

/** Everything in the file that is not ours: hand-written entries and pi's own. */
function keptForeign(existing: unknown[], generatedBefore: Set<string>): unknown[] {
  return existing.filter((entry) => {
    const id = (entry as { id?: unknown })?.id;
    return typeof id !== "string" || !generatedBefore.has(id);
  });
}

/** The ZDR endpoints this account may use: everything it has, minus the excluded keys. */
function usableEndpoints(id: string, zdr: ZdrMap, blocked: Set<string>): ZdrEndpoint[] {
  const endpoints = zdr.get(id) ?? [];
  if (blocked.size === 0) return endpoints;
  return endpoints.filter((endpoint) => endpoint.keys.every((key) => !blocked.has(key)));
}

/** Cheapest endpoint first, so the routing order starts where the model is least costly. */
function orderedEndpoints(endpoints: ZdrEndpoint[]): ZdrEndpoint[] {
  const seen = new Set<string>();
  const ordered: ZdrEndpoint[] = [];
  for (const endpoint of [...endpoints].sort((a, b) => a.price - b.price)) {
    if (seen.has(endpoint.tag)) continue;
    seen.add(endpoint.tag);
    ordered.push(endpoint);
  }
  return ordered;
}

/** Join the model-level metadata to the endpoint pi will actually call.
 *
 *  The model-level limits are the maximum across every host, and pi sends `maxTokens` as
 *  `max_tokens` on every request. Leaving it at the maximum filters out every host that
 *  caps output lower, which silently pushes traffic onto whichever few hosts allow the
 *  largest output. Deriving both the output cap and the price from the first endpoint in
 *  the order keeps the two honest: pi advertises what the pinned host can do and charges
 *  what it charges. */
function alignToEndpoint(entry: Record<string, unknown>, first: ZdrEndpoint): void {
  if (first.maxOut > 0) entry.maxTokens = Math.min(positive(entry.maxTokens) || first.maxOut, first.maxOut);
  entry.cost = {
    input: first.price * 1e6,
    output: first.priceOut * 1e6,
    cacheRead: first.priceCache * 1e6,
    cacheWrite: 0,
  };
}

function candidateFor(model: OpenRouterModel, config: Config, blocked: Set<string>, zdr: ZdrMap): Candidate | undefined {
  const id = typeof model.id === "string" ? model.id : "";
  if (!id || !selectable(model, config)) return undefined;
  const ordered = orderedEndpoints(usableEndpoints(id, zdr, blocked));
  if (config.requireZdr && ordered.length === 0) return undefined;
  const entry = toEntry(model);
  if (!entry || !validEntry(entry)) return undefined;
  const first = ordered[0];
  if (first) alignToEndpoint(entry, first);
  const routing = ordered.length > 0 ? { order: ordered.map((endpoint) => endpoint.tag), allow_fallbacks: true, zdr: true } : {};
  return { id, entry, routing };
}

function candidateEntries(
  models: OpenRouterModel[],
  config: Config,
  excluded: Set<string>,
  zdr: ZdrMap,
): Candidate[] {
  const blocked = new Set(config.excludeProviders.map((name) => name.toLowerCase()));
  const candidates = models
    .filter((model) => !excluded.has(String(model.id)))
    .map((model) => candidateFor(model, config, blocked, zdr))
    .filter((candidate): candidate is Candidate => candidate !== undefined);
  candidates.sort((a, b) => a.id.localeCompare(b.id));
  return config.maxEntries > 0 ? candidates.slice(0, config.maxEntries) : candidates;
}

function probeSignature(routing: Record<string, unknown>): string {
  return JSON.stringify(routing.order ?? []);
}

/** One-token request with the routing the entry would carry. Only the status matters. */
function probeBody(candidate: Candidate): string {
  const provider = Object.keys(candidate.routing).length > 0 ? { provider: candidate.routing } : {};
  return JSON.stringify({ model: candidate.id, max_tokens: 1, messages: [{ role: "user", content: "ping" }], ...provider });
}

function probeRequest(candidate: Candidate, key: string): Promise<Response> {
  return fetch(CHAT_URL, {
    method: "POST",
    signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    headers: { accept: "application/json", "content-type": "application/json", authorization: `Bearer ${key}` },
    body: probeBody(candidate),
  });
}

/** A 4xx is the account or the model refusing. 429 and 5xx are only transient. */
function refused(status: number): boolean {
  return status >= 400 && status < 500 && status !== 429;
}

async function probeCandidate(candidate: Candidate, key: string): Promise<{ ok: boolean; definitive: boolean }> {
  try {
    const response = await probeRequest(candidate, key);
    // Nothing in the body is read: a 200 is the whole test. The body is released so the
    // socket is not left hanging in pi's process.
    void response.body?.cancel().catch(() => undefined);
    return { ok: response.ok, definitive: response.ok || refused(response.status) };
  } catch (error) {
    debug(`probe ${candidate.id} inconclusive:`, error instanceof Error ? error.message : error);
    return { ok: false, definitive: false };
  }
}

/** Run at most `limit` probes at a time. */
async function mapLimit<T, R>(items: T[], limit: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await run(items[index]!);
    }
  };
  const size = Math.max(1, Math.min(limit, items.length));
  await Promise.all(Array.from({ length: size }, worker));
  return results;
}

interface VerifyDeps {
  config: Config;
  state: State;
  key: string | undefined;
  probe: (candidate: Candidate, key: string) => Promise<{ ok: boolean; definitive: boolean }>;
  now: () => string;
}

async function verifyCandidates(candidates: Candidate[], deps: VerifyDeps): Promise<{ kept: Candidate[]; probed: Record<string, ProbeRecord> }> {
  const probed: Record<string, ProbeRecord> = { ...(deps.state.probed ?? {}) };
  if (!deps.config.probe) return { kept: candidates, probed };
  if (!deps.key) {
    debug("no OpenRouter key, so nothing can be probed; keeping every candidate");
    return { kept: candidates, probed };
  }

  const stale = candidates.filter((candidate) => probed[candidate.id]?.sig !== probeSignature(candidate.routing));
  if (stale.length > 0) debug(`probing ${stale.length} model(s)`);
  const results = await mapLimit(stale, deps.config.probeConcurrency, (candidate) => deps.probe(candidate, deps.key!));

  const at = deps.now();
  stale.forEach((candidate, index) => {
    const result = results[index]!;
    if (result.definitive) probed[candidate.id] = { sig: probeSignature(candidate.routing), ok: result.ok, at };
  });

  const kept = candidates.filter((candidate) => {
    const record = probed[candidate.id];
    return !record || record.sig !== probeSignature(candidate.routing) || record.ok;
  });
  const rejected = candidates.length - kept.length;
  if (rejected > 0) debug(`probe rejected ${rejected} model(s)`);
  return { kept, probed };
}

const OLD_ZDR_ONLY = { compat: { openRouterRouting: { zdr: true } } };

function isOldMarker(value: unknown): boolean {
  return JSON.stringify(value) === JSON.stringify(OLD_ZDR_ONLY);
}

/** Routing on creation, and a migration off the marker an earlier build wrote.
 *  Anything else in the overrides, such as a pin script's weighted order, is left alone. */
function applyRouting(overrides: Record<string, unknown>, candidates: Candidate[], owned: Record<string, string>): boolean {
  let changed = false;
  for (const candidate of candidates) {
    if (Object.keys(candidate.routing).length === 0) continue;
    const current = overrides[candidate.id];
    if (current !== undefined && !isOldMarker(current)) continue;
    const routing = { compat: { openRouterRouting: candidate.routing } };
    overrides[candidate.id] = routing;
    owned[candidate.id] = JSON.stringify(candidate.routing);
    changed = true;
  }
  return changed;
}

/** Drop routing this extension wrote when its entry goes. */
function pruneRouting(overrides: Record<string, unknown>, removed: string[], owned: Record<string, string>): boolean {
  let changed = false;
  for (const id of removed) {
    const mine = owned[id];
    delete owned[id];
    if (mine === undefined) continue;
    const current = (overrides[id] as { compat?: { openRouterRouting?: unknown } } | undefined)?.compat?.openRouterRouting;
    if (current === undefined || JSON.stringify(current) !== mine) continue;
    delete overrides[id];
    changed = true;
  }
  return changed;
}

interface ComposeInput {
  models: OpenRouterModel[];
  config: Config;
  state: State;
  zdr: ZdrMap;
  modelsPath: string;
  storePath: string;
  key: string | undefined;
  probe: (candidate: Candidate, key: string) => Promise<{ ok: boolean; definitive: boolean }>;
  now: () => string;
}

/** Work out the new model list without touching the filesystem. */
async function compose(input: ComposeInput): Promise<Plan | undefined> {
  const read = readJson<ModelsFile>(input.modelsPath);
  if (read === undefined && existsSync(input.modelsPath)) return undefined;

  const file: ModelsFile = read ?? {};
  const { provider, existing, overrides } = providerOf(file);
  const generatedBefore = new Set(input.state.generated ?? []);
  const writtenByHand = idsOf(existing).filter((id) => !generatedBefore.has(id));
  // pi.dev's overlay is the authority for "pi already publishes this id", and it never
  // contains our own entries, so it can prune. `pi --list-models` is used for candidacy
  // only: it also lists what we wrote, since our entries live in models.json, so our own
  // ids are removed from it before it can exclude anything.
  const excluded = new Set([...knownIds(input.storePath), ...knownFromCli().filter((id) => !generatedBefore.has(id)), ...writtenByHand]);

  const candidates = candidateEntries(input.models, input.config, excluded, input.zdr);
  const { kept: verified, probed } = await verifyCandidates(candidates, {
    config: input.config,
    state: input.state,
    key: input.key,
    probe: input.probe,
    now: input.now,
  });

  const kept = keptForeign(existing, generatedBefore);
  provider.models = [...kept, ...verified.map((candidate) => candidate.entry)];
  const generated = verified.map((candidate) => candidate.id);
  // Only ids that were not already ours count as added, so a no-op refresh reports no change.
  const added = verified.filter((candidate) => !generatedBefore.has(candidate.id));
  const removed = [...generatedBefore].filter((id) => !generated.includes(id));
  const routing = { ...(input.state.routing ?? {}) };
  const routingChanged = applyRouting(overrides, verified, routing) || pruneRouting(overrides, removed, routing);

  return { configFile: file, generated, added: added.map((candidate) => candidate.entry), removed, routingChanged, probed, routing };
}

async function fetchModels(): Promise<OpenRouterModel[]> {
  const response = await fetch(MODELS_URL, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: { accept: "application/json" },
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const payload = (await response.json()) as { data?: OpenRouterModel[] };
  return Array.isArray(payload.data) ? payload.data : [];
}

/** The OpenRouter key, from the environment or either harness's auth file. */
function apiKey(): string | undefined {
  const fromEnv = process.env.OPENROUTER_API_KEY;
  if (fromEnv) return fromEnv;
  const paths = [join(AGENT_DIR, "auth.json"), join(homedir(), ".local", "share", "opencode", "auth.json")];
  for (const path of paths) {
    const key = readJson<{ openrouter?: { key?: string } }>(path)?.openrouter?.key;
    if (key) return key;
  }
  return undefined;
}

/** Every zero-retention endpoint, keyed by model id.
 *
 *  Endpoint keys stay grouped per endpoint, because excluding one key must disqualify the
 *  whole endpoint rather than leaving a sibling key to rescue it. */
async function fetchZdrModels(): Promise<ZdrMap> {
  const key = apiKey();
  if (!key) throw new Error("no OpenRouter key");
  const response = await fetch(ZDR_URL, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: { accept: "application/json", authorization: `Bearer ${key}` },
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const payload = (await response.json()) as {
    data?: {
      model_id?: unknown;
      provider_name?: unknown;
      tag?: unknown;
      max_completion_tokens?: unknown;
      pricing?: Record<string, unknown>;
    }[];
  };

  const zdr: ZdrMap = new Map();
  for (const endpoint of payload.data ?? []) {
    const id = typeof endpoint.model_id === "string" ? endpoint.model_id : undefined;
    const tag = typeof endpoint.tag === "string" ? endpoint.tag.toLowerCase() : "";
    if (!id || !tag) continue;
    const keys = [tag, tag.split("/")[0] ?? tag];
    if (typeof endpoint.provider_name === "string") keys.push(endpoint.provider_name.toLowerCase());
    zdr.set(id, [
      ...(zdr.get(id) ?? []),
      {
        keys,
        tag,
        price: priceOf(endpoint.pricing, "prompt"),
        maxOut: positive(endpoint.max_completion_tokens),
        priceOut: priceOf(endpoint.pricing, "completion"),
        priceCache: priceOf(endpoint.pricing, "input_cache_read"),
      },
    ]);
  }
  return zdr;
}

function skipped(reason: string): RunResult {
  return { action: "skipped", reason, added: [], removed: [] };
}

function failed(reason: string): RunResult {
  return { action: "failed", reason, added: [], removed: [] };
}

function skipReason(config: Config, state: State): string | undefined {
  if (!config.enabled) return "disabled";
  if (process.env.PI_OFFLINE) return "PI_OFFLINE";
  if (cacheFresh(state, config.ttlHours)) return "cache fresh";
  return undefined;
}

async function loadModels(fetchList: () => Promise<OpenRouterModel[]>): Promise<OpenRouterModel[] | undefined> {
  try {
    return await fetchList();
  } catch (error) {
    debug("fetch failed:", error instanceof Error ? error.message : error);
    return undefined;
  }
}

async function loadZdr(resolved: Resolved): Promise<ZdrMap | undefined> {
  if (!resolved.config.requireZdr) return new Map();
  try {
    const zdr = await resolved.fetchZdr();
    return zdr.size > 0 ? zdr : undefined;
  } catch (error) {
    debug("ZDR list failed:", error instanceof Error ? error.message : error);
    return undefined;
  }
}

interface Resolved {
  config: Config;
  state: State;
  modelsPath: string;
  storePath: string;
  statePath: string;
  backupPath: string;
  fetchList: () => Promise<OpenRouterModel[]>;
  fetchZdr: () => Promise<ZdrMap>;
  probe: (candidate: Candidate, key: string) => Promise<{ ok: boolean; definitive: boolean }>;
  now: () => string;
  dryRun: boolean;
}

function resolveDeps(deps: RefreshDeps): Resolved {
  const statePath = chosen(deps.statePath, () => STATE_PATH);
  return {
    config: chosen(deps.config, () => loadConfig()),
    state: chosen(readJson<State>(statePath), () => ({}) as State),
    modelsPath: chosen(deps.modelsPath, () => MODELS_PATH),
    storePath: chosen(deps.storePath, () => STORE_PATH),
    statePath,
    backupPath: chosen(deps.backupPath, () => BACKUP_PATH),
    fetchList: chosen(deps.fetchList, () => fetchModels),
    fetchZdr: chosen(deps.fetchZdr, () => fetchZdrModels),
    probe: chosen(deps.probe, () => probeCandidate),
    now: chosen(deps.now, () => () => new Date().toISOString()),
    dryRun: deps.dryRun === true,
  };
}

async function persist(resolved: Resolved, outcome: Plan, modelsChanged: boolean): Promise<boolean> {
  try {
    // The state carries the new timestamp either way, so an unchanged refresh does not
    // rewrite models.json or replace its backup for nothing.
    if (modelsChanged) {
      if (existsSync(resolved.modelsPath)) copyFileSync(resolved.modelsPath, resolved.backupPath);
      writeAtomic(resolved.modelsPath, `${JSON.stringify(outcome.configFile, null, 2)}\n`);
    }
    const next: State = {
      fetchedAt: resolved.now(),
      generated: outcome.generated,
      probed: outcome.probed,
      routing: outcome.routing,
    };
    writeAtomic(resolved.statePath, `${JSON.stringify(next, null, 2)}\n`);
    return true;
  } catch (error) {
    debug("write failed:", error instanceof Error ? error.message : error);
    return false;
  }
}

async function runRefresh(resolved: Resolved): Promise<RunResult> {
  const models = await loadModels(resolved.fetchList);
  if (!models) return failed("fetch");

  // Without the ZDR list, entries carrying `zdr: true` would fail on models that have no
  // zero-retention endpoint, so nothing is written until it can be read.
  const zdr = await loadZdr(resolved);
  if (!zdr) return failed("ZDR list unavailable");

  const outcome = await compose({
    models,
    config: resolved.config,
    state: resolved.state,
    zdr,
    modelsPath: resolved.modelsPath,
    storePath: resolved.storePath,
    key: apiKey(),
    probe: resolved.probe,
    now: resolved.now,
  });
  if (!outcome) return failed("models.json unparsable");

  const added = outcome.added.map((entry) => String(entry.id));
  const unchanged = added.length === 0 && outcome.removed.length === 0 && !outcome.routingChanged;
  if (resolved.dryRun) {
    return { action: unchanged ? "unchanged" : "written", reason: "dry run", added, removed: outcome.removed };
  }
  if (!(await persist(resolved, outcome, !unchanged))) return failed("write");

  debug(`added ${added.length}, removed ${outcome.removed.length}`);
  return { action: unchanged ? "unchanged" : "written", added, removed: outcome.removed };
}

export interface RefreshDeps {
  fetchList?: () => Promise<OpenRouterModel[]>;
  fetchZdr?: () => Promise<ZdrMap>;
  probe?: (candidate: Candidate, key: string) => Promise<{ ok: boolean; definitive: boolean }>;
  modelsPath?: string;
  storePath?: string;
  statePath?: string;
  backupPath?: string;
  config?: Config;
  now?: () => string;
  dryRun?: boolean;
}

export async function refresh(deps: RefreshDeps = {}): Promise<RunResult> {
  const resolved = resolveDeps(deps);
  const reason = skipReason(resolved.config, resolved.state);
  return reason ? skipped(reason) : runRefresh(resolved);
}

export default function (pi: ExtensionAPI): void {
  if (process.env.PI_OPENROUTER_CATALOG === "0") return;
  pi.on("session_start", () => {
    // Not awaited: startup must never wait on the network. The result lands in
    // models.json for the next session, since pi reads that file once at startup.
    void refresh().catch((error) => debug("refresh threw:", error));
  });
}
