/**
 * Plugin-side configuration, read from `EVEROS_OC_*` keys.
 *
 * These are CLIENT-side knobs (where EverOS is, who the developer/agent is,
 * how the recall query is built, how to auto-start EverOS, how much memory is
 * injected). They are NOT EverOS settings — extraction, storage and model
 * choice all stay in EverOS's own config (mirror principle).
 *
 * Sources, in precedence order: process env vars override host-managed plugin
 * config (`plugins.entries.<id>.config`, delivered via `api.pluginConfig`),
 * which overrides the defaults. Empty/whitespace values are treated as unset.
 */

/** When the plugin injects recalled memory into a session. */
export type InjectOn = "start+compaction" | "every-turn";

export interface EverosOcConfig {
  /** EverOS HTTP base URL. */
  baseUrl: string;
  /** EverOS app partition shared with other clients (dsh / openclaw). */
  appId: string;
  /** EverOS project scope shared with other clients. */
  projectId: string;
  /** Whether the plugin may spawn EverOS when it is not already running. */
  autostart: boolean;
  /**
   * Developer identity for the user track (`sender_id` of user messages).
   * When unset, resolved from `$USER` / `$USERNAME` / the OS account
   * (see `resolveUserId` in register.ts).
   */
  userId: string | undefined;
  /** Constant pooled agent identity for the agent track. */
  agentId: string;
  /** How many recent user messages form the recall query (N). */
  queryN: number;
  /** Head-clip budget for the recall query (chars). */
  queryMaxChars: number;
  /** Hard ceiling for one injected memory block (chars). */
  recallMaxChars: number;
  /** Inject once per session + after compaction, or on every turn. */
  injectOn: InjectOn;
  /** Whether to include the stored developer profile at all. */
  profileEnabled: boolean;
  /** Character budget for the profile section. */
  profileBudgetChars: number;
  /** Maximum profile entries to consider. */
  profileMaxItems: number;
  /** Character budget for the episode section. */
  episodeBudgetChars: number;
  /** Character budget for agent cases and agent skills (each). */
  agentBudgetChars: number;
  /** Register the on-demand memory/knowledge tools. */
  toolsEnabled: boolean;
  /** Default result count for the on-demand tools. */
  toolTopK: number;
  /** argv to auto-start EverOS (split on whitespace; quotes group a spaced path).
   *  Unset → provision's default. */
  startCmd: string[] | undefined;
  /** Working directory for the auto-started EverOS process. */
  everosDir: string | undefined;
}

export const DEFAULTS = {
  baseUrl: "http://127.0.0.1:8000",
  // xocean patch: pin the EverOS partition so OpenClaw shares user memory with dsh.
  appId: "xoceanapp",
  projectId: "xoceandefult",
  autostart: true,
  agentId: "openclaw",
  queryN: 1,
  queryMaxChars: 500,
  recallMaxChars: 4_000,
  injectOn: "start+compaction" as InjectOn,
  profileEnabled: true,
  profileBudgetChars: 1_200,
  profileMaxItems: 20,
  episodeBudgetChars: 2_000,
  agentBudgetChars: 800,
  toolsEnabled: true,
  toolTopK: 5,
} as const;

function intFrom(raw: string | undefined, fallback: number): number {
  if (raw == null || raw.trim() === "") return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function nonNegativeIntFrom(raw: string | undefined, fallback: number): number {
  if (raw == null || raw.trim() === "") return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function boolFrom(raw: string | undefined, fallback: boolean): boolean {
  if (raw == null || raw.trim() === "") return fallback;
  const value = raw.trim().toLowerCase();
  return value !== "false" && value !== "0" && value !== "off" && value !== "no";
}

function injectOnFrom(raw: string | undefined): InjectOn {
  if (raw == null || raw.trim() === "") return DEFAULTS.injectOn;
  return raw.trim().toLowerCase() === "every-turn" ? "every-turn" : "start+compaction";
}

/**
 * Normalize the EverOS base URL. Scheme-less values (`localhost:8000`,
 * `127.0.0.1:8000`) are how people naturally write it, but `new URL` either reads
 * `localhost:` as a SCHEME (every fetch then fails and provisioning derives port
 * 80) or throws outright (`127.0.0.1:8000`) — so prepend `http://` when no
 * http(s) scheme is present. A value that STILL doesn't parse falls back to the
 * default: a broken URL would otherwise silently disable recall, capture AND
 * provisioning at once, which is strictly worse than talking to the default.
 */
export function normalizeBaseUrl(raw: string | undefined): string {
  let v = raw?.trim() || DEFAULTS.baseUrl;
  if (!/^https?:\/\//i.test(v)) v = `http://${v}`;
  try {
    new URL(v);
  } catch {
    v = DEFAULTS.baseUrl;
  }
  return v.replace(/\/+$/, "");
}

/**
 * Split a start command into argv, honoring single/double quotes so a path with
 * spaces is expressible: `"/Users/My Name/.venv/bin/everos" server start`.
 * Adjacent quoted/unquoted pieces join into one token (`ab"c d"` → `abc d`).
 * This is argv splitting only — no escapes, no expansion, not a shell.
 */
export function splitCommand(raw: string): string[] {
  const out: string[] = [];
  let prevEnd = -1;
  for (const m of raw.matchAll(/"([^"]*)"|'([^']*)'|([^\s"']+)/g)) {
    const piece = m[1] ?? m[2] ?? m[3] ?? "";
    const idx = m.index ?? -1;
    if (idx === prevEnd && out.length > 0) out[out.length - 1] += piece;
    else out.push(piece);
    prevEnd = idx + m[0].length;
  }
  return out.filter(Boolean); // a token can only be empty from a bare ""/'' — meaningless for spawn
}

/**
 * Merge host-managed plugin config (lower precedence) under env vars (higher).
 * `pluginConfig` values may be non-strings (the manifest schema types some keys
 * as numbers) — stringify them so the env-shaped reader handles both sources.
 */
export function mergeConfigSources(
  env: Record<string, string | undefined>,
  pluginConfig: Record<string, unknown> | undefined,
): Record<string, string | undefined> {
  const merged: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(pluginConfig ?? {})) {
    if (v != null) merged[k] = String(v);
  }
  for (const [k, v] of Object.entries(env)) {
    // Blank env ("export EVEROS_OC_X=", common in .env templates) must NOT shadow
    // a real host-configured value — the header promises "empty = unset".
    if (v != null && v.trim() !== "") merged[k] = v;
  }
  return merged;
}

/** Build the typed config from an env-shaped map (defaults to `process.env`). */
export function loadConfig(env: Record<string, string | undefined> = process.env): EverosOcConfig {
  const baseUrl = normalizeBaseUrl(env.EVEROS_OC_BASE_URL);
  const userId = env.EVEROS_OC_USER_ID?.trim() || undefined;
  const appId = env.EVEROS_OC_APP_ID?.trim() || DEFAULTS.appId;
  const projectId = env.EVEROS_OC_PROJECT_ID?.trim() || DEFAULTS.projectId;
  const autostart = boolFrom(env.EVEROS_OC_AUTOSTART, DEFAULTS.autostart);
  const agentId = env.EVEROS_OC_AGENT_ID?.trim() || DEFAULTS.agentId;
  // Empty/whitespace → unset (falls back to provision's default command), so a
  // blank EVEROS_OC_START_CMD can't silently disable provisioning.
  const startRaw = env.EVEROS_OC_START_CMD?.trim();
  const startTokens = startRaw ? splitCommand(startRaw) : [];
  const startCmd = startTokens.length > 0 ? startTokens : undefined;
  const everosDir = env.EVEROS_OC_EVEROS_DIR?.trim() || undefined;
  return {
    baseUrl,
    appId,
    projectId,
    autostart,
    userId,
    agentId,
    queryN: intFrom(env.EVEROS_OC_QUERY_N, DEFAULTS.queryN),
    queryMaxChars: intFrom(env.EVEROS_OC_QUERY_MAX_CHARS, DEFAULTS.queryMaxChars),
    recallMaxChars: intFrom(env.EVEROS_OC_RECALL_MAX_CHARS, DEFAULTS.recallMaxChars),
    injectOn: injectOnFrom(env.EVEROS_OC_INJECT_ON),
    profileEnabled: boolFrom(env.EVEROS_OC_PROFILE_ENABLED, DEFAULTS.profileEnabled),
    profileBudgetChars: nonNegativeIntFrom(env.EVEROS_OC_PROFILE_BUDGET_CHARS, DEFAULTS.profileBudgetChars),
    profileMaxItems: nonNegativeIntFrom(env.EVEROS_OC_PROFILE_MAX_ITEMS, DEFAULTS.profileMaxItems),
    episodeBudgetChars: nonNegativeIntFrom(env.EVEROS_OC_EPISODE_BUDGET_CHARS, DEFAULTS.episodeBudgetChars),
    agentBudgetChars: nonNegativeIntFrom(env.EVEROS_OC_AGENT_BUDGET_CHARS, DEFAULTS.agentBudgetChars),
    toolsEnabled: boolFrom(env.EVEROS_OC_TOOLS_ENABLED, DEFAULTS.toolsEnabled),
    toolTopK: intFrom(env.EVEROS_OC_TOOL_TOP_K, DEFAULTS.toolTopK),
    startCmd,
    everosDir,
  };
}
