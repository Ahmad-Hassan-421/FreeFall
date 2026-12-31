import { setTimeout as delay } from 'node:timers/promises'
import type { Point } from './coordinates'
import type { Native } from './native'

export class PointerHandoff extends Error {}

export class PointerMotion {
  private expected: Point

  constructor(
    private readonly input: Pick<Native, 'getMousePos' | 'moveMouse'>,
    private readonly confirmTarget: () => void,
    private readonly indicate: (point: Point) => void,
    private readonly signal: AbortSignal,
  ) {
    this.expected = input.getMousePos()
  }

  get position() {
    return this.expected
  }

  check() {
    this.signal.throwIfAborted()
    this.confirmTarget()
    const actual = this.input.getMousePos()
    if (Math.hypot(actual.x - this.expected.x, actual.y - this.expected.y) > 5)
      throw new PointerHandoff('You moved the pointer.')
  }

  async move(to: Point, milliseconds: number) {
    const from = this.expected
    const frames = Math.max(1, Math.ceil(milliseconds / 16))
    for (let frame = 1; frame <= frames; frame++) {
      this.check()
      const progress = frame / frames
      const next = {
        x: Math.round(from.x + (to.x - from.x) * progress),
        y: Math.round(from.y + (to.y - from.y) * progress),
      }
      this.input.moveMouse(next.x, next.y)
      this.expected = next
      this.indicate(next)
      await delay(milliseconds / frames, undefined, { signal: this.signal }).catch((error: unknown) => {
        this.signal.throwIfAborted()
        throw error
      })
    }
    this.check()
  }
}
