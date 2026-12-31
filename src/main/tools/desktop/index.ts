import {
  desktopCapturer,
  globalShortcut,
  nativeImage,
  screen,
  systemPreferences,
  type NativeImage,
} from 'electron'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { defineTool, looksSensitive, type Context } from '../../agent/safety'
import type { Settings } from '../../../shared/contracts'
import { contains, pixels, type Point } from './coordinates'

const axis = z.number().int().min(0).max(1000)
const point = z.object({ x: axis, y: axis }).strict()
import { openNativeInput, spacePressed, tapKey } from './native'
import { CursorHalo } from './cursorHalo'
import { PointerHandoff, PointerMotion } from './pointer'
import { browserExecutable, launchChrome } from '../local/browserApps'
import { chromeControls, chromeWindows } from './windowsChrome'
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
  private observedWindow?: number
  private nut?: Nut
  private readonly halo = new CursorHalo()

  constructor(
    private readonly hideForCapture: <T>(run: () => Promise<T>) => Promise<T>,
    private readonly settings: () => Pick<Settings, 'screenshotSize' | 'askScreenshot' | 'actionSpeed'>,
  ) {}

  private timing() {
    return {
      deliberate: { focus: 280, event: 45, travel: 420 },
      balanced: { focus: 120, event: 12, travel: 280 },
      fast: { focus: 65, event: 5, travel: 170 },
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

  clearPointer() {
    this.release()
    this.halo.close()
    this.display = undefined
    this.observedWindow = undefined
  }

  private activeWindow() {
    if (!permissions().input) return undefined
    try {
      return this.input().getActiveWindow()
    } catch {
      return undefined
    }
  }

  private async capture(
    ctx: Context,
    grid: boolean,
    crop?: { x1: number; y1: number; x2: number; y2: number },
  ) {
    if (!permissions().screen)
      throw new Error('Allow Screen Recording for FreeFall in System Settings and reopen the app.')
    const approved = await ctx.permit(this.settings().askScreenshot ? 'confirm' : 'allow', {
      kind: 'risk',
      title: 'Share a desktop screenshot?',
      detail:
        'The primary display may include private information. The image goes to the active AI provider and stays in local history.',
      target: 'Primary display',
    })
    if (!approved) return { text: 'The user declined to share a screenshot.', failed: true }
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
      const foreground = this.activeWindow()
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
      this.observedWindow = this.activeWindow() === foreground ? foreground : undefined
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
    action: (nut: Nut, title: string, foreground: () => void, window: number) => Promise<unknown>,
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
      ctx.signal.throwIfAborted()
      const abort = () => {
        void this.release()
      }
      ctx.signal.addEventListener('abort', abort, { once: true })
      try {
        await action(nut, title, foreground, window)
        ctx.signal.throwIfAborted()
      } finally {
        ctx.signal.removeEventListener('abort', abort)
        this.release()
      }
      return { text: 'Desktop action completed. Verify the new screen state.' }
    })
  }

  private async withPointer(
    ctx: Context,
    act: (nut: Nut, move: (point: Point) => Promise<void>, check: () => void) => Promise<void>,
  ) {
    return this.withHandoff(ctx, () =>
      this.perform(ctx, async (nut, _title, foreground, window) => {
        const screenMatches = () => {
          foreground()
          if (this.displayIdentity() !== this.display || this.observedWindow !== window)
            throw new Error('Capture a fresh screenshot of the active app before using the pointer.')
        }
        screenMatches()
        await this.pointerLease(ctx, nut, screenMatches, async (motion) => {
          const move = async (point: Point) => {
            const dip = pixels(point, screen.getPrimaryDisplay().bounds)
            const target = process.platform === 'win32' ? screen.dipToScreenPoint(dip) : dip
            if (!contains(nut.getWindowRect(window), target))
              throw new Error('That location is outside the active app.')
            await motion.move(target, this.timing().travel)
          }
          await act(nut, move, () => motion.check())
        })
      }),
    )
  }

  private async pointerLease<T>(
    ctx: Context,
    nut: Nut,
    guard: () => void,
    action: (motion: PointerMotion, signal: AbortSignal, show: () => Promise<void>) => Promise<T>,
  ) {
    const handoff = new AbortController()
    const signal = AbortSignal.any([ctx.signal, handoff.signal])
    const takeOver = () => {
      handoff.abort(new PointerHandoff('You pressed Space.'))
      this.release()
      this.halo.hide()
    }
    const readSpace = spacePressed()
    const motion = new PointerMotion(
      nut,
      () => {
        guard()
        if (readSpace?.()) takeOver()
        signal.throwIfAborted()
      },
      (position) => this.halo.move(position),
      signal,
    )
    const space = globalShortcut.register('Space', takeOver)
    const show = () => this.halo.show(motion.position, space || Boolean(readSpace))
    const release = () => this.release()
    signal.addEventListener('abort', release, { once: true })
    try {
      await show()
      return await action(motion, signal, show)
    } catch (error) {
      signal.throwIfAborted()
      throw error
    } finally {
      signal.removeEventListener('abort', release)
      if (space) globalShortcut.unregister('Space')
      this.release()
      this.halo.hide()
    }
  }

  async openChrome(url: URL | undefined, ctx: Context, selectLinked: () => Promise<void>) {
    if (process.platform !== 'win32') return undefined
    const executable = browserExecutable('Google Chrome')
    if (!executable) return undefined
    const nut = this.input()
    const windows = chromeWindows(executable)
    return this.withHandoff(ctx, () =>
      this.hideForCapture(async () => {
        await delay(this.timing().focus, undefined, { signal: ctx.signal })
        if (nut.getWindows().filter(windows.isChrome).length > 1) {
          await selectLinked()
          ctx.signal.throwIfAborted()
        }
        let chrome = windows.foreground()
        let pinned = false
        let selected = windows.isChrome(chrome)
        const waitForChrome = async (signal: AbortSignal) => {
          for (let attempt = 0; attempt < 22; attempt++) {
            signal.throwIfAborted()
            const front = windows.foreground()
            if (windows.isChrome(front)) return front
            await delay(100, undefined, { signal })
          }
          return 0
        }
        return this.pointerLease(
          ctx,
          nut,
          () => {
            if (selected && windows.foreground() !== chrome)
              throw new PointerHandoff('The active window changed.')
          },
          async (motion, signal, show) => {
            const click = async (target: Point, owner: number) => {
              await show()
              await motion.move(target, Math.max(250, this.timing().travel))
              motion.check()
              this.halo.hide()
              if (windows.at(target) !== owner)
                throw new Error(
                  'Another window covered the Chrome control. Bring Chrome forward and try again.',
                )
              nut.mouseClick('left')
            }
            if (!selected) {
              const taskbar = windows.taskbar()
              const layout = taskbar
                ? await chromeControls(taskbar, 'taskbar', signal).catch(() => undefined)
                : undefined
              signal.throwIfAborted()
              if (layout?.icon) {
                await click(layout.icon, taskbar)
                chrome = await waitForChrome(signal)
                pinned = Boolean(chrome)
              }
              if (!chrome || !windows.isChrome(chrome)) {
                const existing = nut.getWindows().filter(windows.isChrome)
                if (existing.length > 1)
                  throw new Error('Select the signed-in Chrome window you want to use, then try again.')
                if (existing.length === 1) nut.focusWindow(existing[0])
                else await launchChrome()
                chrome = await waitForChrome(signal)
              }
              if (!chrome) throw new Error('Bring your Chrome window to the foreground and try again.')
              selected = true
            }
            if (!url)
              return {
                text: pinned
                  ? 'Clicked Chrome on the Windows taskbar.'
                  : 'Brought your Chrome window forward.',
              }
            const { newTab } = await chromeControls(chrome, 'browser', signal)
            if (!newTab)
              throw new Error(
                'Chrome’s New tab button is unavailable. Leave full screen or open a normal Chrome window.',
              )
            await click(newTab, chrome)
            await delay(150, undefined, { signal })
            const { address } = await chromeControls(chrome, 'browser', signal)
            if (!address) throw new Error('Chrome’s address bar is unavailable in this window.')
            await click(address, chrome)
            const focused = await chromeControls(chrome, 'browser', signal)
            motion.check()
            if (!focused.address?.focused) throw new Error('Chrome’s address bar did not receive focus.')
            tapKey(nut, 'a', 'control')
            for (const chunk of url.href.match(/.{1,8}/g) ?? []) {
              motion.check()
              nut.typeString(chunk)
              await delay(25, undefined, { signal })
            }
            const typed = await chromeControls(chrome, 'browser', signal, url.href)
            motion.check()
            if (!typed.address?.focused || !typed.addressMatches)
              throw new Error('Chrome’s address bar changed before the address could be submitted.')
            tapKey(nut, 'enter')
            return {
              text: 'Clicked New tab and the address bar, then entered ' + url.origin + ' in Chrome.',
            }
          },
        )
      }),
    )
  }

  private async withHandoff<T>(ctx: Context, run: () => Promise<T>) {
    try {
      return await run()
    } catch (error) {
      if (!(error instanceof PointerHandoff)) throw error
      this.display = undefined
      this.observedWindow = undefined
      await ctx.approve({
        kind: 'takeover',
        title: 'You have the cursor',
        detail:
          error.message +
          ' Use your mouse, then select Continue to let FreeFall inspect the new screen.',
      })
      return {
        text: 'The user took over the pointer. Capture a fresh screenshot before planning any new input. The interrupted action was canceled.',
        failed: true,
      }
    }
  }

  private typeKey(nut: Nut, key: string, signal: AbortSignal, modifier?: string) {
    signal.throwIfAborted()
    tapKey(nut, key, modifier)
  }

  tools() {
    return [
      defineTool({
        name: 'screen_screenshot',
        description:
          'Capture the primary display for the AI provider. An optional grid helps judge coordinates.',
        schema: z.object({ grid: z.boolean().optional() }).strict(),
        risk: 'classify',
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
        risk: 'classify',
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
          this.withPointer(ctx, async (nut, move, check) => {
            await move(input)
            check()
            nut.mouseClick(input.button ?? 'left', Boolean(input.double))
          }),
      }),
      defineTool({
        name: 'mouse_move',
        description: 'Move the pointer inside the active supported app.',
        schema: point,
        risk: 'allow',
        summary: ({ x, y }) => 'Move pointer to ' + x + ', ' + y,
        run: (input, ctx) => this.withPointer(ctx, async (_nut, move) => move(input)),
      }),
      defineTool({
        name: 'mouse_drag',
        description: 'Drag inside the active supported app.',
        schema: z.object({ from: point, to: point }).strict(),
        risk: 'confirm',
        summary: ({ from, to }) => 'Drag ' + from.x + ', ' + from.y + ' → ' + to.x + ', ' + to.y,
        run: ({ from, to }, ctx) =>
          this.withPointer(ctx, async (nut, move, check) => {
            await move(from)
            check()
            this.button = 'left'
            nut.mouseToggle('down', this.button)
            await move(to)
          }),
      }),
      defineTool({
        name: 'mouse_scroll',
        description: 'Scroll inside the active supported app.',
        schema: point.extend({ amount: z.number().int().min(-8).max(8) }).strict(),
        risk: 'allow',
        summary: () => 'Scrolling the active app',
        run: (input, ctx) =>
          this.withPointer(ctx, async (nut, move, check) => {
            await move(input)
            check()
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
          this.perform(ctx, async (nut, title, foreground) => {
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
              foreground()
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
          this.perform(ctx, async (nut, title, foreground) => {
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
