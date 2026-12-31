import { expect, it, vi } from 'vitest'
import { PointerHandoff, PointerMotion } from '../src/main/tools/desktop/pointer'
import { tapKey } from '../src/main/tools/desktop/native'

it('omits the optional native key flag entirely when no modifier is requested', () => {
  const keyTap = vi.fn()
  tapKey({ keyTap }, 'enter')
  tapKey({ keyTap }, 'tab', 'shift')
  expect(keyTap.mock.calls).toEqual([['enter'], ['tab', 'shift']])
})

it('shows each pointer step and immediately yields if the user moves the mouse', async () => {
  let position = { x: 10, y: 10 }
  const input = {
    getMousePos: () => position,
    moveMouse: vi.fn((x: number, y: number) => {
      position = { x, y }
    }),
  }
  const show = vi.fn((point) => {
    position = { x: point.x + 30, y: point.y }
  })
  const motion = new PointerMotion(input, () => undefined, show, new AbortController().signal)
  await expect(motion.move({ x: 200, y: 10 }, 40)).rejects.toBeInstanceOf(PointerHandoff)
  expect(input.moveMouse).toHaveBeenCalledOnce()
  expect(show).toHaveBeenCalledOnce()
})

it('propagates the Space handoff without finishing the pointer move', async () => {
  const handoff = new AbortController()
  const input = {
    getMousePos: () => ({ x: 10, y: 10 }),
    moveMouse: vi.fn(),
  }
  const motion = new PointerMotion(
    input,
    () => undefined,
    () => handoff.abort(new PointerHandoff('You pressed Space.')),
    handoff.signal,
  )
  await expect(motion.move({ x: 100, y: 10 }, 40)).rejects.toThrow('You pressed Space.')
  expect(input.moveMouse).toHaveBeenCalledOnce()
})
