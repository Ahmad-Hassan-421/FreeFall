import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { WebSocket } from 'ws'
import { expect, it, vi } from 'vitest'
import { ChromeBridge } from '../src/main/tools/browser/bridge'

it('rejects unrelated origins and unpaired clients, then serves the paired Chrome connection', async () => {
  const code = 'ff-link-' + 'a'.repeat(43)
  const bridge = new ChromeBridge(
    () => code,
    () => undefined,
    0,
  )
  await bridge.start()
  const endpoint = 'ws://127.0.0.1:' + bridge.address + '/freefall'
  const origin = 'chrome-extension://' + 'a'.repeat(32)
  try {
    const outsider = new WebSocket(endpoint, { origin: 'https://example.com' })
    expect(await once(outsider, 'error')).toHaveLength(1)
    const unpaired = new WebSocket(endpoint, { origin })
    await once(unpaired, 'open')
    unpaired.send(JSON.stringify({ type: 'hello', code: 'incorrect' }))
    expect((await once(unpaired, 'close'))[0]).toBe(1008)
    expect(bridge.state).toBe('waiting')
    const linked = new WebSocket(endpoint, { origin })
    await once(linked, 'open')
    linked.send(JSON.stringify({ type: 'hello', code }))
    expect(String((await once(linked, 'message'))[0])).toBe('{"type":"connected"}')
    const query = once(linked, 'message')
    const response = bridge.request({ action: 'tab' }, AbortSignal.timeout(2000))
    const { id, data } = JSON.parse(String((await query)[0]))
    expect(data).toEqual({ action: 'tab' })
    linked.send(JSON.stringify({ id, ok: true, value: { url: 'https://example.com/' } }))
    await expect(response).resolves.toEqual({ url: 'https://example.com/' })
    bridge.disconnect()
    await once(linked, 'close')
    expect(bridge.state).toBe('waiting')
  } finally {
    bridge.close()
  }
})

it('opens a new tab in the exact linked Chrome window', async () => {
  const code = 'ff-link-' + 'b'.repeat(43)
  const bridge = new ChromeBridge(
    () => code,
    () => undefined,
    0,
  )
  await bridge.start()
  const extensionId = 'chrome-extension://' + 'b'.repeat(32)
  class ExtensionSocket extends WebSocket {
    constructor() {
      super('ws://127.0.0.1:' + bridge.address + '/freefall', { origin: extensionId })
    }
  }
  const open = vi.fn().mockResolvedValue({ id: 23 })
  const focus = vi.fn().mockResolvedValue(undefined)
  const switchTab = runInNewContext(
    readFileSync('chrome-extension/background.js', 'utf8') + '\nconnect',
    {
      chrome: {
        runtime: { onMessage: { addListener: vi.fn() } },
        tabs: {
          create: open,
          get: vi.fn().mockResolvedValue({ id: 4, windowId: 912, active: false, incognito: false }),
          onRemoved: { addListener: vi.fn() },
        },
        windows: { update: focus },
      },
      WebSocket: ExtensionSocket,
      URL,
      clearInterval,
      setInterval: vi.fn(),
    },
  ) as (code: string, pickedTab: number) => void
  try {
    switchTab(code, 4)
    await vi.waitFor(() => expect(bridge.canOpenTab).toBe(true))
    const target = 'https://www.youtube.com/'
    await expect(
      bridge.request({ action: 'open-tab', target }, AbortSignal.timeout(1000)),
    ).resolves.toBe(true)
    expect(open).toHaveBeenCalledExactlyOnceWith({ windowId: 912, url: target, active: true })
    expect(focus).toHaveBeenCalledExactlyOnceWith(912, { focused: true })
  } finally {
    bridge.close()
  }
})
