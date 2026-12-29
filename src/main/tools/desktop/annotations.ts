import { BrowserWindow, screen } from 'electron'
import { z } from 'zod'
import { defineTool } from '../../agent/safety'

const axis = z.number().int().min(0).max(1000)
const point = z.object({ x: axis, y: axis }).strict()
const label = z.string().trim().min(1).max(100)
const empty = z.object({}).strict()
const mark = z
  .object({
    shape: z.enum(['point', 'circle', 'line', 'note']),
    at: point,
    to: point.optional(),
    radius: z.number().int().min(12).max(240).optional(),
    label: label.optional(),
  })
  .strict()
  .refine(
    ({ shape, to, radius, label }) =>
      shape === 'line'
        ? Boolean(to)
        : shape === 'circle'
          ? Boolean(radius)
          : shape === 'note'
            ? Boolean(label)
            : true,
    'Provide an endpoint for a line, a radius for a circle, or text for a note.',
  )
type Mark = z.infer<typeof mark>

function xml(text: string) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

export class Annotations {
  window?: BrowserWindow
  private marks: Mark[] = []

  clear() {
    this.marks = []
    this.window?.destroy()
    this.window = undefined
  }

  private async show(item: Mark) {
    this.marks = [...this.marks.slice(-11), item]
    const display = screen.getPrimaryDisplay().bounds
    const { width, height } = display
    if (!this.window) {
      this.window = new BrowserWindow({
        ...display,
        show: false,
        frame: false,
        transparent: true,
        focusable: false,
        skipTaskbar: true,
        hasShadow: false,
        resizable: false,
        fullscreenable: false,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
      })
      this.window.setIgnoreMouseEvents(true)
      this.window.setAlwaysOnTop(true, 'screen-saver')
    }
    const window = this.window
    window.setBounds(display)
    const drawings = this.marks
      .map((mark) => {
        const x = (mark.at.x * width) / 1000
        const y = (mark.at.y * height) / 1000
        const painter = ' stroke="#ff9a58" stroke-width="4" fill="none"'
        const shape =
          mark.shape === 'line'
            ? '<line x1="' +
              x +
              '" y1="' +
              y +
              '" x2="' +
              (mark.to!.x * width) / 1000 +
              '" y2="' +
              (mark.to!.y * height) / 1000 +
              '" marker-end="url(#arrow)"' +
              painter +
              '/>'
            : mark.shape === 'circle'
              ? '<circle cx="' +
                x +
                '" cy="' +
                y +
                '" r="' +
                (mark.radius! * Math.min(width, height)) / 1000 +
                '"' +
                painter +
                '/>'
              : mark.shape === 'point'
                ? '<circle cx="' +
                  x +
                  '" cy="' +
                  y +
                  '" r="10" fill="#ff9a58" stroke="#111d33" stroke-width="3"/>'
                : ''
        const text = mark.label
          ? '<text x="' +
            Math.max(16, Math.min(width - 16, x + (x < width / 2 ? 18 : -18))) +
            '" y="' +
            Math.max(22, Math.min(height - 10, y - 15)) +
            '" text-anchor="' +
            (x < width / 2 ? 'start' : 'end') +
            '">' +
            xml(mark.label) +
            '</text>'
          : ''
        return shape + text
      })
      .join('')
    const html =
      '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'">' +
      '<style>body{margin:0;overflow:hidden}svg{display:block}text{font:700 20px system-ui;fill:white;stroke:#111d33;stroke-width:7;stroke-linejoin:round;paint-order:stroke fill}</style>' +
      '<svg width="' +
      width +
      '" height="' +
      height +
      '"><defs><marker id="arrow" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto"><path d="M0 0 L7 3.5 L0 7 Z" fill="#ff9a58"/></marker></defs>' +
      drawings +
      '</svg>'
    await window.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html))
    if (this.window === window && !window.isDestroyed()) window.showInactive()
  }

  tools() {
    return [
      defineTool({
        name: 'annotate_screen',
        description:
          'Draw a pointer, circle, arrow or note on the primary screen when the user requests guidance. Use screenshot coordinates from 0–1000.',
        schema: mark,
        risk: 'allow',
        summary: () => 'Marking the screen',
        run: async (input, ctx) => {
          ctx.signal.throwIfAborted()
          await this.show(input)
          return {
            text: 'The guidance appears on the screen. The user can clear it from the widget menu.',
          }
        },
      }),
      defineTool({
        name: 'clear_annotations',
        description: 'Clear FreeFall’s visible screen annotations.',
        schema: empty,
        risk: 'allow',
        summary: () => 'Clearing screen annotations',
        run: () => {
          this.clear()
          return { text: 'Screen annotations cleared.' }
        },
      }),
    ]
  }
}
