import type { ChatCompletionMessageParam, ChatCompletionTool } from 'openai/resources/chat/completions'
import type { Provider } from '../../shared/contracts'

export type Message = ChatCompletionMessageParam
export type ToolSpec = ChatCompletionTool
export type ModelRoute = { provider: Provider; model: string }
export type ToolCall = {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
  extra_content?: unknown
  origin?: ModelRoute
}
export type Reply = ModelRoute & { text: string; calls: ToolCall[] }

const supportedGemini = new Set(['gemini-3.8-flash', 'gemini-3.5-flash-lite'])
const urls = {
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai/',
  openrouter: 'https://openrouter.ai/api/v1',
}
const referer = 'https://github.com/Ahmad-Hassan-421/FreeFall'

export function eligibleModel(provider: Provider, model: string) {
  return provider === 'gemini'
    ? supportedGemini.has(model)
    : /^[\w.-]+\/[\w.-]+:free$/.test(model) || model === 'openrouter/free'
}

function headers(provider: Provider) {
  return provider === 'openrouter' ? { 'HTTP-Referer': referer, 'X-Title': 'FreeFall' } : undefined
}

export class AIClient {
  constructor(private readonly getKey: (provider: Provider) => string | undefined) {}

  async chat(
    provider: Provider,
    model: string,
    messages: Message[],
    tools: ToolSpec[],
    signal: AbortSignal,
    onText?: (text: string, provider: Provider) => void,
    timeout = 30000,
  ): Promise<Reply> {
    const apiKey = this.getKey(provider)
    if (!apiKey) throw new ProviderError(401, 'Check your API key for ' + providerName(provider) + '.')
    if (!eligibleModel(provider, model))
      throw new ProviderError(
        404,
        'Choose a supported free-tier model for ' + providerName(provider) + '.',
      )
    const { default: OpenAI } = await import('openai')
    const client = new OpenAI({
      apiKey,
      baseURL: urls[provider],
      defaultHeaders: headers(provider),
      timeout,
      maxRetries: 0,
    })
    try {
      const parameters = {
        model,
        messages,
        ...(tools.length ? { tools, tool_choice: 'auto' as const } : {}),
        ...(provider === 'openrouter' ? { provider: { data_collection: 'deny' } } : {}),
      }
      if (onText) {
        const stream = await client.chat.completions.create({ ...parameters, stream: true }, { signal })
        const parts = new Map<number, ToolCall>()
        let text = ''
        let lastUpdate = 0
        for await (const packet of stream) {
          signal.throwIfAborted()
          const delta = packet.choices[0]?.delta
          if (!delta) continue
          if (delta.content) {
            text = (text + delta.content).slice(0, 24000)
            if (Date.now() - lastUpdate > 120) {
              onText(text, provider)
              lastUpdate = Date.now()
            }
          }
          for (const part of delta.tool_calls ?? []) {
            const call = parts.get(part.index) ?? {
              id: '',
              type: 'function',
              function: { name: '', arguments: '' },
            }
            call.id = part.id ?? call.id
            call.function.name += part.function?.name ?? ''
            call.function.arguments += part.function?.arguments ?? ''
            const native = part as typeof part & { extra_content?: unknown }
            if (native.extra_content) call.extra_content = native.extra_content
            parts.set(part.index, call)
          }
        }
        const calls = [...parts.values()].filter((call) => call.id && call.function.name)
        if (!calls.length && !text.trim())
          throw new ProviderError(503, providerName(provider) + ' returned an empty stream.')
        return { text, calls, provider, model }
      }
      const completion = await client.chat.completions.create(parameters, { signal })
      const message = completion.choices[0]?.message
      if (!message) throw new ProviderError(503, providerName(provider) + ' returned an empty response.')
      const calls =
        message.tool_calls?.filter((call): call is ToolCall => call.type === 'function') ?? []
      return { provider, model, text: message.content ?? '', calls }
    } catch (error) {
      signal.throwIfAborted()
      if (error instanceof ProviderError) throw error
      if (error instanceof OpenAI.APIError) {
        const status = error.status || 503
        const retry = error.headers?.get('retry-after')
        const retryMillis = retry
          ? /^\d+(\.\d+)?$/.test(retry)
            ? Number(retry) * 1000
            : Date.parse(retry) - Date.now()
          : 0
        const daily = /per.?day|daily|free.?model.?rpd|reset.?at.?midnight/i.test(error.message)
        const text =
          status === 401 || status === 403
            ? 'Check your ' + providerName(provider) + ' API key and project access.'
            : status === 404
              ? 'The ' + providerName(provider) + ' model is unavailable.'
              : status === 429 || status === 402
                ? providerName(provider) + ' free-tier quota or capacity was reached.'
                : status >= 500
                  ? providerName(provider) + ' is temporarily unavailable.'
                  : providerName(provider) + ' rejected the request (HTTP ' + status + ').'
        throw new ProviderError(status, text, Math.max(0, retryMillis || 0), daily)
      }
      throw new ProviderError(503, providerName(provider) + ' could not be reached.')
    }
  }

  async models(provider: Provider, signal: AbortSignal) {
    const key = this.getKey(provider)
    if (!key) throw new Error('Add an API key for ' + providerName(provider) + ' first.')
    const response = await fetch(urls[provider].replace(/\/$/, '') + '/models', {
      headers: { Authorization: 'Bearer ' + key, ...headers(provider) },
      signal,
    })
    if (!response.ok)
      throw new Error(providerName(provider) + ' model list returned HTTP ' + response.status + '.')
    const { data } = (await response.json()) as {
      data: Array<{
        id: string
        architecture?: { input_modalities?: string[] }
        supported_parameters?: string[]
      }>
    }
    return data
      .filter(
        ({ id, architecture, supported_parameters }) =>
          eligibleModel(provider, id) &&
          (provider === 'gemini' ||
            id === 'openrouter/free' ||
            (architecture?.input_modalities?.includes('image') &&
              supported_parameters?.includes('tools'))),
      )
      .map(({ id }) => id)
      .sort()
  }
}

export class ProviderError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly retryMs = 0,
    readonly daily = false,
  ) {
    super(message)
  }
}

export function providerName(provider: Provider) {
  return provider === 'gemini' ? 'Gemini' : 'OpenRouter'
}
