/**
 * EverOS long-term memory for DeepSeek Harness — xocean fork.
 *
 * Differs from the upstream plugin in three ways: the injected block is built
 * from dated plain text under per-section budgets instead of a JSON blob, the
 * injection runs once per session and again after each compaction instead of on
 * every turn, and the model can pull memory or knowledge on demand through the
 * registered tools.
 */

import type { Context } from '@deepseek-ai/cordis'
import type { PreStepDecision } from '@deepseek-ai/dsh-agent'
import type { Session } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-tools'

import { Config, type Config as PluginConfig, resolveConfig } from './config.js'
import { createEverosClient } from './everos-client.js'
import { resolveUserId } from './identity.js'
import { MemoryRuntime } from './memory-runtime.js'
import { type ProvisionResult, provision } from './provision.js'
import { PLUGIN_NAME, recallMessage } from './recall.js'
import { registerTools } from './tools.js'
import type { PluginLogger } from './types.js'

export const name = PLUGIN_NAME
export const inject = ['agents', 'tools']
export { Config }
export type { PluginConfig as EverosMemoryConfig }

function sessionKey(session: Session): string {
  return String(session.id)
}

export function apply(ctx: Context, input: PluginConfig): void {
  const config = resolveConfig(input)
  const logger: PluginLogger = {
    info: (message) => ctx.logger.info(message),
    warn: (message) => ctx.logger.warn(message),
    error: (message) => ctx.logger.error(message),
  }
  const userId = resolveUserId(config.userId)
  const client = createEverosClient({
    baseUrl: config.baseUrl,
    apiVersion: config.apiVersion,
  })
  const runtime = new MemoryRuntime({ client, config, userId, logger })

  // A session recalls once at its first step, then again only after a compaction
  // replaces the earlier turns with a summary that no longer carries the block.
  const injected = new Set<string>()
  const pendingAfterCompaction = new Set<string>()

  ctx.on('session/event', (session, event) => {
    // Compared as a string: the installed @deepseek-ai/dsh-session typings predate
    // the compaction events, while the running host emits them.
    if (String(event?.type ?? '') !== 'compaction/end') return
    pendingAfterCompaction.add(sessionKey(session))
  })

  ctx.on(
    'agent/pre-step',
    async ({ agent, signal, step }, next): Promise<PreStepDecision> => {
      const decision = await next()
      if (decision.kind === 'reject' || signal.aborted || step !== 1) return decision
      runtime.noteActivity(agent.session)

      const key = sessionKey(agent.session)
      const firstStep = !injected.has(key)
      const compacted = pendingAfterCompaction.has(key)
      const everyTurn = config.injectOn === 'every-turn'
      if (!firstStep && !compacted && !everyTurn) return decision

      try {
        await runtime.flushBeforeRecall(agent.session)
      } catch (error) {
        logger.warn(`xocean-everos: session-switch flush failed open: ${String(error)}`)
      }
      try {
        const recalled = await recallMessage({
          client,
          config,
          userId,
          session: agent.session,
          messages: decision.messages,
          signal,
          logger,
        })
        injected.add(key)
        pendingAfterCompaction.delete(key)
        if (!recalled) return decision
        return { kind: 'enter', messages: [...decision.messages, recalled] }
      } catch (error) {
        logger.warn(`xocean-everos: recall failed open: ${String(error)}`)
        return decision
      }
    },
    { prepend: true },
  )

  ctx.on('agent/turn-stopping', async ({ agent }): Promise<void> => {
    try {
      await runtime.capture(agent.session)
    } catch (error) {
      logger.warn(`xocean-everos: capture failed open: ${String(error)}`)
    }
  })

  ctx.on('session/disposed', (session) => {
    const key = sessionKey(session)
    injected.delete(key)
    pendingAfterCompaction.delete(key)
    runtime.track(runtime.seal(session), 'session seal')
  })

  if (config.toolsEnabled) {
    try {
      registerTools(ctx, { client, config, userId, logger })
    } catch (error) {
      logger.warn(`xocean-everos: tool registration failed: ${String(error)}`)
    }
  }

  let stopping = false
  let inFlightStop: (() => void) | undefined
  const provisioned: Promise<ProvisionResult | undefined> = config.autoStart
    ? provision({
        baseUrl: config.baseUrl,
        apiVersion: config.apiVersion,
        startCommand: config.startCommand,
        cwd: config.everosDir,
        readinessTimeoutMs: config.readinessTimeoutMs,
        readinessIntervalMs: config.readinessIntervalMs,
        logger,
        client,
        onStop: (stop) => {
          inFlightStop = stop
          if (stopping) stop()
        },
      }).catch((error: unknown) => {
        logger.warn(`xocean-everos: provisioning failed open: ${String(error)}`)
        return undefined
      })
    : Promise.resolve(undefined)

  ctx.effect(
    () => async () => {
      await runtime.dispose()
      stopping = true
      const result = await provisioned
      const stop = result?.stop ?? inFlightStop
      stop?.()
    },
    'xocean-everos: drain capture and stop owned EverOS process',
  )

  logger.info(`xocean-everos: active at ${config.baseUrl}, api=${config.apiVersion}`)
}
