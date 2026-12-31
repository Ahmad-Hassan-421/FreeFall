import { app, clipboard, Notification, shell } from 'electron'
import { constants } from 'node:fs'
import {
  link,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readdir,
  realpath,
  rename,
  rmdir,
  stat,
  unlink,
} from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { arch, platform, release, totalmem } from 'node:os'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { z } from 'zod'
import type { Storage } from '../../storage'
import { defineTool, looksSensitive, untrusted, type Context, type ToolOutput } from '../../agent/safety'
import { sensitiveWebAction, verifyWebUrl } from '../browser/urlPolicy'
import { browserExecutable, browserName } from './browserApps'
import { focusExistingApp } from '../desktop/native'

const run = promisify(execFile)
const empty = z.object({}).strict()
const file = z.string().trim().min(1).max(1024)
const message = z.string().trim().min(1).max(4000)
const textTypes = new Set(['.txt', '.md', '.csv', '.tsv', '.json', '.log', '.rst', '.yaml', '.yml'])
const previewTypes = new Set([...textTypes, '.pdf', '.docx', '.png', '.jpg', '.jpeg', '.webp'])
const privateSegment =
  /^(?:\.env(?:$|\.)|\.git$|\.aws$|\.ssh$|\.gnupg$|\.codex$|\.agents$|id_(?:rsa|ed25519)(?:$|\.)|credentials(?:$|\.)|.*\.(?:pem|pfx|key|p12)$)/i

function inside(root: string, target: string) {
  const diff = relative(root, target)
  return !isAbsolute(diff) && diff !== '..' && !diff.startsWith('..' + sep)
}

type Fingerprint = Awaited<ReturnType<typeof stat>>
function same(a: Fingerprint | undefined, b: Fingerprint | undefined) {
  return a === undefined
    ? b === undefined
    : Boolean(b && a.ino === b.ino && a.dev === b.dev && a.size === b.size && a.mtimeMs === b.mtimeMs)
}

class LocalFiles {
  constructor(private readonly storage: Storage) {}

  async roots() {
    await mkdir(this.storage.scratch, { recursive: true })
    const roots = [this.storage.scratch, ...this.storage.allowedFolders]
    return [
      ...new Set(
        (await Promise.all(roots.map((root) => realpath(root).catch(() => undefined)))).filter(
          (root): root is string => Boolean(root),
        ),
      ),
    ].sort((a, b) => b.length - a.length)
  }

  async path(input: string, missing = false) {
    if (
      input.includes('\0') ||
      /^[/\\]{2}/.test(input) ||
      (process.platform === 'win32' && /:/.test(input.replace(/^[a-z]:/i, '')))
    ) {
      throw new Error('Network, device, and alternate data stream paths are blocked.')
    }
    const full = resolve(this.storage.scratch, input)
    if (full.split(sep).some((part) => privateSegment.test(part)))
      throw new Error('This path is reserved for private files.')
    const root = (await this.roots()).find((root) => inside(root, full))
    if (!root) throw new Error('This path is outside your FreeFall folders. Add its folder in Settings.')
    const parts = relative(root, full).split(sep).filter(Boolean)
    if (!parts.length) return { full, details: await stat(root), isRoot: true }
    let current = root
    for (const [index, part] of parts.entries()) {
      current = join(current, part)
      try {
        const details = await lstat(current)
        if (details.isSymbolicLink() || !inside(root, await realpath(current)))
          throw new Error('Links and redirected paths are blocked.')
        if (index === parts.length - 1) return { full, details, isRoot: false }
        if (!details.isDirectory()) throw new Error('A parent path is not a directory.')
      } catch (error) {
        if (
          missing &&
          index === parts.length - 1 &&
          (error as NodeJS.ErrnoException).code === 'ENOENT'
        ) {
          return { full, details: undefined, isRoot: false }
        }
        throw error
      }
    }
    throw new Error('The path is unavailable.')
  }

  async search(
    input: { query: string; extension?: string; days?: number; folder?: string },
    signal: AbortSignal,
  ) {
    const roots = input.folder ? [(await this.path(input.folder)).full] : await this.roots()
    const queue = [...roots]
    const matches: string[] = []
    const visited = new Set<string>()
    let checked = 0
    const minDate = input.days ? Date.now() - input.days * 86400000 : 0
    const extension = input.extension
      ? '.' + input.extension.replace(/^\./, '').toLowerCase()
      : undefined
    while (queue.length && checked < 3500 && matches.length < 25) {
      signal.throwIfAborted()
      const folder = queue.shift()!
      if (visited.has(folder)) continue
      visited.add(folder)
      const entries = await readdir(folder, { withFileTypes: true }).catch(() => [])
      for (const entry of entries) {
        signal.throwIfAborted()
        if (++checked > 3500 || matches.length === 25) break
        if (entry.isSymbolicLink() || entry.name.startsWith('.') || privateSegment.test(entry.name))
          continue
        const full = join(folder, entry.name)
        if (entry.isDirectory()) {
          queue.push(full)
          continue
        }
        if (
          !entry.isFile() ||
          !entry.name.toLowerCase().includes(input.query.toLowerCase()) ||
          (extension && extname(entry.name).toLowerCase() !== extension)
        )
          continue
        const info = await this.path(full).catch(() => undefined)
        if (!info?.details?.isFile() || info.details.mtimeMs < minDate) continue
        matches.push(full)
      }
    }
    return {
      text: matches.length
        ? untrusted(matches.join('\n'), 'file search')
        : 'No matching files found in approved folders.',
    }
  }

  async read(input: string, ctx: Context) {
    const { full, details } = await this.path(input)
    const ext = extname(full).toLowerCase()
    if (
      !details?.isFile() ||
      details.size > 8 * 1024 * 1024 ||
      (!textTypes.has(ext) && !['.pdf', '.docx'].includes(ext))
    ) {
      throw new Error('Choose a text, PDF, or DOCX file under 8 MB.')
    }
    const handle = await open(full, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
    let content: Buffer
    try {
      const opened = await handle.stat()
      if (!same(details, opened)) throw new Error('The file changed before it could be read.')
      const buffer = Buffer.alloc(Math.min(opened.size, textTypes.has(ext) ? 16000 : 8 * 1024 * 1024))
      const { bytesRead } = await handle.read(buffer, 0, buffer.byteLength, 0)
      content = buffer.subarray(0, bytesRead)
    } finally {
      await handle.close()
    }
    ctx.signal.throwIfAborted()
    let text: string
    if (ext === '.docx') {
      const { extractRawText } = await import('mammoth')
      text = (await extractRawText({ buffer: content })).value
    } else if (ext === '.pdf') {
      const { PDFParse } = await import('pdf-parse')
      const reader = new PDFParse({ data: content, isEvalSupported: false, disableFontFace: true })
      try {
        text = (await reader.getText({ first: 6 })).text
      } finally {
        await reader.destroy()
      }
    } else {
      text = content.toString('utf8')
    }
    return { text: untrusted(this.storage.clean(text).slice(0, 3900), 'local file') }
  }

  async write(input: string, text: string, overwrite: boolean, ctx: Context) {
    const before = await this.path(input, true)
    if (
      !textTypes.has(extname(before.full).toLowerCase()) ||
      before.isRoot ||
      (before.details && (!overwrite || !before.details.isFile() || before.details.nlink !== 1))
    ) {
      throw new Error('Choose a new text file or explicitly request overwriting a regular text file.')
    }
    const approved = await ctx.permit(before.details ? 'confirm' : 'ordinary', {
      kind: 'risk',
      title: before.details ? 'Overwrite this file?' : 'Create this file?',
      detail: before.details
        ? 'Replace the existing contents.'
        : 'Save a new file in your allowed folder.',
      target: before.full,
    })
    if (!approved) return { text: 'The user declined the write.', failed: true }
    const after = await this.path(input, true)
    if (!same(before.details, after.details)) throw new Error('The destination changed before writing.')
    ctx.signal.throwIfAborted()
    const temp = await mkdtemp(join(dirname(after.full), '.freefall-'))
    const staging = join(temp, 'contents')
    try {
      const handle = await open(staging, 'wx', 0o600)
      try {
        await handle.writeFile(text, 'utf8')
        await handle.sync()
      } finally {
        await handle.close()
      }
      const current = await this.path(input, true)
      if (!same(current.details, after.details))
        throw new Error('The destination changed before writing.')
      ctx.signal.throwIfAborted()
      if (current.details) await rename(staging, current.full)
      else await link(staging, current.full)
    } finally {
      await unlink(staging).catch(() => undefined)
      await rmdir(temp).catch(() => undefined)
    }
    return { text: 'Saved ' + after.full }
  }

  async move(from: string, to: string, ctx: Context) {
    const source = await this.path(from)
    const dest = await this.path(to, true)
    if (!source.details?.isFile() || dest.details || source.isRoot || dest.isRoot) {
      throw new Error('Choose an existing file and an unused destination in your allowed folders.')
    }
    if (extname(source.full).toLowerCase() !== extname(dest.full).toLowerCase()) {
      throw new Error('Choose a destination with the same extension.')
    }
    const placeholder = await open(dest.full, 'wx', 0o600)
    const fingerprint = await placeholder.stat()
    await placeholder.close()
    try {
      const [currentSource, currentDest] = await Promise.all([this.path(from), this.path(to)])
      if (!same(source.details, currentSource.details) || !same(fingerprint, currentDest.details)) {
        throw new Error('A file changed before the move.')
      }
      ctx.signal.throwIfAborted()
      await rename(source.full, dest.full)
      return { text: 'Moved to ' + dest.full }
    } catch (error) {
      const current = await this.path(to).catch(() => undefined)
      if (same(fingerprint, current?.details)) {
        await unlink(dest.full).catch(() => undefined)
      }
      throw error
    }
  }

  async remove(input: string, ctx: Context) {
    const target = await this.path(input)
    if (!target.details?.isFile() || target.isRoot)
      throw new Error('Only regular files can be moved to Trash.')
    ctx.signal.throwIfAborted()
    await shell.trashItem(target.full)
    return { text: 'Moved ' + target.full + ' to Trash.' }
  }
}

type Installed = { name: string; path?: string; appId?: string }
const windowsApps: Record<string, string> = {
  notepad: 'Microsoft.WindowsNotepad_8wekyb3d8bbwe!App',
  calculator: 'Microsoft.WindowsCalculator_8wekyb3d8bbwe!App',
  settings: 'windows.immersivecontrolpanel_cw5n1h2txyewy!microsoft.windows.immersivecontrolpanel',
}

async function openDefaultBrowser() {
  try {
    await shell.openExternal('https://www.google.com/')
    return { text: 'Opened your default browser.' }
  } catch {
    for (const name of ['Google Chrome', 'Microsoft Edge', 'Mozilla Firefox', 'Brave'] as const) {
      const path = browserExecutable(name)
      if (path && !(await shell.openPath(path))) return { text: 'Opened ' + name + '.' }
    }
    throw new Error(
      'Windows could not launch its web browser. Check the browser under Default apps in system settings.',
    )
  }
}

async function openKnownApp(name: string) {
  const browser = browserName(name)
  if (browser) {
    const path = browserExecutable(browser)
    if (path) {
      const problem =
        process.platform === 'darwin'
          ? await shell.openPath(dirname(dirname(dirname(path))))
          : await shell.openPath(path)
      if (!problem) return { text: 'Opened ' + browser + '.' }
    }
  }
  if (process.platform !== 'win32') return
  const query = name.toLowerCase()
  if (/^(?:windows |system )?settings$/.test(query)) {
    await shell.openExternal('ms-settings:')
    return { text: 'Opened Windows Settings.' }
  }
  const windows = process.env.WINDIR ?? 'C:\\Windows'
  const builtIn: Record<string, string> = {
    'file explorer': join(windows, 'explorer.exe'),
    notepad: join(windows, 'System32', 'notepad.exe'),
    calculator: join(windows, 'System32', 'calc.exe'),
    paint: join(windows, 'System32', 'mspaint.exe'),
  }
  const path = Object.hasOwn(builtIn, query) ? builtIn[query] : undefined
  if (path && !(await shell.openPath(path))) return { text: 'Opened ' + name + '.' }
}

async function installedApps(): Promise<Installed[]> {
  if (process.platform === 'darwin') {
    const directories = [
      '/Applications',
      '/System/Applications',
      join(app.getPath('home'), 'Applications'),
    ]
    const entries = (
      await Promise.all(
        directories.map(async (folder) =>
          (await readdir(folder, { withFileTypes: true }).catch(() => []))
            .filter((entry) => entry.isDirectory() && entry.name.endsWith('.app'))
            .map(({ name }) => ({ name: basename(name, '.app'), path: join(folder, name) })),
        ),
      )
    ).flat()
    return entries
  }
  if (process.platform === 'win32') {
    const root = join(
      process.env.ProgramData ?? 'C:\\ProgramData',
      'Microsoft',
      'Windows',
      'Start Menu',
      'Programs',
    )
    const entries: Installed[] = Object.entries(windowsApps).map(([name, appId]) => ({ name, appId }))
    const knownLocations = [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(
      (value): value is string => Boolean(value),
    )
    const userMenu = join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs')
    const folders = [root, userMenu]
    while (folders.length && entries.length < 180) {
      const folder = folders.shift()!
      for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
        const path = join(folder, entry.name)
        if (entry.isDirectory()) folders.push(path)
        if (
          !entry.isFile() ||
          extname(path).toLowerCase() !== '.lnk' ||
          /uninstall|install|update|terminal|script|powershell|command prompt/i.test(entry.name)
        )
          continue
        try {
          const link = shell.readShortcutLink(path)
          if (
            link.args ||
            !knownLocations.some((location) => inside(location, link.target)) ||
            !/\.exe$/i.test(link.target) ||
            /(?:cmd|msiexec|wscript|setup|powershell|rundll32)\.exe$/i.test(link.target)
          )
            continue
          entries.push({ name: basename(path, '.lnk'), path: link.target })
        } catch {
          // A shortcut with no valid local target is ignored.
        }
      }
    }
    return entries
  }
  return []
}

export function localTools(
  storage: Storage,
  openChromeTab: (url: URL | undefined, ctx: Context) => Promise<ToolOutput | undefined>,
) {
  const files = new LocalFiles(storage)
  let apps: Awaited<ReturnType<typeof installedApps>> | undefined
  const appList = async () => (apps ??= await installedApps())
  return [
    defineTool({
      name: 'get_time',
      description: 'Get the current local time.',
      schema: empty,
      risk: 'allow',
      summary: () => 'Checking local time',
      run: () => ({
        text: new Date().toLocaleString(undefined, { dateStyle: 'full', timeStyle: 'long' }),
      }),
    }),
    defineTool({
      name: 'open_url',
      description:
        'Open a public website in the user’s regular Chrome. Set browser to default only if the user requested the system default browser.',
      schema: z
        .object({ url: z.string().url().max(2048), browser: z.enum(['chrome', 'default']).optional() })
        .strict(),
      risk: ({ url }) => (looksSensitive(url) ? 'deny' : sensitiveWebAction(url) ? 'confirm' : 'allow'),
      summary: ({ url }) => 'Opening ' + new URL(url).hostname,
      run: async ({ url, browser }, ctx) => {
        const target = await verifyWebUrl(url)
        ctx.signal.throwIfAborted()
        if (browser !== 'default') {
          const opened = await openChromeTab(target, ctx)
          if (opened) return opened
          if (browser === 'chrome') throw new Error('Google Chrome could not be located.')
        }
        await shell.openExternal(target.href)
        return { text: 'Opened ' + target.origin + ' in your default browser.' }
      },
    }),
    defineTool({
      name: 'open_default_browser',
      description: 'Launch the operating system default web browser when the user asks to open it.',
      schema: empty,
      risk: 'allow',
      summary: () => 'Opening your browser',
      run: () => openDefaultBrowser(),
    }),
    defineTool({
      name: 'list_apps',
      description: 'List installed apps FreeFall can launch.',
      schema: empty,
      risk: 'allow',
      summary: () => 'Listing installed apps',
      run: async () => ({
        text: [
          ...new Set([
            ...(['Google Chrome', 'Microsoft Edge', 'Mozilla Firefox', 'Brave'] as const).filter(
              browserExecutable,
            ),
            ...(await appList()).map(({ name }) => name),
          ]),
        ]
          .join(', ')
          .slice(0, 3500),
      }),
    }),
    defineTool({
      name: 'open_app',
      description: 'Open an installed application by display name.',
      schema: z.object({ name: z.string().trim().min(2).max(100) }).strict(),
      risk: 'allow',
      summary: ({ name }) => 'Opening ' + name,
      run: async ({ name }, ctx) => {
        ctx.signal.throwIfAborted()
        if (/^(?:default|web)?\s*browser$/i.test(name)) return openDefaultBrowser()
        if (browserName(name) === 'Google Chrome') {
          const visible = await openChromeTab(undefined, ctx)
          if (visible) return visible
        }
        const displayName =
          browserName(name) ?? (/^(?:windows|system) settings$/i.test(name) ? 'Settings' : name)
        if (focusExistingApp(displayName))
          return { text: 'Switched to your open ' + displayName + ' window.' }
        const known = await openKnownApp(name)
        if (known) return known
        const candidates = await appList()
        const query = name.toLowerCase()
        const match =
          candidates.find((item) => item.name.toLowerCase() === query) ??
          candidates.find((item) => item.name.toLowerCase().startsWith(query))
        if (!match) throw new Error('That app was not found. Try list_apps.')
        ctx.signal.throwIfAborted()
        if (match.name.toLowerCase() !== displayName.toLowerCase() && focusExistingApp(match.name))
          return { text: 'Switched to your open ' + match.name + ' window.' }
        if (match.appId) {
          const explorer = join(process.env.WINDIR ?? 'C:\\Windows', 'explorer.exe')
          const child = run(explorer, ['shell:AppsFolder\\' + match.appId], {
            timeout: 5000,
            windowsHide: true,
          })
          await child.catch((error: unknown) => {
            if (!(error instanceof Error && 'code' in error && error.code === 1)) throw error
          })
        } else if (match.path) {
          const fail = await shell.openPath(match.path)
          if (fail) throw new Error(fail)
        }
        return { text: 'Opened ' + match.name }
      },
    }),
    defineTool({
      name: 'search_files',
      description: 'Find files by filename, extension, or age in approved folders.',
      schema: z
        .object({
          query: z.string().max(120),
          extension: z.string().max(12).optional(),
          days: z.number().int().min(1).max(365).optional(),
          folder: file.optional(),
        })
        .strict(),
      risk: 'allow',
      summary: ({ query }) => 'Searching files ' + query,
      run: (input, ctx) => files.search(input, ctx.signal),
    }),
    defineTool({
      name: 'read_file',
      description: 'Read a text, PDF, or DOCX file in the approved workspace.',
      schema: z.object({ path: file }).strict(),
      risk: 'allow',
      summary: ({ path }) => 'Reading ' + path,
      run: ({ path }, ctx) => files.read(path, ctx),
    }),
    defineTool({
      name: 'open_file',
      description: 'Open a supported document or image in its default application.',
      schema: z.object({ path: file }).strict(),
      risk: 'allow',
      summary: ({ path }) => 'Opening ' + path,
      run: async ({ path }, ctx) => {
        const target = await files.path(path)
        if (!target.details?.isFile() || !previewTypes.has(extname(target.full).toLowerCase()))
          throw new Error('Choose a supported document or image.')
        ctx.signal.throwIfAborted()
        const error = await shell.openPath(target.full)
        if (error) throw new Error(error)
        return { text: 'Opened ' + target.full }
      },
    }),
    defineTool({
      name: 'write_file',
      description: 'Write a text file in an approved folder. Existing contents require approval.',
      schema: z
        .object({ path: file, text: z.string().max(16000), overwrite: z.boolean().optional() })
        .strict(),
      risk: ({ text }) => (looksSensitive(text) ? 'deny' : 'classify'),
      summary: ({ path }) => 'Writing ' + path,
      run: ({ path, text, overwrite }, ctx) => files.write(path, text, Boolean(overwrite), ctx),
    }),
    defineTool({
      name: 'move_file',
      description: 'Move a regular file to an unused path in approved folders.',
      schema: z.object({ from: file, to: file }).strict(),
      risk: 'confirm',
      summary: ({ from, to }) => from + ' → ' + to,
      run: ({ from, to }, ctx) => files.move(from, to, ctx),
    }),
    defineTool({
      name: 'rename_file',
      description: 'Rename a regular file within its existing approved folder.',
      schema: z
        .object({
          path: file,
          name: z
            .string()
            .trim()
            .min(1)
            .max(200)
            .regex(/^[^/\\:<>|?*"]+$/),
        })
        .strict(),
      risk: 'confirm',
      summary: ({ path, name }) => path + ' → ' + name,
      run: ({ path, name }, ctx) => files.move(path, join(dirname(path), name), ctx),
    }),
    defineTool({
      name: 'delete_file',
      description: 'Move a regular workspace file to Trash or the Recycle Bin.',
      schema: z.object({ path: file }).strict(),
      risk: 'confirm',
      summary: ({ path }) => 'Move to Trash: ' + path,
      run: ({ path }, ctx) => files.remove(path, ctx),
    }),
    defineTool({
      name: 'clipboard_read',
      description: 'Read and share the current clipboard text with the AI provider.',
      schema: empty,
      risk: 'confirm',
      summary: () => 'Share clipboard text',
      run: async () => {
        const text = storage.clean(await clipboard.readText()).slice(0, 4000)
        return {
          text: looksSensitive(text)
            ? 'Clipboard may contain sensitive information and was withheld.'
            : untrusted(text, 'clipboard'),
        }
      },
    }),
    defineTool({
      name: 'clipboard_write',
      description: 'Replace clipboard contents with text.',
      schema: z.object({ text: message }).strict(),
      risk: ({ text }) => (looksSensitive(text) ? 'deny' : 'confirm'),
      summary: ({ text }) => 'Copy to clipboard: ' + text.slice(0, 120),
      run: async ({ text }) => {
        await clipboard.writeText(text)
        return { text: 'Clipboard updated.' }
      },
    }),
    defineTool({
      name: 'system_info',
      description: 'Get basic operating system information.',
      schema: empty,
      risk: 'allow',
      summary: () => 'Checking system information',
      run: () => ({
        text:
          platform() +
          ' ' +
          release() +
          ' · ' +
          arch() +
          ' · ' +
          Math.round(totalmem() / 1073741824) +
          ' GB RAM',
      }),
    }),
    defineTool({
      name: 'notify',
      description: 'Show a local notification.',
      schema: z.object({ text: message }).strict(),
      risk: 'allow',
      summary: () => 'Showing a notification',
      run: ({ text }) => {
        new Notification({ title: 'FreeFall', body: storage.clean(text).slice(0, 180) }).show()
        return { text: 'Notification shown.' }
      },
    }),
    defineTool({
      name: 'ask_user',
      description: 'Ask the user a short non-sensitive clarification.',
      schema: z.object({ question: z.string().trim().min(1).max(350) }).strict(),
      risk: ({ question }) => (looksSensitive(question) ? 'deny' : 'classify'),
      summary: () => 'Asking for clarification',
      run: async ({ question }, ctx) => {
        const answer = await ctx.approve({
          kind: 'question',
          title: 'FreeFall has a question',
          detail: question,
        })
        return { text: answer.text ? storage.clean(answer.text) : 'The user declined to answer.' }
      },
    }),
    defineTool({
      name: 'ask_user_to_take_over',
      description: 'Pause so the user can perform a sensitive action themselves.',
      schema: z.object({ detail: z.string().trim().min(1).max(400) }).strict(),
      risk: 'classify',
      summary: () => 'Waiting for user take-over',
      run: async ({ detail }, ctx) => {
        const answer = await ctx.approve({ kind: 'takeover', title: 'You’re in control', detail })
        return {
          text:
            answer.decision === 'continue'
              ? 'The user continued. Verify the result without reading sensitive values.'
              : 'The user declined.',
        }
      },
    }),
  ]
}
