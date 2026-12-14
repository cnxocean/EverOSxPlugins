import assert from "node:assert/strict";
import { test } from "node:test";
import { loadConfig } from "../src/config.js";
import { KNOWLEDGE_SEARCH_TOOL, MEMORY_SEARCH_TOOL } from "../src/constants.js";
import type { EverosClient } from "../src/everos.js";
import type { OpenClawAgentTool, OpenClawPluginApi } from "../src/openclaw-types.js";
import { registerTools } from "../src/tools.js";
import type { SearchRequest, SearchResponse } from "../src/types.js";

const EMPTY: SearchResponse = {
  episodes: [],
  profiles: [],
  agent_cases: [],
  agent_skills: [],
  unprocessed_messages: [],
};

function recorder(): { api: OpenClawPluginApi; tools: OpenClawAgentTool[] } {
  const tools: OpenClawAgentTool[] = [];
  const api = {
    id: "xocean-everos",
    name: "OpenClaw Memory — EverOS (xocean fork)",
    logger: { info() {}, warn() {}, error() {} },
    registerTool(tool: OpenClawAgentTool) {
      tools.push(tool);
    },
  } as unknown as OpenClawPluginApi;
  return { api, tools };
}

function spyClient(searchImpl: (req: SearchRequest) => Promise<SearchResponse>): {
  client: EverosClient;
  searches: SearchRequest[];
} {
  const searches: SearchRequest[] = [];
  const client: EverosClient = {
    async health() {
      return { status: "ok" };
    },
    async add(req) {
      return { message_count: req.messages.length, status: "accumulated" };
    },
    async search(req) {
      searches.push(req);
      return searchImpl(req);
    },
    async flush() {
      return { status: "no_extraction" };
    },
  };
  return { client, searches };
}

test("tools: memory_search renders both tracks and honors scope/top_k", async () => {
  const { client, searches } = spyClient((req) =>
    Promise.resolve(
      "user_id" in req && req.user_id
        ? {
            ...EMPTY,
            episodes: [{ summary: "user fact" }],
            profiles: [
              {
                profile_data: {
                  explicit_info: [
                    {
                      description: "profile fact",
                      category: "使用需求",
                      observed_at: Date.UTC(2026, 11, 10),
                    },
                  ],
                },
              },
            ],
          }
        : { ...EMPTY, agent_cases: [{ task_intent: "intent", approach: "approach" }] },
    ),
  );
  const { api, tools } = recorder();
  registerTools(api, { client, config: loadConfig({}), userId: "kevin", logger: { warn() {} } });
  const tool = tools.find((candidate) => candidate.name === MEMORY_SEARCH_TOOL);
  assert.ok(tool, "memory_search registered");

  const result = await tool.execute(
    "call-1",
    { query: "auth", scope: "both", top_k: 3, include_profile: true },
    undefined,
  );
  const text = result.content[0]?.text ?? "";
  assert.match(text, /user fact/);
  assert.match(text, /profile fact/);
  assert.match(text, /approach/);
  assert.equal(searches.length, 2);
  const userSearch = searches.find((s) => "user_id" in s && s.user_id);
  const agentSearch = searches.find((s) => "agent_id" in s && s.agent_id);
  assert.equal(userSearch?.app_id, "xoceanapp");
  assert.equal(userSearch?.project_id, "xoceandefult");
  assert.equal(userSearch?.top_k, 3);
  assert.equal((userSearch as { include_profile?: boolean } | undefined)?.include_profile, true);
  assert.equal(agentSearch?.app_id, "xoceanapp");
});

test("tools: knowledge_search posts the shared scope and renders hits", async () => {
  const originalFetch = globalThis.fetch;
  let seen: { url: string; body: Record<string, unknown> } | undefined;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    seen = { url: String(input), body };
    return new Response(
      JSON.stringify({
        data: {
          total: 1,
          hits: [
            {
              topic_name: "topic",
              summary: "summary text",
              score: 0.9,
              document: { title: "Doc title" },
            },
          ],
        },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;
  try {
    const { client } = spyClient(() => Promise.resolve(EMPTY));
    const { api, tools } = recorder();
    registerTools(api, { client, config: loadConfig({}), userId: "kevin", logger: { warn() {} } });
    const tool = tools.find((candidate) => candidate.name === KNOWLEDGE_SEARCH_TOOL);
    assert.ok(tool, "knowledge_search registered");
    const result = await tool.execute("call-1", { query: "how", top_k: 3 }, undefined);
    const text = result.content[0]?.text ?? "";
    assert.match(text, /Doc title/);
    assert.match(text, /summary text/);
    assert.ok(seen);
    assert.match(seen.url, /\/api\/v2\/knowledge\/search$/);
    assert.equal(seen.body.app_id, "xoceanapp");
    assert.equal(seen.body.project_id, "xoceandefult");
    assert.equal(seen.body.top_k, 3);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
