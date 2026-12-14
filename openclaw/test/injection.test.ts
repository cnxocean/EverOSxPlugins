import assert from "node:assert/strict";
import { test } from "node:test";
import type { EverosClient } from "../src/everos.js";
import { createHandlers, type HandlerDeps, projectIdFrom } from "../src/handlers.js";
import type { PluginHookAgentContext } from "../src/openclaw-types.js";
import type { AddRequest, FlushRequest, SearchRequest, SearchResponse } from "../src/types.js";

const EMPTY: SearchResponse = {
  episodes: [],
  profiles: [],
  agent_cases: [],
  agent_skills: [],
  unprocessed_messages: [],
};

interface Spy {
  client: EverosClient;
  adds: AddRequest[];
  flushes: FlushRequest[];
  searches: SearchRequest[];
}

function spyClient(searchImpl?: (req: SearchRequest) => Promise<SearchResponse>): Spy {
  const adds: AddRequest[] = [];
  const flushes: FlushRequest[] = [];
  const searches: SearchRequest[] = [];
  const client: EverosClient = {
    async health() {
      return { status: "ok" };
    },
    async add(req) {
      adds.push(req);
      return { message_count: req.messages.length, status: "accumulated" };
    },
    async search(req) {
      searches.push(req);
      return searchImpl ? searchImpl(req) : EMPTY;
    },
    async flush(req) {
      flushes.push(req);
      return { status: "no_extraction" };
    },
  };
  return { client, adds, flushes, searches };
}

const baseDeps = (client: EverosClient, over: Partial<HandlerDeps> = {}): HandlerDeps => ({
  client,
  userId: "kevin",
  agentId: "openclaw",
  appId: "xoceanapp",
  conversationAccessGranted: true,
  queryN: 1,
  queryMaxChars: 500,
  ...over,
});

const ctx = (over: Partial<PluginHookAgentContext> = {}): PluginHookAgentContext => ({
  sessionId: "sess-1",
  workspaceDir: "/Users/kevin/EverOS",
  ...over,
});

const ep = (summary: string): SearchResponse => ({
  ...EMPTY,
  episodes: [{ summary }],
});

test("recall: injects once per session, then again after after_compaction", async () => {
  const spy = spyClient(() => Promise.resolve(ep("auth memory")));
  const h = createHandlers(baseDeps(spy.client));

  const first = await h.recall({ prompt: "q1", messages: [] }, ctx({ sessionId: "A" }));
  assert.ok(first?.prependContext);
  const second = await h.recall({ prompt: "q2", messages: [] }, ctx({ sessionId: "A" }));
  assert.equal(second, undefined);
  assert.equal(spy.searches.length, 2);

  await h.afterCompaction({ messageCount: 3, compactedCount: 2 }, ctx({ sessionId: "A" }));
  const third = await h.recall({ prompt: "q3", messages: [] }, ctx({ sessionId: "A" }));
  assert.ok(third?.prependContext);
  assert.equal(spy.searches.length, 4);
});

test("recall: injectOn=every-turn restores per-turn injection", async () => {
  const spy = spyClient(() => Promise.resolve(ep("memory")));
  const h = createHandlers(baseDeps(spy.client, { injectOn: "every-turn" }));
  const first = await h.recall({ prompt: "q1", messages: [] }, ctx({ sessionId: "A" }));
  const second = await h.recall({ prompt: "q2", messages: [] }, ctx({ sessionId: "A" }));
  assert.ok(first?.prependContext);
  assert.ok(second?.prependContext);
  assert.equal(spy.searches.length, 4);
});

test("recall: session_start clears the per-session marker", async () => {
  const spy = spyClient(() => Promise.resolve(ep("memory")));
  const h = createHandlers(baseDeps(spy.client));
  assert.ok((await h.recall({ prompt: "q1", messages: [] }, ctx({ sessionId: "A" })))?.prependContext);
  h.sessionStart({ sessionId: "A" }, { sessionId: "A" });
  assert.ok((await h.recall({ prompt: "q2", messages: [] }, ctx({ sessionId: "A" })))?.prependContext);
  assert.equal(spy.searches.length, 4);
});

test("recall: a total search failure is retried on the next turn", async () => {
  let fail = true;
  const spy = spyClient(() => (fail ? Promise.reject(new Error("everos down")) : Promise.resolve(ep("recovered"))));
  const h = createHandlers(baseDeps(spy.client));

  const first = await h.recall({ prompt: "q1", messages: [] }, ctx({ sessionId: "A" }));
  assert.equal(first, undefined);
  fail = false;
  const second = await h.recall({ prompt: "q2", messages: [] }, ctx({ sessionId: "A" }));
  assert.match(second?.prependContext ?? "", /recovered/);
  assert.equal(spy.searches.length, 4);
});

test("capture: watermark skips messages already posted to EverOS", async () => {
  const spy = spyClient();
  const h = createHandlers(baseDeps(spy.client));
  const now = Date.now();
  const first = { role: "user", content: "first", timestamp: now - 1_000 };
  await h.capture({ messages: [first], success: true }, ctx({ sessionId: "W" }));
  assert.equal(spy.adds.length, 1);

  await h.capture({ messages: [first], success: true }, ctx({ sessionId: "W" }));
  assert.equal(spy.adds.length, 1); // duplicate turn ignored

  await h.capture(
    {
      messages: [{ role: "user", content: "second", timestamp: now + 1_000 }],
      success: true,
    },
    ctx({ sessionId: "W" }),
  );
  assert.equal(spy.adds.length, 2);
  assert.equal(spy.adds[1]!.messages[0]!.content, "second");
});

test("capture: heartbeat / cron / subagent turns are not ingested", async () => {
  const spy = spyClient();
  const h = createHandlers(baseDeps(spy.client));
  await h.capture(
    { messages: [{ role: "user", content: "tick" }], success: true },
    ctx({ sessionId: "H", sessionKey: "main:heartbeat" }),
  );
  assert.equal(spy.adds.length, 0);
});

test("projectIdFrom: a configured project id wins over the workspace name", () => {
  assert.equal(projectIdFrom({ workspaceDir: "/x/Repo" }, "xoceandefult"), "xoceandefult");
  assert.equal(projectIdFrom({ workspaceDir: "/x/Repo" }, "   "), "Repo");
});
