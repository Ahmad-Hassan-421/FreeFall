import { once } from 'node:events'
import { WebSocket } from 'ws'
import { expect, it } from 'vitest'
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
