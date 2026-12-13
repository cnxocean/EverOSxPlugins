/**
 * Model-callable EverOS tools.
 *
 * The plugin's automatic injection is deliberately small; these tools are the
 * pull path for everything it leaves out. `memory_search` reads conversation
 * memory (user and agent tracks), `knowledge_search` reads the separate
 * knowledge corpus (manuals, project notes, distilled lessons).
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-tools'

import type { ResolvedConfig } from './config.js'
import type { EverosClient } from './everos-client.js'
import { agentIdOf, projectIdOf } from './identity.js'
import { caseText, episodeText, itemSection, profileSection, skillText } from './recall.js'
import type { PluginLogger, SearchMethod, SearchResponse } from './types.js'

const KNOWLEDGE_PATH = '/api/v2/knowledge/search'
const KNOWLEDGE_TIMEOUT_MS = 15_000
const EPISODE_CLIP_CHARS = 320
const AGENT_CLIP_CHARS = 240
const PROFILE_CLIP_ITEMS = 30

type Scope = 'both' | 'user' | 'agent'

interface ToolExecLike {
  signal?: AbortSignal
  agent?: { session?: Session }
}

interface KnowledgeHit {
  topic_id?: string
  topic_name?: string
  topic_path?: string
  score?: number
  summary?: string
  content?: string
  document?: { doc_id?: string; title?: string } | null
}

interface ToolDeps {
  client: EverosClient
  config: ResolvedConfig
  userId: string
  logger: PluginLogger
}

function textValue(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function renderResponse(label: string, response: SearchResponse, includeProfile: boolean): string {
  const parts: string[] = [`${label}：命中 ${response.episodes.length} 条 episode`]
  if (includeProfile) {
    for (const profile of response.profiles) {
      const section = profileSection(profile, {
        budgetChars: 3_000,
        maxItems: PROFILE_CLIP_ITEMS,
      })
      if (section.lines.length > 0) parts.push(section.lines.join('\n'))
    }
  }
  const episodes = itemSection(
    '相关历史片段',
    response.episodes,
    { budgetChars: 4_000, clipChars: EPISODE_CLIP_CHARS },
    episodeText,
  )
  if (episodes.lines.length > 0) parts.push(episodes.lines.join('\n'))
  if (episodes.omitted > 0) parts.push(`（另有 ${episodes.omitted} 条未显示）`)

  const cases = itemSection(
    '相关案例',
    response.agent_cases,
    { budgetChars: 1_500, clipChars: AGENT_CLIP_CHARS },
    caseText,
  )
  if (cases.lines.length > 0) parts.push(cases.lines.join('\n'))

  const skills = itemSection(
    '相关技能',
    response.agent_skills,
    { budgetChars: 1_500, clipChars: AGENT_CLIP_CHARS },
    skillText,
  )
  if (skills.lines.length > 0) parts.push(skills.lines.join('\n'))

  return parts.join('\n')
}

async function knowledgeSearch(
  deps: ToolDeps,
  query: string,
  limit: number,
  includeContent: boolean,
  signal: AbortSignal | undefined,
): Promise<string> {
  const timeout = AbortSignal.timeout(KNOWLEDGE_TIMEOUT_MS)
  const combined = signal ? AbortSignal.any([timeout, signal]) : timeout
  let response: Response
  try {
    response = await fetch(`${deps.config.baseUrl}${KNOWLEDGE_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        query,
        method: deps.config.recallMethod,
        top_k: limit,
        include_content: includeContent,
        app_id: deps.config.appId,
        project_id: deps.config.projectId,
      }),
      signal: combined,
    })
  } catch (error) {
    return `知识库不可用：${String(error)}`
  }
  if (!response.ok) {
    const detail = await response.text().catch(() => '')
    return `知识库返回 HTTP ${response.status}${detail ? `：${detail.slice(0, 200)}` : ''}`
  }
  const payload = (await response.json().catch(() => undefined)) as
    | { data?: { total?: number; hits?: KnowledgeHit[] } }
    | undefined
  const data = payload?.data ?? {}
  const hits = Array.isArray(data.hits) ? data.hits : []
  if (hits.length === 0) return '知识库无命中。'
  const lines = hits.map((hit, index) => {
    const title = hit.document?.title ?? '(无标题)'
    const topic = hit.topic_name ?? ''
    const score = typeof hit.score === 'number' ? hit.score.toFixed(2) : '?'
    const summary = hit.summary ? `\n   ${hit.summary}` : ''
    const body = includeContent && hit.content ? `\n   ${hit.content.slice(0, 800)}` : ''
    return `${index + 1}. [${score}] ${title}${topic ? ` · ${topic}` : ''}${summary}${body}`
  })
  return `知识库命中 ${data.total ?? hits.length} 条：\n${lines.join('\n')}`
}

/** Register the on-demand tools. Registration failures are contained by the caller. */
export function registerTools(ctx: Context, deps: ToolDeps): void {
  const { config, client, userId, logger } = deps
  const defaultTopK = config.toolTopK

  ctx.tools.register({
    name: 'memory_search',
    description:
      'Search EverOS long-term conversation memory (what the user or this agent said in earlier sessions). ' +
      'Use it when the current context lacks a fact from previous sessions, or after a compaction. ' +
      'It reads both the user track and the agent track by default.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'What to look for; include names, paths and error codes when known.',
        },
        scope: {
          type: 'string',
          enum: ['both', 'user', 'agent'],
          description: "Which track to search. Defaults to 'both'.",
        },
        top_k: {
          type: 'number',
          description: `Results per track, 1-20. Defaults to ${defaultTopK}.`,
        },
        include_profile: {
          type: 'boolean',
          description: 'Include the stored developer profile. Defaults to false.',
        },
      },
      required: ['query'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: { text: { type: 'string' } },
        required: ['text'],
        additionalProperties: false,
      },
      render: (_args, value) => [{ type: 'text', text: String((value as { text: string }).text) }],
    },
    async execute(args, exec): Promise<unknown> {
      const input = (args ?? {}) as Record<string, unknown>
      const query = textValue(input.query)
      if (!query) return { text: 'query 不能为空。' }
      const rawLimit = Number(input.top_k)
      const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 20) : defaultTopK
      const scope: Scope =
        input.scope === 'user' || input.scope === 'agent'
          ? (input.scope as Scope)
          : ('both' as Scope)
      const includeProfile = input.include_profile === true
      const run = exec as ToolExecLike
      const session = run.agent?.session
      const projectId = session ? projectIdOf(session, config.projectId) : config.projectId
      const agentId = session ? agentIdOf(session, config.agentId) : config.agentId
      const callOptions = { signal: run.signal, timeoutMs: config.recallTimeoutMs }
      const common = {
        app_id: config.appId,
        project_id: projectId,
        query,
        method: config.recallMethod as SearchMethod,
        top_k: limit,
      }

      try {
        const [userTrack, agentTrack] = await Promise.all([
          scope === 'agent'
            ? Promise.resolve(undefined)
            : client
                .search(
                  { ...common, user_id: userId, include_profile: includeProfile },
                  callOptions,
                )
                .catch((error: unknown) => {
                  logger.warn(`xocean-everos: tool user search failed: ${String(error)}`)
                  return undefined
                }),
          scope === 'user'
            ? Promise.resolve(undefined)
            : client
                .search(
                  { ...common, agent_id: agentId ?? 'dsh', include_profile: false },
                  callOptions,
                )
                .catch((error: unknown) => {
                  logger.warn(`xocean-everos: tool agent search failed: ${String(error)}`)
                  return undefined
                }),
        ])
        const parts: string[] = []
        if (userTrack) parts.push(renderResponse('用户记忆', userTrack, includeProfile))
        if (agentTrack) parts.push(renderResponse('Agent 记忆', agentTrack, false))
        return { text: parts.filter(Boolean).join('\n\n') || '没有命中任何记忆。' }
      } catch (error) {
        return { text: `记忆检索失败：${String(error)}` }
      }
    },
  })

  ctx.tools.register({
    name: 'knowledge_search',
    description:
      'Search the local EverOS knowledge base (manuals, project notes, distilled lessons). ' +
      'Use it for how-to, process, configuration or project-convention questions; ' +
      'conversation memory is served by memory_search instead.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description:
            'Search question or keywords; include commands, service names or error codes.',
        },
        top_k: {
          type: 'number',
          description: `Number of hits, 1-10. Defaults to ${defaultTopK}.`,
        },
        include_content: {
          type: 'boolean',
          description: 'Return a body excerpt for each hit. Defaults to false.',
        },
      },
      required: ['query'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: { text: { type: 'string' } },
        required: ['text'],
        additionalProperties: false,
      },
      render: (_args, value) => [{ type: 'text', text: String((value as { text: string }).text) }],
    },
    async execute(args, exec): Promise<unknown> {
      const input = (args ?? {}) as Record<string, unknown>
      const query = textValue(input.query)
      if (!query) return { text: 'query 不能为空。' }
      const rawLimit = Number(input.top_k)
      const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 10) : defaultTopK
      const run = exec as ToolExecLike
      try {
        return {
          text: await knowledgeSearch(
            deps,
            query,
            limit,
            input.include_content === true,
            run.signal,
          ),
        }
      } catch (error) {
        return { text: `知识库检索失败：${String(error)}` }
      }
    },
  })
}
