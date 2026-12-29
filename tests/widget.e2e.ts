import { expect, test } from '@playwright/test'
import { _electron as electron } from 'playwright'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { API } from '../src/shared/contracts'

test('Windows widget onboarding, command execution, provider fallback and history', async () => {
  const base = resolve('runtime', 'e2e')
  await mkdir(base, { recursive: true })
  const profile = await mkdtemp(join(base, 'profile-'))
  const app = await electron.launch({
    args: ['.', '--use-fake-device-for-media-stream'],
    env: { ...process.env, FREEFALL_TEST_USER_DATA: profile },
    timeout: 30000,
  })
  const child = app.process()
  try {
    await expect
      .poll(() => app.windows().filter((page) => /view=(widget|onboarding)/.test(page.url())).length)
      .toBe(2)
    const widget = app.windows().find((page) => page.url().includes('view=widget'))!
    const onboarding = app.windows().find((page) => page.url().includes('view=onboarding'))
    expect(onboarding).toBeDefined()
    await expect(widget.getByRole('button', { name: 'FreeFall widget · Ready' })).toBeVisible()
    await expect(onboarding!.getByRole('heading', { name: 'Meet FreeFall' })).toBeVisible()
    for (const heading of [
      'Connect your providers',
      'Choose what you share',
      ...(process.platform === 'darwin' ? ['Allow desktop controls'] : []),
      'Start from the desktop',
    ]) {
      await onboarding!.getByRole('button', { name: 'Continue', exact: true }).click()
      await expect(onboarding!.getByRole('heading', { name: heading })).toBeVisible()
    }
    await expect(onboarding!.getByRole('switch', { name: 'Launch at sign-in' })).toBeChecked()

    await app.evaluate(({ dialog }) => {
      const original = dialog.showMessageBox.bind(dialog)
      dialog.showMessageBox = ((...args: unknown[]) => {
        const options = args.at(-1) as { message?: string }
        if (options?.message === 'Use Gemini for voice?')
          return Promise.resolve({ response: 1, checkboxChecked: false })
        return Reflect.apply(original, dialog, args)
      }) as typeof dialog.showMessageBox
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = input instanceof Request ? input.url : String(input)
        const body = JSON.parse(
          String(init?.body ?? (input instanceof Request ? await input.text() : '{}')),
        )
        if (url.endsWith('gemini-3.5-flash-lite:generateContent')) {
          const audio = body.contents?.[0]?.parts?.[0]?.inlineData
          if (audio?.mimeType !== 'audio/webm' || !audio.data || audio.data.length < 200)
            return Response.json({ error: { message: 'Missing recording' } }, { status: 400 })
          return Response.json({ candidates: [{ content: { parts: [{ text: 'What time is it?' }] } }] })
        }
        if (url.includes('generativelanguage.googleapis.com'))
          return Response.json({ error: { message: 'temporary limit' } }, { status: 429 })
        if (!url.includes('openrouter.ai') || body.provider?.data_collection !== 'deny')
          return Response.json({ error: 'unexpected request' }, { status: 400 })
        const finished = body.messages?.some((entry: { role: string }) => entry.role === 'tool')
        const delta = finished
          ? { content: 'The local time was checked.' }
          : {
              tool_calls: [
                {
                  index: 0,
                  id: 'test-call',
                  type: 'function',
                  function: { name: 'get_time', arguments: '{}' },
                },
              ],
            }
        const packet = {
          id: 'local-test',
          object: 'chat.completion.chunk',
          model: body.model,
          created: 1,
          choices: [{ index: 0, finish_reason: finished ? 'stop' : 'tool_calls', delta }],
        }
        return new Response('data: ' + JSON.stringify(packet) + '\n\ndata: [DONE]\n\n', {
          headers: { 'Content-Type': 'text/event-stream' },
        })
      }) as typeof fetch
    })
    await onboarding!.evaluate(async () => {
      const api = (window as Window & { api: API }).api
      for (const provider of ['gemini', 'openrouter'] as const) {
        const result = await api.request({
          type: 'save-key',
          provider,
          value: 'test-key-' + provider + '-local',
        })
        if (!result.ok) throw new Error(result.error)
      }
    })
    const commandWindow = app.waitForEvent('window')
    await onboarding!.getByRole('button', { name: 'Show FreeFall' }).click()
    const command = await commandWindow
    await expect(command.getByRole('textbox', { name: 'Task' })).toBeFocused()
    await command.screenshot({ path: resolve('test-results', 'freefall-widget.png') })
    await command.getByRole('button', { name: 'Time', exact: true }).click()
    await expect(command.getByRole('status')).not.toBeEmpty()
    await expect(command.getByText('Local', { exact: true })).toBeVisible()
    await expect(command.getByRole('button', { name: 'Send command' })).toBeVisible()
    await command
      .getByRole('textbox', { name: 'Task' })
      .fill('Use your time tool and tell me what it returns.')
    await command.getByRole('button', { name: 'Send command' }).click()
    await expect(command.getByRole('status')).toContainText('The local time was checked.')
    await expect(command.getByText('OpenRouter · failsafe')).toBeVisible()
    await expect(widget.getByRole('button', { name: 'FreeFall widget · Ready' })).toBeVisible()
    await command.getByRole('button', { name: 'Activity' }).click()
    await expect(onboarding!.getByRole('heading', { name: 'Activity', exact: true })).toBeVisible()
    await expect(onboarding!.getByText('The local time was checked.')).toBeVisible()
    await expect(onboarding!.getByText('Get the current local time.', { exact: true })).toBeVisible()
    await onboarding!.getByRole('button', { name: 'Settings', exact: true }).click()
    await expect(onboarding!.getByRole('heading', { name: 'AI providers' })).toBeVisible()
    await expect(onboarding!.getByRole('heading', { name: 'Updates' })).toBeVisible()
    await expect(onboarding!.getByText(/Whisper|Chromium/)).toHaveCount(0)
    await expect(onboarding!.getByRole('combobox', { name: 'When to ask' })).toHaveValue('basic')
    await onboarding!.getByRole('combobox', { name: 'When to ask' }).selectOption('ask')
    await command.getByRole('textbox', { name: 'Task' }).fill('What time is it?')
    await command.getByRole('button', { name: 'Send command' }).click()
    await expect(command.getByRole('heading', { name: 'Approve this action?' })).toBeVisible()
    await command.getByRole('button', { name: 'Approve', exact: true }).click()
    await expect(command.getByRole('status')).not.toBeEmpty()
    await onboarding!.getByRole('combobox', { name: 'When to ask' }).selectOption('basic')
    const autoSend = onboarding!.getByRole('switch', { name: 'Run transcribed commands automatically' })
    await autoSend.press('Space')
    await expect(autoSend).not.toBeChecked()
    await command.getByRole('button', { name: 'Record voice command' }).click()
    await expect(command.getByRole('button', { name: 'Finish recording' })).toBeEnabled()
    await command.waitForTimeout(750)
    await command.getByRole('button', { name: 'Finish recording' }).click()
    await expect(command.getByRole('textbox', { name: 'Task' })).toHaveValue('What time is it?')
    await expect(onboarding!.getByRole('combobox', { name: 'Reply voice' })).toHaveValue('Sulafat')
    await expect(onboarding!.getByRole('button', { name: 'Copy link code' })).toBeVisible()
    const path = resolve('test-results', 'freefall-settings.png')
    await onboarding!.screenshot({ path })
    const exit = app.waitForEvent('close')
    await command.getByRole('button', { name: 'Turn off FreeFall' }).click()
    await exit
    await expect.poll(() => child.exitCode).toBe(0)
  } finally {
    if (child.exitCode === null) await app.close()
  }
})
