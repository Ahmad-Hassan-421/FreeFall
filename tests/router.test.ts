import { describe, expect, it, vi } from 'vitest'
import { Router, quotaDay } from '../src/main/ai/router'
import { ProviderError, type Message, type Reply } from '../src/main/ai/client'
import type { Settings } from '../src/shared/contracts'
const settings: Settings = {
  provider: 'gemini',
  geminiModel: 'gemini-3.8-flash',
  geminiFallback: 'gemini-3.5-flash-lite',
  openrouterModel: 'google/gemma-4-31b-it:free',
  openrouterFallback: 'openrouter/free',
  maxSteps: 40,
  maxMinutes: 15,
  screenshotSize: 1280,
  askScreenshot: true,
  launchAtLogin: true,
  startOn: false,
  voiceEnabled: true,
  spokenReplies: false,
  approvalMode: 'basic',
  replyVoice: 'Sulafat',
  voiceAutoSend: true,
  fastResponses: false,
  actionSpeed: 'balanced',
  shortcutStyle: 'shift',
  widgetSize: 64,
  memory: '',
  appearance: 'system',
}
const modelReply: Reply = {
  text: 'OK',
  provider: 'openrouter',
  model: settings.openrouterModel,
  calls: [],
}
const signal = () => new AbortController().signal
const fallbackReply: Reply = {
  provider: 'gemini',
  model: settings.geminiFallback,
  text: '',
  calls: [
    {
      id: 'call-time',
      type: 'function',
      function: { name: 'get_time', arguments: '{}' },
      extra_content: { google: { thought_signature: 'opaque-test-metadata' } },
    },
  ],
}

function toolHistory(reply: Reply): Message[] {
  return [
    { role: 'user', content: 'What time is it?' },
    { role: 'assistant', content: null, tool_calls: reply.calls },
    { role: 'tool', tool_call_id: 'call-time', content: '9:41 AM' },
  ]
}

describe('provider routing', () => {
  it('keeps the fallback model for its tool result and preserves its metadata', async () => {
    const request = vi
      .fn()
      .mockRejectedValueOnce(new ProviderError(429, 'primary model limited'))
      .mockResolvedValueOnce(fallbackReply)
      .mockResolvedValueOnce({ ...fallbackReply, calls: [], text: 'It is 9:41 AM.' })
    const router = new Router({ chat: request }, vi.fn())
    const reply = await router.chat(settings, [], [], signal())
    await router.chat(settings, toolHistory(reply), [], signal(), undefined, reply)
    expect(request.mock.calls.map(([, model]) => model)).toEqual([
      settings.geminiModel,
      settings.geminiFallback,
      settings.geminiFallback,
    ])
    expect(request.mock.calls[2][2]).toEqual(toolHistory(fallbackReply))
  })

  it('carries tool results as completed activity if another model must take over', async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(fallbackReply)
      .mockRejectedValueOnce(new ProviderError(503, 'fallback model unavailable'))
      .mockResolvedValueOnce({
        ...fallbackReply,
        model: settings.geminiModel,
        calls: [],
        text: 'It is 9:41 AM.',
      })
    const router = new Router({ chat: request }, vi.fn())
    const reply = await router.chat(settings, [], [], signal(), undefined, fallbackReply)
    await router.chat(settings, toolHistory(reply), [], signal(), undefined, reply)
    expect(request.mock.calls[2][1]).toBe(settings.geminiModel)
    const history = request.mock.calls[2][2] as Message[]
    expect(history.map((message) => message.role)).toEqual(['user', 'user'])
    expect(history[1].content).toEqual(expect.stringContaining('"result":"9:41 AM"'))
    expect(JSON.stringify(history)).not.toContain('opaque-test-metadata')
  })

  it('tries the fallback model before the other provider and skips a provider on cooldown', async () => {
    const request = vi
      .fn()
      .mockRejectedValueOnce(new ProviderError(429, 'minute limit'))
      .mockRejectedValueOnce(new ProviderError(429, 'minute limit'))
      .mockResolvedValue(modelReply)
    const attempts = vi.fn()
    const router = new Router({ chat: request }, attempts, () => 1824000000000)
    await expect(router.chat(settings, [], [], signal())).resolves.toEqual(modelReply)
    expect(attempts.mock.calls).toEqual([
      ['gemini', settings.geminiModel],
      ['gemini', settings.geminiFallback],
      ['openrouter', settings.openrouterModel],
    ])
    await router.chat(settings, [], [], signal())
    expect(attempts.mock.calls.at(-1)).toEqual(['openrouter', settings.openrouterModel])
    expect(router.cooldown('gemini')).toBe(1824000060000)
  })
  it('respects Retry-After without immediately retrying the same provider', async () => {
    const request = vi
      .fn()
      .mockRejectedValueOnce(new ProviderError(429, 'limited', 120000))
      .mockResolvedValue(modelReply)
    const router = new Router({ chat: request }, vi.fn(), () => 1824000000000)
    await router.chat(settings, [], [], signal())
    expect(request).toHaveBeenCalledTimes(2)
    expect(router.cooldown('gemini')).toBe(1824000120000)
  })
  it('does not retry invalid schemas and explains when credentials need checking', async () => {
    const invalidSchema = vi.fn().mockRejectedValue(new ProviderError(400, 'bad schema'))
    await expect(
      new Router({ chat: invalidSchema }, vi.fn()).chat(settings, [], [], signal()),
    ).rejects.toThrow('bad schema')
    expect(invalidSchema).toHaveBeenCalledTimes(1)
    const invalidKey = vi.fn().mockRejectedValue(new ProviderError(401, 'Check your API key.'))
    await expect(
      new Router({ chat: invalidKey }, vi.fn()).chat(settings, [], [], signal()),
    ).rejects.toThrow('Check your API key.')
    expect(invalidKey).toHaveBeenCalledTimes(2)
  })
  it('propagates cancellation and avoids any additional network request', async () => {
    const controller = new AbortController()
    const request = vi.fn().mockImplementation(() => {
      controller.abort(new Error('Stopped by user.'))
      throw new ProviderError(503, 'connection error')
    })
    await expect(
      new Router({ chat: request }, vi.fn()).chat(settings, [], [], controller.signal),
    ).rejects.toThrow('Stopped by user.')
    expect(request).toHaveBeenCalledTimes(1)
  })
  it('resets usage at midnight Pacific or UTC', () => {
    const at = Date.parse('2026-12-30T04:44:00Z')
    expect(new Date(quotaDay('gemini', at).reset).toISOString()).toBe('2026-12-30T08:00:00.000Z')
    expect(new Date(quotaDay('openrouter', at).reset).toISOString()).toBe('2026-12-31T00:00:00.000Z')
  })
})
