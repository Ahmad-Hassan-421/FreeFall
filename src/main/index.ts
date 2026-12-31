import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  nativeTheme,
  screen,
  session,
  shell,
  systemPreferences,
} from 'electron'
import { open, realpath, stat } from 'node:fs/promises'
import { isAbsolute, join, parse } from 'node:path'
import { randomBytes } from 'node:crypto'
import { platform, release } from 'node:os'
import {
  requestSchema,
  type Activity,
  type Approval,
  type Conversation,
  type Provider,
  type Result,
  type Snapshot,
  type Status,
} from '../shared/contracts'
import { AIClient, eligibleModel, providerName } from './ai/client'
import { Voice } from './ai/voice'
import { quotaDay, Router } from './ai/router'
import { Runner } from './agent/runner'
import { directCommand } from './agent/direct'
import { friendlyError, type Context } from './agent/safety'
import { systemPrompt } from './agent/systemPrompt'
import { Storage } from './storage'
import { AgentBrowser } from './tools/browser'
import { ChromeBridge } from './tools/browser/bridge'
import { Desktop, permissions } from './tools/desktop'
import { localTools } from './tools/local'
import { Annotations } from './tools/desktop/annotations'
import { launchChrome } from './tools/local/browserApps'
import { Updates } from './updater'
import { Windows } from './windows'

const modifier = process.platform === 'darwin' ? 'Command' : 'Control'
const preferredStop = modifier + '+Shift+Escape'
const alternateStop = modifier + '+Alt+Escape'

if (process.platform === 'win32') app.setAppUserModelId('com.ahmadhassan.freefall')
app.setName('FreeFall')
const profile =
  app.commandLine.getSwitchValue('user-data-dir') ||
  (!app.isPackaged ? process.env.FREEFALL_TEST_USER_DATA : undefined)
if (profile && isAbsolute(profile)) app.setPath('userData', profile)

async function launch() {
  const storage = new Storage()
  await storage.loadLocalMemory()
  const ai = new AIClient((provider) => storage.key(provider))
  const voice = new Voice(() => storage.key('gemini'))
  const bridge = new ChromeBridge(
    () => storage.chromeCode(),
    () => publish(),
  )
  const annotations = new Annotations()
  const updates = new Updates(() => publish())
  let closing = false
  let quitReady = false
  let task: Promise<void> | undefined
  let pendingText: string | undefined
  let activeShortcut: string | undefined
  let approval: Approval | undefined
  let active: Conversation | undefined
  let provider: Provider | undefined
  let status: Status = 'ready'
  let label = 'Ready'
  let lastEscape = 0
  let escapeRegistered = false
  let commandDisplay = process.platform === 'darwin' ? '⌘⇧Space' : 'Ctrl+Shift+Space'
  let stopDisplay = process.platform === 'darwin' ? '⌘⇧Esc' : 'Ctrl+Shift+Esc'
  let history: Conversation[] | undefined
  let observed: Activity[] = []
  let mic:
    { owner: Electron.WebContents; expires: NodeJS.Timeout; controller: AbortController } | undefined
  let voicePhase: Snapshot['voicePhase'] = 'idle'
  let voiceRequest = 0
  let speaking: AbortController | undefined
  let spokenId: string | undefined
  let linkOnClipboard: string | undefined
  let clearLinkTimer: NodeJS.Timeout | undefined

  const router = new Router(ai, (attempt, model) => {
    provider = attempt
    if (storage.key(attempt) && eligibleModel(attempt, model))
      storage.count(attempt, quotaDay(attempt).day, true)
    label = 'Waiting for ' + providerName(attempt) + '…'
    if (attempt !== storage.settings.provider)
      observed = [
        {
          id: -Date.now(),
          at: Date.now(),
          tool: 'failsafe',
          summary: 'Switching to ' + providerName(attempt),
          model,
          provider: attempt,
        },
      ]
    publish()
  })
  const areas = new Windows(storage, snapshot, {
    stop,
    powerOff: () => app.quit(),
    newTask: () => showCommand(),
    clearAnnotations: () => annotations.clear(),
    commandHidden: cancelVoice,
  })
  const desktop = new Desktop((run) => areas.hideForCapture(run, annotations.window), storage)
  const openChromeVisibly = (url: URL | undefined, ctx: Context) =>
    desktop.openChrome(url, ctx, () => browser.bringForward())
  const browser: AgentBrowser = new AgentBrowser(bridge, openChromeVisibly)
  const runner = new Runner(
    storage,
    router,
    [
      ...localTools(storage, async (url, ctx) => {
        const visible = await openChromeVisibly(url, ctx)
        if (visible || !url) return visible
        const text = await browser.openTab(url, ctx.signal)
        return text ? { text } : undefined
      }),
      ...browser.tools(),
      ...desktop.tools(),
      ...annotations.tools(),
    ],
    () => {
      const { width, height } = screen.getPrimaryDisplay().size
      return systemPrompt(platform() + ' ' + release(), width + '×' + height)
    },
    (update) => {
      status = update.status
      label = update.label
      active = update.active
      provider = update.provider
      approval = update.approval
      if (active && active.status !== 'running') {
        history = undefined
        desktop.clearPointer()
      }
      if (approval && !closing) areas.approval()
      publish()
    },
    () => browser.bringForward(),
  )

  function snapshot(details = false): Snapshot {
    const usage = Object.fromEntries(
      (['gemini', 'openrouter'] as const).map((provider) => {
        const { day, reset } = quotaDay(provider)
        return [
          provider,
          { count: storage.count(provider, day), reset, cooldown: router.cooldown(provider) },
        ]
      }),
    ) as Snapshot['usage']
    const shownActive = active
      ? { ...active, actions: [...active.actions.slice(-80), ...observed] }
      : undefined
    return {
      status,
      label,
      provider,
      approval,
      enabled: !closing,
      active: shownActive,
      failsafe: Boolean(provider && provider !== storage.settings.provider),
      history: details ? (history ??= storage.history()) : [],
      settings: storage.settings,
      allowedFolders: storage.allowedFolders,
      scratch: storage.scratch,
      routines: details ? storage.routines() : [],
      keys: { gemini: storage.masked('gemini'), openrouter: storage.masked('openrouter') },
      usage,
      update: updates.state,
      chrome: bridge.state,
      voicePhase,
      platform: process.platform,
      onboarding: !storage.get('onboarded', false),
      permissions: permissions(),
      shortcut: commandDisplay,
      killShortcut: stopDisplay,
    }
  }

  function publish() {
    if (closing) return
    const busy = runner.running || status === 'working'
    if (busy && !escapeRegistered) {
      escapeRegistered = globalShortcut.register('Escape', () => {
        const now = Date.now()
        if (now - lastEscape < 650) stop()
        else if (approval) runner.decide(approval.id, { decision: 'deny' })
        lastEscape = now
      })
    }
    if (!busy && escapeRegistered) {
      globalShortcut.unregister('Escape')
      escapeRegistered = false
      lastEscape = 0
    }
    areas.publish()
  }

  function stop() {
    cancelVoice()
    pendingText = undefined
    runner.stop()
    void desktop.release()
    if (!runner.running) {
      status = 'ready'
      label = 'Ready'
    }
    publish()
  }

  function showCommand(toggle = false) {
    if (!closing) areas.showCommand(toggle)
  }

  function registerShortcut() {
    const style = storage.settings.shortcutStyle
    const shortcut = modifier + (style === 'alt' ? '+Alt+Space' : '+Shift+Space')
    if (activeShortcut === shortcut) return
    if (!globalShortcut.register(shortcut, () => showCommand(true))) {
      if (!activeShortcut) commandDisplay = 'Available from the tray'
      return
    }
    if (activeShortcut) globalShortcut.unregister(activeShortcut)
    activeShortcut = shortcut
    commandDisplay =
      process.platform === 'darwin'
        ? style === 'alt'
          ? '⌘⌥Space'
          : '⌘⇧Space'
        : style === 'alt'
          ? 'Ctrl+Alt+Space'
          : 'Ctrl+Shift+Space'
  }

  function start(text: string, redirect = false) {
    if (closing) throw new Error('FreeFall is shutting down.')
    const direct = directCommand(text)
    if (!direct && !storage.get('onboarded', false)) {
      areas.showPanel('onboarding')
      throw new Error('Finish setup before sending an AI command.')
    }
    if (!direct && !storage.key('gemini') && !storage.key('openrouter')) {
      areas.showPanel('settings')
      throw new Error('Add a Gemini or OpenRouter key for AI tasks.')
    }
    speaking?.abort()
    if (task) {
      if (!redirect) throw new Error('Stop or redirect the current task first.')
      pendingText = text
      runner.stop()
      return
    }
    observed = []
    task = runner
      .run(text, direct)
      .catch((error: unknown) => {
        status = 'error'
        label = friendlyError(error)
        publish()
      })
      .finally(() => {
        task = undefined
        const next = pendingText
        pendingText = undefined
        if (next && !closing) {
          try {
            start(next)
          } catch (error) {
            status = 'error'
            label = friendlyError(error)
            publish()
          }
        }
      })
  }

  function loginSetting() {
    if (app.isPackaged && process.platform !== 'linux') {
      app.setLoginItemSettings({ openAtLogin: storage.settings.launchAtLogin })
    }
  }

  function colorSetting() {
    nativeTheme.themeSource = storage.settings.appearance
  }

  async function chooseFolder(owner: BrowserWindow | null, scratch: boolean) {
    const opts: Electron.OpenDialogOptions = {
      title: scratch ? 'Choose the FreeFall scratch folder' : 'Allow a folder in FreeFall',
      properties: ['openDirectory', 'createDirectory'],
    }
    const result = owner ? await dialog.showOpenDialog(owner, opts) : await dialog.showOpenDialog(opts)
    if (result.canceled || !result.filePaths.length) return
    const path = await realpath(result.filePaths[0])
    const { root } = parse(path)
    if (
      path === root ||
      /^[/\\]{2}/.test(path) ||
      /(?:^|[\\/])(?:\.git|\.ssh|\.aws|\.codex)(?:$|[\\/])/i.test(path)
    ) {
      throw new Error('Choose a specific local folder for FreeFall.')
    }
    if (scratch) storage.set('scratch', path)
    else storage.set('folders', [...new Set([...storage.allowedFolders, path])])
  }

  async function importEnvironment(owner: BrowserWindow | null) {
    const options: Electron.OpenDialogOptions = {
      title: 'Import Gemini and OpenRouter keys',
      properties: ['openFile'],
      defaultPath: app.getPath('documents'),
      filters: [
        { name: 'Environment files', extensions: ['env', 'txt'] },
        { name: 'All files', extensions: ['*'] },
      ],
    }
    const selection = owner
      ? await dialog.showOpenDialog(owner, options)
      : await dialog.showOpenDialog(options)
    if (selection.canceled || !selection.filePaths.length) return
    const path = selection.filePaths[0]
    const info = await stat(path)
    if (!info.isFile() || info.size > 65536) throw new Error('Select a small .env or .env.txt file.')
    const file = await open(path, 'r')
    try {
      const buffer = Buffer.alloc(65537)
      const { bytesRead } = await file.read(buffer, 0, buffer.byteLength, 0)
      if (bytesRead > 65536) throw new Error('The environment file is too large.')
      storage.importKeys(buffer.subarray(0, bytesRead))
    } finally {
      await file.close()
    }
  }

  async function confirm(owner: BrowserWindow | null, title: string, detail: string, button: string) {
    const options: Electron.MessageBoxOptions = {
      type: 'question',
      title: 'FreeFall',
      message: title,
      detail,
      buttons: ['Cancel', button],
      cancelId: 0,
      defaultId: 0,
      noLink: true,
    }
    const response = owner
      ? await dialog.showMessageBox(owner, options)
      : await dialog.showMessageBox(options)
    return response.response === 1
  }

  async function authorizeVoice(owner: BrowserWindow | null) {
    if (!storage.key('gemini')) throw new Error('Add a Gemini key in Settings to use voice.')
    if (storage.get('cloudVoiceConsent', false)) return true
    if (
      !(await confirm(
        owner,
        'Use Gemini for voice?',
        'FreeFall sends each recorded command and the text of any spoken reply or preview to Google Gemini. It uses your Gemini key. You can turn voice features off in Settings.',
        'Enable voice',
      ))
    )
      return false
    if (closing) return false
    storage.set('cloudVoiceConsent', true)
    return true
  }

  function cancelVoice() {
    voiceRequest++
    if (mic) {
      clearTimeout(mic.expires)
      mic.controller.abort(new Error('Voice session ended.'))
      if (!mic.owner.isDestroyed()) mic.owner.setBackgroundThrottling(true)
      mic = undefined
      voicePhase = 'idle'
      publish()
    }
    speaking?.abort(new Error('Voice playback canceled.'))
  }

  async function speak(text: string) {
    speaking?.abort()
    const current = new AbortController()
    speaking = current
    try {
      return await voice.speak(storage.clean(text), storage.settings.replyVoice, current.signal)
    } catch (error) {
      if (!current.signal.aborted) throw error
      return undefined
    } finally {
      if (speaking === current) speaking = undefined
    }
  }

  async function clearChromeClipboard(code = linkOnClipboard) {
    if (!code || linkOnClipboard !== code) return
    clearTimeout(clearLinkTimer)
    linkOnClipboard = undefined
    if ((await clipboard.readText()) === code) await clipboard.clear()
  }

  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(
      permission === 'media' &&
        mic?.owner === contents &&
        voicePhase === 'recording' &&
        details.isMainFrame &&
        'mediaTypes' in details &&
        details.mediaTypes?.length === 1 &&
        details.mediaTypes[0] === 'audio',
    )
  })
  session.defaultSession.setPermissionCheckHandler(
    (contents, permission, _origin, details) =>
      permission === 'media' &&
      Boolean(mic && mic.owner === contents) &&
      voicePhase === 'recording' &&
      details.isMainFrame &&
      details.mediaType === 'audio',
  )

  ipcMain.handle('freefall:request', async (event, payload: unknown): Promise<Result> => {
    if (!areas.owns(event.sender) || !event.senderFrame || event.senderFrame.parent)
      return { ok: false, error: 'Invalid window.' }
    const parsed = requestSchema.safeParse(payload)
    if (!parsed.success) return { ok: false, error: 'Invalid request.' }
    const request = parsed.data
    const owner = BrowserWindow.fromWebContents(event.sender)
    try {
      switch (request.type) {
        case 'snapshot':
          return { ok: true, snapshot: snapshot(areas.isPanel(event.sender)) }
        case 'toggle':
          showCommand(!runner.running)
          break
        case 'menu':
          areas.showMenu()
          break
        case 'hide-command':
          areas.hideCommand()
          break
        case 'show-settings':
          areas.showPanel('settings')
          break
        case 'show-history':
          areas.showPanel('history')
          break
        case 'main-close':
          areas.closePanel()
          break
        case 'stop':
          stop()
          break
        case 'drag':
          areas.drag(request.stage, request.x, request.y)
          return { ok: true }
        case 'start':
        case 'redirect-task':
          start(request.text, request.type === 'redirect-task')
          break
        case 'power-off':
          app.quit()
          return { ok: true }
        case 'clear-annotations':
          annotations.clear()
          break
        case 'check-update':
          await updates.check()
          break
        case 'download-update':
          await updates.download()
          break
        case 'install-update':
          if (task) throw new Error('Stop the current task before installing the update.')
          if (updates.state.phase !== 'ready') throw new Error('Download the update first.')
          if (
            await confirm(
              owner,
              'Restart to install FreeFall?',
              'FreeFall will reopen after the update.',
              'Restart and install',
            )
          ) {
            areas.quit()
            updates.install()
          }
          break
        case 'start-voice': {
          if (!areas.isCommand(event.sender) || !storage.settings.voiceEnabled || mic)
            throw new Error('Open the command box and enable microphone commands in Settings.')
          const requestId = ++voiceRequest
          if (!(await authorizeVoice(owner))) return { ok: false, error: 'Voice setup canceled.' }
          if (
            (process.platform === 'win32' || process.platform === 'darwin') &&
            ['denied', 'restricted'].includes(systemPreferences.getMediaAccessStatus('microphone'))
          ) {
            throw new Error(
              'Microphone access is blocked. Open Settings → Voice and allow microphone access in your system settings.',
            )
          }
          if (closing || !owner?.isVisible() || mic || requestId !== voiceRequest)
            return { ok: false, error: 'Voice command canceled.' }
          speaking?.abort()
          mic = {
            owner: event.sender,
            controller: new AbortController(),
            expires: setTimeout(cancelVoice, 300000),
          }
          mic.owner.setBackgroundThrottling(false)
          voicePhase = 'recording'
          break
        }
        case 'cancel-voice':
          if (areas.isCommand(event.sender)) cancelVoice()
          break
        case 'finish-voice': {
          const current = mic
          if (!current || current.owner !== event.sender || voicePhase !== 'recording')
            throw new Error('Start a new voice session from the command box.')
          if (approval) return { ok: true }
          current.expires.refresh()
          voicePhase = 'transcribing'
          publish()
          try {
            const text = await voice.transcribe(request.audio, current.controller.signal, 'audio/wav')
            current.controller.signal.throwIfAborted()
            if (!text) return { ok: true }
            if (/^(?:stop listening|end (?:the )?voice session)[.!?]*$/i.test(text)) {
              cancelVoice()
              return { ok: true }
            }
            if (storage.settings.voiceAutoSend) {
              if (approval)
                return { ok: true, text, notice: 'Finish the approval before issuing another command.' }
              if (/^(?:stop|stop (?:the )?(?:current )?task)[.!?]*$/i.test(text)) {
                pendingText = undefined
                runner.stop()
                desktop.release()
                return { ok: true, text, submitted: true }
              }
              try {
                start(text, Boolean(task))
                return { ok: true, text, submitted: true }
              } catch (error) {
                return { ok: true, text, notice: friendlyError(error) }
              }
            }
            return { ok: true, text }
          } finally {
            if (mic === current) {
              voicePhase = 'recording'
            }
            publish()
          }
        }
        case 'preview-voice':
          if (!areas.isPanel(event.sender)) throw new Error('Open Settings to preview a voice.')
          if (!(await authorizeVoice(owner))) return { ok: true }
          return { ok: true, audio: await speak('Hi, I’m FreeFall. What would you like to do today?') }
        case 'speak-reply':
          if (
            closing ||
            !areas.isCommand(event.sender) ||
            !owner?.isVisible() ||
            voicePhase === 'transcribing' ||
            approval ||
            !storage.settings.spokenReplies ||
            !storage.get('cloudVoiceConsent', false) ||
            active?.id !== request.id ||
            active.status !== 'complete' ||
            active.localOnly ||
            !active.answer ||
            spokenId === active.id
          )
            return { ok: true }
          spokenId = active.id
          return { ok: true, audio: await speak(active.answer) }
        case 'chrome-extension-folder': {
          if (!areas.isPanel(event.sender)) throw new Error('Open Chrome setup in Settings.')
          const error = await shell.openPath(
            join(app.isPackaged ? process.resourcesPath : app.getAppPath(), 'chrome-extension'),
          )
          if (error) throw new Error(error)
          break
        }
        case 'chrome-extension-page':
          if (!areas.isPanel(event.sender)) throw new Error('Open Chrome setup in Settings.')
          if (!(await launchChrome('chrome://extensions/')))
            throw new Error('Google Chrome could not be located.')
          break
        case 'chrome-copy-code': {
          if (!areas.isPanel(event.sender)) throw new Error('Open Chrome setup in Settings.')
          const code = storage.chromeCode() ?? 'ff-link-' + randomBytes(32).toString('base64url')
          await bridge.start()
          storage.setChromeCode(code)
          linkOnClipboard = code
          await clipboard.writeText(code)
          clearTimeout(clearLinkTimer)
          clearLinkTimer = setTimeout(
            () => void clearChromeClipboard(code).catch(() => undefined),
            90000,
          ).unref()
          break
        }
        case 'chrome-disconnect':
          if (!areas.isPanel(event.sender)) throw new Error('Open Chrome setup in Settings.')
          bridge.disconnect()
          break
        case 'answer': {
          const decisions: Record<Approval['kind'], string[]> = {
            risk: ['approve', 'deny', 'takeover'],
            question: ['continue', 'deny'],
            takeover: ['continue', 'deny'],
            limit: ['continue', 'deny'],
          }
          if (
            !approval ||
            !decisions[approval.kind].includes(request.decision) ||
            (request.decision === 'takeover' && !approval.allowTakeover) ||
            (request.text && approval.kind !== 'question') ||
            !runner.decide(request.id, { decision: request.decision, text: request.text })
          ) {
            throw new Error('This decision is unavailable. Wait for the active card.')
          }
          break
        }
        case 'settings':
          if (request.settings.spokenReplies && !(await authorizeVoice(owner))) return { ok: true }
          if (request.settings.voiceEnabled === false) cancelVoice()
          else if (request.settings.spokenReplies === false) speaking?.abort()
          if (request.settings.memory !== undefined)
            await storage.setLocalMemory(request.settings.memory)
          storage.updateSettings(request.settings)
          if (request.settings.launchAtLogin !== undefined && storage.get('onboarded', false))
            loginSetting()
          if (request.settings.appearance) colorSetting()
          if (request.settings.widgetSize !== undefined) areas.resize()
          if (request.settings.shortcutStyle !== undefined) registerShortcut()
          break
        case 'finish-onboarding':
          storage.set('onboarded', true)
          loginSetting()
          areas.closePanel()
          showCommand()
          break
        case 'save-key':
          storage.saveKey(request.provider, request.value)
          break
        case 'import-env':
          await importEnvironment(owner)
          break
        case 'test-key': {
          const settings = storage.settings
          const model = request.provider === 'gemini' ? settings.geminiModel : settings.openrouterModel
          storage.count(request.provider, quotaDay(request.provider).day, true)
          await ai.chat(
            request.provider,
            model,
            [{ role: 'user', content: 'Reply with OK.' }],
            [],
            AbortSignal.timeout(30000),
          )
          return { ok: true, text: providerName(request.provider) + ' responded.' }
        }
        case 'models':
          return { ok: true, models: await ai.models(request.provider, AbortSignal.timeout(20000)) }
        case 'choose-folder':
          await chooseFolder(owner, false)
          break
        case 'choose-scratch':
          await chooseFolder(owner, true)
          break
        case 'remove-folder':
          storage.set(
            'folders',
            storage.allowedFolders.filter((path) => path !== request.path),
          )
          break
        case 'clear-history':
          if (runner.running) throw new Error('Stop the current task before clearing history.')
          if (
            await confirm(
              owner,
              'Clear local history?',
              'FreeFall will delete saved conversations and action logs.',
              'Clear history',
            )
          ) {
            storage.clearHistory()
            active = undefined
            history = []
          }
          break
        case 'clear-screen-memory':
          if (!areas.isPanel(event.sender) || runner.running)
            throw new Error('Open Settings and stop the current task before clearing screen memory.')
          if (
            await confirm(
              owner,
              'Clear local screen memory?',
              'This removes saved screen notes and remembered Chrome controls.',
              'Clear screen memory',
            )
          ) {
            storage.clearScreenMemory()
            if (active?.localOnly) active = undefined
          }
          break
        case 'open-logs': {
          const error = await shell.openPath(storage.openLogs())
          if (error) throw new Error(error)
          break
        }
        case 'open-permissions':
          if (process.platform === 'darwin')
            await shell.openExternal(
              'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
            )
          break
        case 'open-microphone-settings':
          if (process.platform === 'win32') await shell.openExternal('ms-settings:privacy-microphone')
          if (process.platform === 'darwin')
            await shell.openExternal(
              'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
            )
          break
        case 'save-routine':
          storage.saveRoutine(request.name, request.text)
          break
        case 'delete-routine':
          storage.deleteRoutine(request.id)
          break
      }
      publish()
      return { ok: true }
    } catch (error) {
      return { ok: false, error: storage.clean(friendlyError(error)) }
    }
  })

  colorSetting()
  areas.start()
  if (storage.chromeCode()) void bridge.start().catch(() => undefined)
  registerShortcut()
  if (!globalShortcut.register(preferredStop, stop)) {
    stopDisplay = globalShortcut.register(alternateStop, stop)
      ? process.platform === 'darwin'
        ? '⌘⌥Esc'
        : 'Ctrl+Alt+Esc'
      : 'Esc twice'
  }
  if (!storage.get('onboarded', false)) areas.showPanel('onboarding')
  else loginSetting()
  app.on('second-instance', () => areas.showWidget())
  app.on('activate', () => areas.showWidget())
  app.on('before-quit', (event) => {
    if (quitReady) return
    event.preventDefault()
    if (closing) return
    closing = true
    pendingText = undefined
    runner.stop()
    cancelVoice()
    bridge.close()
    annotations.clear()
    areas.quit()
    globalShortcut.unregisterAll()
    desktop.clearPointer()
    void Promise.allSettled([task, clearChromeClipboard()]).then(() => {
      storage.db.close()
      quitReady = true
      app.quit()
    })
  })
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('window-all-closed', () => undefined)
  void app
    .whenReady()
    .then(launch)
    .catch((error: unknown) => {
      dialog.showErrorBox('FreeFall could not start', friendlyError(error))
      app.quit()
    })
}
