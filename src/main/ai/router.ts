import type { Provider, Settings } from '../../shared/contracts'
import {
  ProviderError,
  providerName,
  type AIClient,
  type Message,
  type Reply,
  type ToolSpec,
} from './client'

export function quotaDay(provider: Provider, now = Date.now()) {
  const zone = provider === 'gemini' ? 'America/Los_Angeles' : 'UTC'
  const localDate = (time: number) =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).format(time)
  const today = localDate(now)
  const midnight = Date.parse(today + 'T00:00:00Z')
  let start = midnight
  let reset = midnight + 86400000
  if (provider === 'gemini') {
    const deltas = [7, 8].map((hours) => hours * 3600000)
    start +=
      deltas.find(
        (delta) => localDate(midnight + delta) === today && localDate(midnight + delta - 1) !== today,
      ) ?? 0
    const next = reset
    reset +=
      deltas.find(
        (delta) => localDate(next + delta) !== today && localDate(next + delta - 1) === today,
      ) ?? 0
  }
  return { day: Math.floor(Date.parse(today + 'T00:00:00Z') / 86400000), start, reset }
}

export class Router {
  private readonly blocked = new Map<Provider, number>()

  constructor(
    private readonly client: Pick<AIClient, 'chat'>,
    private readonly onRequest: (provider: Provider, model: string) => void,
    private readonly now = Date.now,
  ) {}

  cooldown(provider: Provider) {
    const until = this.blocked.get(provider)
    return until && until > this.now() ? until : undefined
  }

  async chat(
    settings: Settings,
    messages: Message[],
    tools: ToolSpec[],
    signal: AbortSignal,
    onText?: (text: string, provider: Provider) => void,
  ): Promise<Reply> {
    const second: Provider = settings.provider === 'gemini' ? 'openrouter' : 'gemini'
    const reasons: string[] = []
    for (const provider of [settings.provider, second] as const) {
      if (this.cooldown(provider)) {
        reasons.push(
          providerName(provider) +
            ' resumes at ' +
            new Date(this.cooldown(provider)!).toLocaleTimeString() +
            '.',
        )
        continue
      }
      const models =
        provider === 'gemini'
          ? [settings.geminiModel, settings.geminiFallback]
          : [settings.openrouterModel, settings.openrouterFallback]
      let quota = 0
      for (const model of new Set(models.filter(Boolean))) {
        signal.throwIfAborted()
        try {
          this.onRequest(provider, model)
          const safe = messages.map((message) => {
            if (message.role !== 'assistant' || !message.tool_calls) return message
            return {
              ...message,
              tool_calls: message.tool_calls.map((call) => {
                if (call.type !== 'function') return call
                const native = call as typeof call & { extra_content?: unknown; originModel?: string }
                return {
                  id: call.id,
                  type: call.type,
                  function: call.function,
                  ...(native.originModel === model && native.extra_content
                    ? { extra_content: native.extra_content }
                    : {}),
                }
              }),
            }
          })
          const result = await this.client.chat(provider, model, safe, tools, signal, onText)
          if (quota) this.blocked.set(provider, quota)
          return result
        } catch (error) {
          signal.throwIfAborted()
          if (!(error instanceof ProviderError)) throw error
          reasons.push(error.message)
          if (error.status === 401 || error.status === 403) break
          if (error.status === 429 || error.status === 402) {
            const now = this.now()
            quota = Math.max(
              quota,
              error.daily ? quotaDay(provider, now).reset : now + Math.max(60000, error.retryMs),
            )
            if (error.retryMs) break
            continue
          }
          if (error.status < 500 && error.status !== 404 && error.status !== 408) throw error
        }
      }
      if (quota) {
        this.blocked.set(provider, quota)
        reasons.push(
          providerName(provider) + ' resumes at ' + new Date(quota).toLocaleTimeString() + '.',
        )
      }
    }
    throw new Error(
      (reasons.length
        ? [...new Set(reasons)].join(' ')
        : 'Configure a free-tier model in Settings.'
      ).slice(0, 340),
    )
  }
}
