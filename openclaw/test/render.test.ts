import assert from "node:assert/strict";
import { test } from "node:test";
import { renderMemory } from "../src/render.js";
import type { SearchResponse } from "../src/types.js";

const EMPTY: SearchResponse = {
  episodes: [],
  profiles: [],
  agent_cases: [],
  agent_skills: [],
  unprocessed_messages: [],
};

test("renderMemory: profile facts become dated plain text without evidence JSON", () => {
  const profile = {
    profile_data: {
      summary: "fallback summary",
      explicit_info: [
        {
          description: "最近的偏好",
          category: "使用需求",
          evidence: "SECRET_EVIDENCE_SHOULD_NOT_BE_INJECTED",
          observed_at: Date.UTC(2026, 11, 10),
        },
        {
          description: "旧的偏好",
          category: "模型配置",
          evidence: "SECRET_EVIDENCE_SHOULD_NOT_BE_INJECTED",
          observed_at: Date.UTC(2026, 10, 1),
        },
      ],
    },
  };
  const out = renderMemory({ ...EMPTY, profiles: [profile] }, EMPTY)!;
  assert.match(out, /\b2026-12-10 最近的偏好/);
  assert.match(out, /\b2026-11-01 旧的偏好/);
  assert.match(out, /\[使用需求\]/);
  assert.match(out, /\[模型配置\]/);
  assert.ok(out.indexOf("最近的偏好") < out.indexOf("旧的偏好"));
  assert.ok(!out.includes("SECRET_EVIDENCE"));
  assert.ok(!out.includes("profile_data"));
});

test("renderMemory: honors the hard ceiling and keeps episodes visible", () => {
  const long = "x".repeat(80);
  const profile = {
    profile_data: {
      explicit_info: Array.from({ length: 50 }, (_, i) => ({
        description: `${long}${i}`,
        category: "c",
        evidence: "SECRET_EVIDENCE",
        observed_at: Date.UTC(2026, 11, 10) - i * 86_400_000,
      })),
    },
  };
  const episodes = Array.from({ length: 5 }, (_, i) => ({
    summary: `episode-${i} ${"e".repeat(200)}`,
  }));
  const cases = Array.from({ length: 5 }, (_, i) => ({
    task_intent: `intent-${i}`,
    approach: "a".repeat(500),
    key_insight: "insight",
  }));
  const skills = Array.from({ length: 5 }, (_, i) => ({
    name: `skill-${i}`,
    description: "desc",
    content: "s".repeat(500),
  }));

  const out = renderMemory(
    { ...EMPTY, profiles: [profile], episodes },
    { ...EMPTY, agent_cases: cases, agent_skills: skills },
    { maxChars: 4_000 },
  )!;
  assert.ok(out.length <= 4_000, `block length ${out.length}`);
  assert.match(out, /Relevant past episodes:/);
  assert.match(out, /episode-0/);
  assert.ok(!out.includes("SECRET_EVIDENCE"));
  assert.match(out, /记忆已按预算裁剪/);
});

test("renderMemory: a tiny ceiling is still respected", () => {
  const out = renderMemory({ ...EMPTY, episodes: [{ summary: "z".repeat(10_000) }] }, EMPTY, { maxChars: 500 })!;
  assert.ok(out.length <= 500, `block length ${out.length}`);
});

test("renderMemory: profile can be disabled", () => {
  const out = renderMemory(
    { ...EMPTY, profiles: [{ profile_data: { summary: "do-not-show" } }], episodes: [{ summary: "ep" }] },
    EMPTY,
    { profileEnabled: false },
  )!;
  assert.ok(!out.includes("do-not-show"));
  assert.match(out, /ep/);
});
