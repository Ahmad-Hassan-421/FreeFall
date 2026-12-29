import { desktopCapturer, nativeImage, screen, systemPreferences, type NativeImage } from 'electron'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { defineTool, looksSensitive, type Context } from '../../agent/safety'
import type { Settings } from '../../../shared/contracts'
import { contains, pixels, type Point } from './coordinates'

const axis = z.number().int().min(0).max(1000)
const point = z.object({ x: axis, y: axis }).strict()
import { openNativeInput } from './native'
type Nut = ReturnType<typeof openNativeInput>
type Button = 'left' | 'right'

export const permissions = () => ({
  screen:
    process.platform !== 'darwin' || systemPreferences.getMediaAccessStatus('screen') === 'granted',
  input: process.platform !== 'darwin' || systemPreferences.isTrustedAccessibilityClient(false),
})

export class Desktop {
  private button?: Button
  private display?: string
  private nut?: Nut

  constructor(
    private readonly hideForCapture: <T>(run: () => Promise<T>) => Promise<T>,
    private readonly showBorder: (show: boolean) => void,
    private readonly settings: () => Pick<Settings, 'screenshotSize' | 'askScreenshot' | 'actionSpeed'>,
  ) {}

  private timing() {
    return {
      deliberate: { focus: 280, event: 45 },
      balanced: { focus: 120, event: 12 },
      fast: { focus: 65, event: 5 },
    }[this.settings().actionSpeed]
  }

  private input() {
    this.nut ??= openNativeInput()
    return this.nut
  }

  release() {
    const nut = this.nut
    if (!nut) return
    if (this.button !== undefined) {
      const button = this.button
      this.button = undefined
      nut.mouseToggle('up', button)
    }
  }

  private async capture(
    ctx: Context,
    grid: boolean,
    crop?: { x1: number; y1: number; x2: number; y2: number },
  ) {
    if (!permissions().screen)
      throw new Error('Allow Screen Recording for FreeFall in System Settings and reopen the app.')
    if (this.settings().askScreenshot) {
      const answer = await ctx.approve({
        kind: 'risk',
        title: 'Share a desktop screenshot?',
        detail:
          'The primary display may include private information. The image goes to the active AI provider and stays in local history.',
        target: 'Primary display',
      })
      if (answer.decision !== 'approve') return { text: 'The user declined to share a screenshot.' }
    }
    ctx.signal.throwIfAborted()
    const display = screen.getPrimaryDisplay()
    const max = this.settings().screenshotSize
    const factor = crop
      ? display.scaleFactor
      : Math.min(display.scaleFactor, max / Math.max(display.size.width, display.size.height))
    const width = Math.round(display.size.width * factor)
    const height = Math.round(display.size.height * factor)
    const image = await this.hideForCapture(async () => {
      await delay(130, undefined, { signal: ctx.signal })
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width, height },
        fetchWindowIcons: false,
      })
      const source =
        sources.find((entry) => entry.display_id === String(display.id)) ??
        (sources.length === 1 ? sources[0] : undefined)
      if (!source || source.thumbnail.isEmpty())
        throw new Error('Could not capture the primary display.')
      return source.thumbnail
    })
    const original = image.getSize()
    let result = image
    if (crop) {
      const area = { x: 0, y: 0, ...original }
      const start = pixels({ x: crop.x1, y: crop.y1 }, area)
      const end = pixels({ x: crop.x2, y: crop.y2 }, area)
      const clipped = image.crop({
        x: start.x,
        y: start.y,
        width: end.x - start.x + 1,
        height: end.y - start.y + 1,
      })
      const size = clipped.getSize()
      const scale = Math.min(3, max / Math.max(size.width, size.height))
      result = clipped.resize({
        width: Math.max(1, Math.round(size.width * scale)),
        height: Math.max(1, Math.round(size.height * scale)),
      })
    }
    if (grid) result = addGrid(result)
    const size = result.getSize()
    this.display = this.displayIdentity()
    return {
      text:
        'Screenshot ' +
        size.width +
        '×' +
        size.height +
        (crop
          ? '. Zoom bounds in global coordinates: ' +
            [crop.x1, crop.y1, crop.x2, crop.y2].join(', ') +
            '.'
          : '. Coordinates use 0–1000 across the full primary display.'),
      image: 'data:image/jpeg;base64,' + result.toJPEG(70).toString('base64'),
    }
  }

  private displayIdentity() {
    const { id, bounds, scaleFactor } = screen.getPrimaryDisplay()
    return JSON.stringify([id, bounds, scaleFactor])
  }

  private async perform(
    ctx: Context,
    action: (
      nut: Nut,
      cursor: (point: Point) => void,
      title: string,
      foreground: () => void,
    ) => Promise<unknown>,
  ) {
    if (!permissions().input) throw new Error('Allow Accessibility for FreeFall in System Settings.')
    ctx.signal.throwIfAborted()
    return this.hideForCapture(async () => {
      await delay(this.timing().focus, undefined, { signal: ctx.signal })
      const nut = this.input()
      const window = nut.getActiveWindow()
      const title = nut.getWindowTitle(window)
      if (
        /\b(?:google chrome|microsoft edge|firefox|brave|terminal|powershell)$/i.test(title) ||
        !/^(?:calculator|calc|settings|system settings|system preferences|appearance|notepad|textedit|finder|file explorer|paint|photos)(?:\b|$)|[-–—] (?:notepad|textedit|paint|word|excel|powerpoint|microsoft (?:word|excel|powerpoint))$/i.test(
          title,
        )
      ) {
        throw new Error(
          'Bring a supported desktop app to the foreground, such as Calculator, Settings, a text editor, Paint, or an Office app.',
        )
      }
      const foreground = () => {
        ctx.signal.throwIfAborted()
        if (nut.getActiveWindow() !== window)
          throw new Error('The active app changed. Try the desktop action again.')
      }
      const cursor = (point: Point) => {
        foreground()
        if (this.displayIdentity() !== this.display)
          throw new Error('Capture a fresh screenshot before using desktop coordinates.')
        const { width, height } = nut.getScreenSize()
        const position = pixels(point, { x: 0, y: 0, width, height })
        const bounds = nut.getWindowRect(window)
        if (!contains(bounds, position)) throw new Error('That location is outside the active app.')
        ctx.signal.throwIfAborted()
        nut.moveMouse(position.x, position.y)
      }
      ctx.signal.throwIfAborted()
      this.showBorder(true)
      const abort = () => {
        void this.release()
      }
      ctx.signal.addEventListener('abort', abort, { once: true })
      try {
        await action(nut, cursor, title, foreground)
        ctx.signal.throwIfAborted()
      } finally {
        ctx.signal.removeEventListener('abort', abort)
        this.release()
        this.showBorder(false)
      }
      return { text: 'Desktop action completed. Verify the new screen state.' }
    })
  }

  private typeKey(nut: Nut, key: string, signal: AbortSignal, modifier?: string) {
    signal.throwIfAborted()
    nut.keyTap(key, modifier)
  }

  tools() {
    return [
      defineTool({
        name: 'screen_screenshot',
        description:
          'Capture the primary display for the AI provider. An optional grid helps judge coordinates.',
        schema: z.object({ grid: z.boolean().optional() }).strict(),
        risk: 'allow',
        summary: () => 'Capturing the primary display',
        run: ({ grid }, ctx) => this.capture(ctx, Boolean(grid)),
      }),
      defineTool({
        name: 'screen_zoom',
        description: 'Zoom into a rectangle on the primary display (normalized coordinates).',
        schema: z
          .object({ x1: axis, y1: axis, x2: axis, y2: axis })
          .strict()
          .refine(({ x1, x2, y1, y2 }) => x2 - x1 >= 10 && y2 - y1 >= 10),
        risk: 'allow',
        summary: () => 'Zooming into the primary display',
        run: (rect, ctx) => this.capture(ctx, false, rect),
      }),
      defineTool({
        name: 'mouse_click',
        description:
          'Click the specified location inside the active supported app. Coordinates are 0–1000.',
        schema: point
          .extend({ button: z.enum(['left', 'right']).optional(), double: z.boolean().optional() })
          .strict(),
        risk: 'confirm',
        summary: ({ x, y }) => 'Click ' + x + ', ' + y + ' in the active app',
        run: (input, ctx) =>
          this.perform(ctx, async (nut, cursor) => {
            cursor(input)
            ctx.signal.throwIfAborted()
            nut.mouseClick(input.button ?? 'left', Boolean(input.double))
          }),
      }),
      defineTool({
        name: 'mouse_move',
        description: 'Move the pointer inside the active supported app.',
        schema: point,
        risk: 'allow',
        summary: ({ x, y }) => 'Move pointer to ' + x + ', ' + y,
        run: (input, ctx) => this.perform(ctx, async (_nut, cursor) => cursor(input)),
      }),
      defineTool({
        name: 'mouse_drag',
        description: 'Drag inside the active supported app.',
        schema: z.object({ from: point, to: point }).strict(),
        risk: 'confirm',
        summary: ({ from, to }) => 'Drag ' + from.x + ', ' + from.y + ' → ' + to.x + ', ' + to.y,
        run: ({ from, to }, ctx) =>
          this.perform(ctx, async (nut, cursor) => {
            cursor(from)
            ctx.signal.throwIfAborted()
            this.button = 'left'
            nut.mouseToggle('down', this.button)
            for (let index = 1; index <= 8; index++) {
              cursor({
                x: from.x + ((to.x - from.x) * index) / 8,
                y: from.y + ((to.y - from.y) * index) / 8,
              })
              const expected = nut.getMousePos()
              await delay(this.timing().event, undefined, { signal: ctx.signal })
              const actual = nut.getMousePos()
              if (Math.hypot(expected.x - actual.x, expected.y - actual.y) > 6)
                throw new Error('You moved the pointer. FreeFall stopped the drag.')
            }
          }),
      }),
      defineTool({
        name: 'mouse_scroll',
        description: 'Scroll inside the active supported app.',
        schema: point.extend({ amount: z.number().int().min(-8).max(8) }).strict(),
        risk: 'allow',
        summary: () => 'Scrolling the active app',
        run: (input, ctx) =>
          this.perform(ctx, async (nut, cursor) => {
            cursor(input)
            ctx.signal.throwIfAborted()
            nut.scrollMouse(0, -input.amount)
          }),
      }),
      defineTool({
        name: 'keyboard_press',
        description:
          'Press navigation/editing keys in a supported desktop app. System and app-launch shortcuts are unavailable.',
        schema: z
          .object({
            keys: z
              .string()
              .toLowerCase()
              .regex(
                /^(?:shift\+)?(?:enter|escape|tab|space|left|right|up|down|delete|backspace|home|end|pageup|pagedown)$/,
              ),
          })
          .strict(),
        risk: 'confirm',
        summary: ({ keys }) => 'Press ' + keys + ' in the active desktop app',
        run: ({ keys }, ctx) =>
          this.perform(ctx, async (nut) => {
            const parts = keys.split('+')
            this.typeKey(nut, parts.at(-1)!, ctx.signal, parts.length === 2 ? 'shift' : undefined)
          }),
      }),
      defineTool({
        name: 'keyboard_type',
        description:
          'Enter a short arithmetic expression in Calculator. Use Take over for other desktop text.',
        schema: z
          .object({
            text: z
              .string()
              .trim()
              .min(1)
              .max(60)
              .regex(/^[0-9+*/().= -]+$/),
          })
          .strict(),
        risk: 'confirm',
        summary: ({ text }) => 'Type ' + text + ' into Calculator',
        run: ({ text }, ctx) =>
          this.perform(ctx, async (nut, _cursor, title) => {
            if (!/^calc(?:ulator)?\b/i.test(title)) throw new Error('Calculator must be the active app.')
            const specials: Record<string, string> = {
              '+': 'add',
              '-': 'subtract',
              '*': 'multiply',
              '/': 'divide',
              '.': 'numpad_decimal',
              '=': 'enter',
            }
            for (const character of text.replaceAll(' ', '')) {
              if (character === '(' || character === ')')
                this.typeKey(nut, character === '(' ? '9' : '0', ctx.signal, 'shift')
              else this.typeKey(nut, specials[character] ?? character, ctx.signal)
              await delay(this.timing().event, undefined, { signal: ctx.signal })
            }
          }),
      }),
      defineTool({
        name: 'type_plain_text',
        description:
          'Type ordinary draft text into the focused Notepad or TextEdit document after approval.',
        schema: z.object({ text: z.string().trim().min(1).max(1600) }).strict(),
        risk: ({ text }) => (looksSensitive(text) ? 'deny' : 'confirm'),
        summary: ({ text }) => 'Type in the focused document: ' + text.slice(0, 100),
        run: ({ text }, ctx) =>
          this.perform(ctx, async (nut, _cursor, title, foreground) => {
            if (!/^(?:notepad|textedit)\b|[-–—] (?:notepad|textedit)$/i.test(title))
              throw new Error('Focus a Notepad or TextEdit document first.')
            for (const chunk of text.match(/.{1,24}|\n/gs) ?? []) {
              foreground()
              nut.typeString(chunk)
              await delay(this.timing().event, undefined, { signal: ctx.signal })
            }
          }),
      }),
      defineTool({
        name: 'set_volume',
        description: 'Raise, lower, or mute system volume with media keys.',
        schema: z
          .object({
            action: z.enum(['up', 'down', 'mute']),
            steps: z.number().int().min(1).max(10).optional(),
          })
          .strict(),
        risk: 'allow',
        summary: ({ action }) => 'Adjust volume: ' + action,
        run: async ({ action, steps }, ctx) => {
          const nut = this.input()
          const key = { up: 'audio_vol_up', down: 'audio_vol_down', mute: 'audio_mute' }[action]
          for (let count = 0; count < (action === 'mute' ? 1 : (steps ?? 1)); count++)
            this.typeKey(nut, key, ctx.signal)
          return { text: 'Volume control sent.' }
        },
      }),
      defineTool({
        name: 'media_control',
        description: 'Send a system media control to the currently playing app.',
        schema: z.object({ action: z.enum(['play', 'pause', 'next', 'previous', 'stop']) }).strict(),
        risk: 'allow',
        summary: ({ action }) => 'Media: ' + action,
        run: async ({ action }, ctx) => {
          const nut = this.input()
          const key = {
            play: 'audio_play',
            pause: 'audio_pause',
            next: 'audio_next',
            previous: 'audio_prev',
            stop: 'audio_stop',
          }[action]
          this.typeKey(nut, key, ctx.signal)
          return { text: 'Media control sent.' }
        },
      }),
      defineTool({
        name: 'wait',
        description: 'Wait briefly for a desktop or website change.',
        schema: z.object({ seconds: z.number().min(0.1).max(4) }).strict(),
        risk: 'allow',
        summary: () => 'Waiting briefly',
        run: async ({ seconds }, ctx) => {
          await delay(seconds * 1000, undefined, { signal: ctx.signal })
          return { text: 'Wait complete.' }
        },
      }),
    ]
  }
}

function addGrid(image: NativeImage) {
  const { width, height } = image.getSize()
  const bitmap = image.toBitmap()
  const color = (x: number, y: number, bright: boolean) => {
    if (x >= width || y >= height || x < 0 || y < 0) return
    const offset = (y * width + x) * 4
    for (let channel = 0; channel < 3; channel++)
      bitmap[offset + channel] = bright ? 255 : bitmap[offset + channel] * 0.6 + 42
  }
  const digits = [
    '111101101101111',
    '010110010010111',
    '111001111100111',
    '111001111001111',
    '101101111001001',
    '111100111001111',
    '111100111101111',
    '111001001001001',
    '111101111101111',
    '111101111001111',
  ]
  const label = (value: number, left: number, top: number) => {
    Array.from(String(value)).forEach((digit, index) => {
      Array.from(digits[Number(digit)]).forEach((pixel, at) => {
        if (pixel === '0') return
        for (let dx = 0; dx < 2; dx++)
          for (let dy = 0; dy < 2; dy++) {
            color(left + index * 8 + (at % 3) * 2 + dx, top + Math.floor(at / 3) * 2 + dy, true)
          }
      })
    })
  }
  for (let i = 1; i < 10; i++) {
    const x = Math.round((width * i) / 10)
    const y = Math.round((height * i) / 10)
    for (let row = 0; row < height; row++) color(x, row, false)
    for (let col = 0; col < width; col++) color(col, y, false)
    label(i * 100, x + 2, 3)
    label(i * 100, 3, y + 2)
  }
  return nativeImage.createFromBitmap(bitmap, { width, height })
}
