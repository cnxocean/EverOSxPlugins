/**
 * Model-callable EverOS tools.
 *
 * The injected block is deliberately small; these tools are the pull path for
 * everything it leaves out. `memory_search` reads conversation memory (user and
 * agent tracks); `knowledge_search` reads the separate local knowledge corpus.
 */

import { Type } from "typebox";

import type { EverosOcConfig } from "./config.js";
import { KNOWLEDGE_SEARCH_TOOL, MEMORY_SEARCH_TOOL } from "./constants.js";
import type { EverosClient } from "./everos.js";
import type { OpenClawPluginApi, OpenClawToolResult } from "./openclaw-types.js";
import { caseText, episodeText, itemSection, profileSection, skillText } from "./render.js";
import type { SearchRequest, SearchResponse } from "./types.js";

const KNOWLEDGE_PATH = "/api/v2/knowledge/search";
const KNOWLEDGE_TIMEOUT_MS = 15_000;
const TOOL_SEARCH_TIMEOUT_MS = 15_000;

const EPISODE_CLIP_CHARS = 320;
const AGENT_CLIP_CHARS = 240;
const PROFILE_CLIP_ITEMS = 30;

type Scope = "both" | "user" | "agent";

interface KnowledgeHit {
  topic_id?: string;
  topic_name?: string;
  topic_path?: string;
  score?: number;
  summary?: string;
  content?: string;
  document?: { doc_id?: string; title?: string } | null;
}

interface ToolDeps {
  client: EverosClient;
  config: EverosOcConfig;
  userId: string | undefined;
  logger: { info?(msg: string): void; warn(msg: string): void };
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : undefined;
}

function textValue(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function textResult(text: string): OpenClawToolResult {
  return { content: [{ type: "text", text }], details: { text } };
}

function renderResponse(label: string, response: SearchResponse, includeProfile: boolean): string {
  const episodes = Array.isArray(response.episodes) ? response.episodes : [];
  const profiles = Array.isArray(response.profiles) ? response.profiles : [];
  const cases = Array.isArray(response.agent_cases) ? response.agent_cases : [];
  const skills = Array.isArray(response.agent_skills) ? response.agent_skills : [];
  const parts: string[] = [`${label}: ${episodes.length} episode(s)`];

  if (includeProfile) {
    for (const profile of profiles) {
      const section = profileSection(profile, {
        budgetChars: 3_000,
        maxItems: PROFILE_CLIP_ITEMS,
      });
      if (section.lines.length > 0) parts.push(section.lines.join("\n"));
    }
  }

  const episodeSection = itemSection(
    "Relevant past episodes",
    episodes,
    { budgetChars: 4_000, clipChars: EPISODE_CLIP_CHARS },
    episodeText,
  );
  if (episodeSection.lines.length > 0) parts.push(episodeSection.lines.join("\n"));
  if (episodeSection.omitted > 0) parts.push(`(${episodeSection.omitted} more episode(s) omitted)`);

  const caseSection = itemSection(
    "Relevant cases",
    cases,
    { budgetChars: 1_500, clipChars: AGENT_CLIP_CHARS },
    caseText,
  );
  if (caseSection.lines.length > 0) parts.push(caseSection.lines.join("\n"));

  const skillSection = itemSection(
    "Relevant skills",
    skills,
    { budgetChars: 1_500, clipChars: AGENT_CLIP_CHARS },
    skillText,
  );
  if (skillSection.lines.length > 0) parts.push(skillSection.lines.join("\n"));

  return parts.join("\n");
}

async function knowledgeSearch(
  deps: ToolDeps,
  query: string,
  limit: number,
  includeContent: boolean,
  signal: AbortSignal | undefined,
): Promise<string> {
  const timeout = AbortSignal.timeout(KNOWLEDGE_TIMEOUT_MS);
  const combined = signal ? AbortSignal.any([timeout, signal]) : timeout;
  let response: Response;
  try {
    response = await fetch(`${deps.config.baseUrl}${KNOWLEDGE_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        query,
        top_k: limit,
        include_content: includeContent,
        app_id: deps.config.appId,
        project_id: deps.config.projectId,
      }),
      signal: combined,
    });
  } catch (error) {
    return `Knowledge base unavailable: ${error instanceof Error ? error.message : String(error)}`;
  }
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    return `Knowledge search failed with HTTP ${response.status}${detail ? `: ${detail.slice(0, 200)}` : ""}`;
  }
  const payload = (await response.json().catch(() => undefined)) as
    | { data?: { total?: number; hits?: KnowledgeHit[] } }
    | undefined;
  const data = payload?.data ?? {};
  const hits = Array.isArray(data.hits) ? data.hits : [];
  if (hits.length === 0) return "No knowledge hits.";
  const lines = hits.map((hit, index) => {
    const title = hit.document?.title ?? "(untitled)";
    const topic = hit.topic_name ?? "";
    const score = typeof hit.score === "number" ? hit.score.toFixed(2) : "?";
    const summary = hit.summary ? `\n   ${hit.summary}` : "";
    const body = includeContent && hit.content ? `\n   ${hit.content.slice(0, 800)}` : "";
    return `${index + 1}. [${score}] ${title}${topic ? ` · ${topic}` : ""}${summary}${body}`;
  });
  return `Knowledge hits ${data.total ?? hits.length}:\n${lines.join("\n")}`;
}

/** Register the on-demand tools. Registration failures are contained by the caller. */
export function registerTools(api: OpenClawPluginApi, deps: ToolDeps): void {
  const defaultTopK = deps.config.toolTopK;
  const callOptions = { timeoutMs: TOOL_SEARCH_TIMEOUT_MS };

  api.registerTool(
    {
      name: MEMORY_SEARCH_TOOL,
      label: "Memory search (EverOS)",
      description:
        "Search EverOS long-term conversation memory (what the user or this agent said in earlier sessions). " +
        "Use it when the current context lacks a fact from a previous session, or after a compaction. " +
        "It reads both the user track and the agent track by default.",
      parameters: Type.Object(
        {
          query: Type.String({
            description: "What to look for; include names, paths and error codes when known.",
          }),
          scope: Type.Optional(Type.String({ description: "Which track: 'both' (default), 'user', or 'agent'." })),
          top_k: Type.Optional(Type.Number({ description: `Results per track, 1-20. Defaults to ${defaultTopK}.` })),
          include_profile: Type.Optional(
            Type.Boolean({ description: "Include the stored developer profile. Defaults to false." }),
          ),
        },
        { additionalProperties: false },
      ),
      async execute(_toolCallId, rawParams, signal) {
        const params = asRecord(rawParams) ?? {};
        const query = textValue(params.query);
        if (!query) return textResult("query is required.");
        const scope: Scope = params.scope === "user" || params.scope === "agent" ? params.scope : "both";
        const rawLimit = Number(params.top_k);
        const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 1), 20) : defaultTopK;
        const includeProfile = params.include_profile === true;
        const projectId = deps.config.projectId;
        const common = {
          app_id: deps.config.appId,
          project_id: projectId,
          query,
          top_k: limit,
        };
        const opts = { ...callOptions, signal };
        const userP: Promise<SearchResponse | undefined> =
          scope === "agent" || !deps.userId
            ? Promise.resolve(undefined)
            : deps.client
                .search({ ...common, user_id: deps.userId, include_profile: includeProfile } as SearchRequest, opts)
                .catch((error: unknown) => {
                  deps.logger.warn(`[everos] tool user search failed: ${String(error)}`);
                  return undefined;
                });
        const agentP: Promise<SearchResponse | undefined> =
          scope === "user"
            ? Promise.resolve(undefined)
            : deps.client
                .search({ ...common, agent_id: deps.config.agentId } as SearchRequest, opts)
                .catch((error: unknown) => {
                  deps.logger.warn(`[everos] tool agent search failed: ${String(error)}`);
                  return undefined;
                });
        const [user, agent] = await Promise.all([userP, agentP]);
        const parts: string[] = [];
        if (user) parts.push(renderResponse("User memory", user, includeProfile));
        if (agent) parts.push(renderResponse("Agent memory", agent, false));
        return textResult(parts.join("\n\n") || "No memory results.");
      },
    },
    {
      names: [MEMORY_SEARCH_TOOL],
      workspaceAccess: "execute",
      promptGuidance:
        "## EverOS memory\n" +
        "Automatic memory injection at session start is deliberately small. Use `memory_search` " +
        "when the current context lacks a fact from earlier sessions, after a compaction, or to " +
        "look up something the injected block trimmed.",
    },
  );

  api.registerTool(
    {
      name: KNOWLEDGE_SEARCH_TOOL,
      label: "Knowledge search (EverOS)",
      description:
        "Search the local EverOS knowledge base (manuals, project notes, distilled lessons). " +
        "Use it for how-to, process, configuration or project-convention questions; " +
        "conversation memory is served by memory_search instead.",
      parameters: Type.Object(
        {
          query: Type.String({
            description: "Search question or keywords; include commands, service names or error codes.",
          }),
          top_k: Type.Optional(Type.Number({ description: `Number of hits, 1-10. Defaults to ${defaultTopK}.` })),
          include_content: Type.Optional(
            Type.Boolean({ description: "Return a body excerpt for each hit. Defaults to false." }),
          ),
        },
        { additionalProperties: false },
      ),
      async execute(_toolCallId, rawParams, signal) {
        const params = asRecord(rawParams) ?? {};
        const query = textValue(params.query);
        if (!query) return textResult("query is required.");
        const rawLimit = Number(params.top_k);
        const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 1), 10) : defaultTopK;
        return textResult(
          await knowledgeSearch(deps, query, limit, params.include_content === true, signal).catch(
            (error: unknown) => `Knowledge search failed: ${String(error)}`,
          ),
        );
      },
    },
    {
      names: [KNOWLEDGE_SEARCH_TOOL],
      workspaceAccess: "execute",
      promptGuidance:
        "## EverOS knowledge\n" +
        "Use `knowledge_search` for how-to, process, configuration or project-convention questions " +
        "stored in the local EverOS knowledge base; use `memory_search` for conversation memory.",
    },
  );
}
