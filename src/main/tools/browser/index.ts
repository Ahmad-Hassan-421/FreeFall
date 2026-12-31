import { z } from 'zod'
import {
  defineTool,
  looksSensitive,
  untrusted,
  type ActionRisk,
  type Context,
  type ToolOutput,
} from '../../agent/safety'
import { launchChrome } from '../local/browserApps'
import { ChromeBridge } from './bridge'
import { sensitiveWebAction, verifyWebUrl } from './urlPolicy'

const empty = z.object({}).strict()
const urlSchema = z.string().url().max(2048)
const ref = z.number().int().min(1).max(250)
const field = z.string().trim().min(1).max(1000)
const tabSchema = z.object({ url: urlSchema })
const pageSchema = z.object({
  marker: z.uuid(),
  title: z.string().max(160),
  excerpt: z.string().max(3300),
  items: z.array(z.string().max(190)).max(26),
  more: z.boolean(),
})
const controlSchema = z.object({
  label: z.string().max(140),
  href: z.string().max(2048),
  role: z.string().max(100),
  fingerprint: z.string().max(2600),
  sensitive: z.boolean(),
  destructive: z.boolean(),
  submit: z.boolean(),
  typeable: z.boolean(),
  download: z.boolean(),
})

function displayUrl(url: URL) {
  return url.origin + url.pathname
}

export class AgentBrowser {
  private page?: { url: string; marker: string }

  constructor(
    private readonly bridge: ChromeBridge,
    private readonly openVisibly?: (url: URL, ctx: Context) => Promise<ToolOutput | undefined>,
  ) {}

  private async tab(signal: AbortSignal) {
    const tab = tabSchema.parse(await this.bridge.request({ action: 'tab' }, signal))
    return verifyWebUrl(tab.url)
  }

  async bringForward() {
    if (this.bridge.state !== 'connected') return
    await this.bridge.request({ action: 'focus' }, AbortSignal.timeout(1500)).catch(() => undefined)
  }

  async openTab(url: URL, signal: AbortSignal) {
    signal.throwIfAborted()
    if (this.bridge.canOpenTab) {
      const opened = await this.bridge.request({ action: 'open-tab', target: url.href }, signal)
      if (opened !== true) throw new Error('Chrome could not open a tab in the connected window.')
      return 'Opened ' + displayUrl(url) + ' in a new tab in your connected Chrome window.'
    }
    if (await launchChrome(url.href)) return 'Opened ' + displayUrl(url) + ' in Chrome.'
  }

  private async navigate(input: string, ctx: Context) {
    const target = await verifyWebUrl(input)
    this.page = undefined
    ctx.signal.throwIfAborted()
    const visible = await this.openVisibly?.(target, ctx)
    if (visible) return visible
    if (this.bridge.state === 'connected') {
      const tab = await this.tab(ctx.signal).catch(() => undefined)
      if (tab?.origin === target.origin) {
        await this.bridge.request({ action: 'navigate', url: tab.href, target: target.href }, ctx.signal)
        return { text: 'Opened ' + displayUrl(target) + ' in the connected Chrome tab.' }
      }
    }
    const opened = await this.openTab(target, ctx.signal)
    if (!opened) throw new Error('Google Chrome could not be located.')
    return {
      text: opened + ' To read or click in this tab, choose Connect this tab in FreeFall Chrome Link.',
    }
  }

  private async control(
    action: 'click' | 'fill' | 'select',
    reference: number,
    ctx: Context,
    value?: string,
  ) {
    const url = await this.tab(ctx.signal)
    if (!this.page || this.page.url !== url.href)
      throw new Error('Read the connected page before selecting a control.')
    const target = { url: url.href, marker: this.page.marker, ref: reference }
    const info = controlSchema.parse(
      await this.bridge.request({ action: 'inspect', ...target }, ctx.signal),
    )
    if (
      info.sensitive ||
      info.download ||
      looksSensitive(info.label) ||
      (value && looksSensitive(value))
    )
      throw new Error(
        'This control requires user takeover. FreeFall does not enter credentials or download files from a signed-in tab.',
      )
    if (info.href) await verifyWebUrl(info.href)
    if (action === 'fill' && !info.typeable) throw new Error('Choose an editable field from the page.')
    const dangerous =
      info.destructive || info.submit || Boolean(info.href && sensitiveWebAction(info.href))
    const risk: ActionRisk = dangerous
      ? 'confirm'
      : action === 'click' && (info.href || ['summary', 'tab'].includes(info.role))
        ? 'allow'
        : action === 'click'
          ? 'confirm'
          : 'ordinary'
    const allowed = await ctx.permit(risk, {
      kind: 'risk',
      title: action === 'click' ? 'Approve Chrome click?' : 'Approve Chrome edit?',
      detail: dangerous
        ? 'This control may submit, publish, or make a sensitive change in your signed-in tab.'
        : 'FreeFall will use this control in your connected Chrome tab.',
      target: [info.label, displayUrl(url), value?.slice(0, 80)].filter(Boolean).join(' · '),
      allowTakeover: true,
    })
    if (!allowed)
      return { text: 'The user declined this Chrome action. Do not repeat it.', failed: true }
    await this.bridge.request(
      { action, ...target, value, fingerprint: info.fingerprint, deadline: Date.now() + 2400 },
      ctx.signal,
    )
    this.page = undefined
    return {
      text:
        action === 'click'
          ? 'Clicked ' + info.label + '. Read the new page to verify.'
          : 'Updated ' + info.label + '.',
    }
  }

  tools() {
    return [
      defineTool({
        name: 'browser_navigate',
        description:
          'Open a public website in the regular signed-in Chrome. For work inside it, the user connects that tab.',
        schema: z.object({ url: urlSchema }).strict(),
        risk: ({ url }) =>
          looksSensitive(url) ? 'deny' : sensitiveWebAction(url) ? 'confirm' : 'allow',
        summary: ({ url }) => 'Opening ' + new URL(url).hostname + ' in Chrome',
        run: ({ url }, ctx) => this.navigate(url, ctx),
      }),
      defineTool({
        name: 'browser_search',
        description: 'Search Google or YouTube in the user’s regular Chrome.',
        schema: z
          .object({ site: z.enum(['google', 'youtube']), query: z.string().trim().min(1).max(500) })
          .strict(),
        risk: ({ query }) => (looksSensitive(query) ? 'deny' : 'allow'),
        summary: ({ site }) => 'Searching ' + site + ' in Chrome',
        run: ({ site, query }, ctx) =>
          this.navigate(
            (site === 'google'
              ? 'https://www.google.com/search?q='
              : 'https://www.youtube.com/results?search_query=') + encodeURIComponent(query),
            ctx,
          ),
      }),
      defineTool({
        name: 'browser_read_page',
        description:
          'Read visible text and numbered controls in the Chrome tab the user connected. If there is no connection, tell the user to select Connect this tab in the FreeFall extension.',
        schema: z.object({ offset: z.number().int().min(0).max(224).optional() }).strict(),
        risk: 'allow',
        summary: () => 'Reading the connected Chrome tab',
        run: async ({ offset = 0 }, ctx) => {
          const url = await this.tab(ctx.signal)
          const read = pageSchema.parse(
            await this.bridge.request({ action: 'read', url: url.href, offset }, ctx.signal),
          )
          this.page = { url: url.href, marker: read.marker }
          return {
            text: untrusted(
              [
                read.title,
                displayUrl(url),
                read.excerpt,
                ...read.items,
                ...(read.more ? ['Read with offset ' + (offset + 26) + ' for more controls.'] : []),
              ]
                .join('\n')
                .slice(0, 4800),
              'connected Chrome tab',
            ),
          }
        },
      }),
      defineTool({
        name: 'browser_click',
        description: 'Click a numbered control in the connected Chrome tab. Read first.',
        schema: z.object({ ref }).strict(),
        risk: 'classify',
        summary: ({ ref }) => 'Inspecting Chrome control ' + ref,
        run: ({ ref }, ctx) => this.control('click', ref, ctx),
      }),
      defineTool({
        name: 'browser_type',
        description:
          'Fill a numbered ordinary Chrome text field. Credential fields require user takeover. Does not submit forms.',
        schema: z.object({ ref, text: field }).strict(),
        risk: 'classify',
        summary: ({ ref }) => 'Inspecting Chrome field ' + ref,
        run: ({ ref, text }, ctx) => this.control('fill', ref, ctx, text),
      }),
      defineTool({
        name: 'browser_select',
        description: 'Select a visible dropdown option using the numbered Chrome control.',
        schema: z.object({ ref, option: field }).strict(),
        risk: 'classify',
        summary: ({ ref }) => 'Inspecting Chrome dropdown ' + ref,
        run: ({ ref, option }, ctx) => this.control('select', ref, ctx, option),
      }),
      defineTool({
        name: 'browser_scroll',
        description: 'Scroll the connected Chrome tab.',
        schema: z.object({ direction: z.enum(['up', 'down']) }).strict(),
        risk: 'allow',
        summary: () => 'Scrolling the connected tab',
        run: async ({ direction }, ctx) => {
          const url = await this.tab(ctx.signal)
          await this.bridge.request({ action: 'scroll', url: url.href, direction }, ctx.signal)
          return { text: 'Scrolled ' + direction + '.' }
        },
      }),
      defineTool({
        name: 'browser_back',
        description: 'Go back in the connected Chrome tab.',
        schema: empty,
        risk: 'allow',
        summary: () => 'Going back in Chrome',
        run: async (_, ctx) => {
          const url = await this.tab(ctx.signal)
          this.page = undefined
          await this.bridge.request({ action: 'back', url: url.href }, ctx.signal)
          return { text: 'Went back. Connect the tab again if Chrome ended access at the new site.' }
        },
      }),
    ]
  }
}
