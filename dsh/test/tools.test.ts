import assert from 'node:assert/strict'
import test from 'node:test'

import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'

import { resolveConfig } from '../src/config.js'
import type { EverosClient } from '../src/everos-client.js'
import { registerTools } from '../src/tools.js'
import type { SearchRequest } from '../src/types.js'

interface Registered {
  name: string
  execute: (args: unknown, exec: unknown) => Promise<unknown>
}

function host(client: EverosClient): Registered[] {
  const tools: Registered[] = []
  const ctx = {
    tools: {
      register(definition: Registered) {
        tools.push(definition)
        return () => {}
      },
    },
  } as unknown as Context
  registerTools(ctx, {
    client,
    config: resolveConfig(),
    userId: 'xocean',
    logger: { info() {}, warn() {} },
  })
  return tools
}

const session = {
  id: 'session-1',
  header: { cwd: '/home/xocean', agentPreset: 'standard' },
} as unknown as Session

const emptyResponse = {
  episodes: [],
  profiles: [],
  agent_cases: [],
  agent_skills: [],
  unprocessed_messages: [],
}

test('registers both on-demand tools', () => {
  const names = host({ search: async () => emptyResponse } as unknown as EverosClient).map(
    (tool) => tool.name,
  )
  assert.deepEqual(names, ['memory_search', 'knowledge_search'])
})

test('memory_search searches both tracks and renders plain-text hits', async () => {
  const requests: SearchRequest[] = []
  const client = {
    async search(request: SearchRequest) {
      requests.push(request)
      return {
        ...emptyResponse,
        episodes: [
          { id: 'e1', subject: '排班写日历', summary: '17 个班次', episode: '', score: 0.9 },
        ],
      }
    },
  } as unknown as EverosClient
  const tools = host(client)
  const memory = tools.find((tool) => tool.name === 'memory_search')
  assert.ok(memory)

  const result = (await memory.execute({ query: '排班' }, { agent: { session } })) as {
    text: string
  }

  assert.equal(requests.length, 2)
  assert.ok(requests.some((request) => request.user_id === 'xocean'))
  assert.ok(requests.some((request) => request.agent_id === 'dsh-standard'))
  assert.match(result.text, /排班写日历/u)
  assert.doesNotMatch(result.text, /\{"description"/u)
})

test('memory_search rejects an empty query without calling EverOS', async () => {
  let calls = 0
  const tools = host({
    async search() {
      calls++
      return emptyResponse
    },
  } as unknown as EverosClient)
  const memory = tools.find((tool) => tool.name === 'memory_search')
  assert.ok(memory)

  const result = (await memory.execute({ query: '   ' }, {})) as { text: string }
  assert.equal(calls, 0)
  assert.match(result.text, /不能为空/u)
})

test('knowledge_search formats hits from the knowledge route', async () => {
  const original = globalThis.fetch
  const calls: Array<{ url: string; body: unknown }> = []
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), body: JSON.parse(String(init?.body ?? '{}')) })
    return new Response(
      JSON.stringify({
        data: {
          total: 1,
          hits: [
            {
              topic_name: '升级',
              score: 0.81,
              summary: 'everos-upgrade.sh 默认只读',
              document: { title: 'EverOS 升级脚本' },
            },
          ],
        },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )
  }) as typeof fetch

  try {
    const tools = host({ search: async () => emptyResponse } as unknown as EverosClient)
    const knowledge = tools.find((tool) => tool.name === 'knowledge_search')
    assert.ok(knowledge)
    const result = (await knowledge.execute({ query: '升级脚本' }, {})) as { text: string }

    assert.equal(calls.length, 1)
    assert.match(calls[0]?.url ?? '', /\/api\/v2\/knowledge\/search$/u)
    assert.match(result.text, /EverOS 升级脚本/u)
    assert.match(result.text, /0\.81/u)
  } finally {
    globalThis.fetch = original
  }
})
