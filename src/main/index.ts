import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  nativeTheme,
  screen,
  session,
  shell,
} from 'electron'
import { open, realpath, stat } from 'node:fs/promises'
import { isAbsolute, join, parse } from 'node:path'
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
import { quotaDay, Router } from './ai/router'
import { Runner } from './agent/runner'
import { friendlyError } from './agent/safety'
import { systemPrompt } from './agent/systemPrompt'
import { Storage } from './storage'
import { AgentBrowser } from './tools/browser'
import { Desktop, permissions } from './tools/desktop'
import { localTools } from './tools/local'
import { Voice } from './tools/voice'
import { Windows } from './windows'

const modifier = process.platform === 'darwin' ? 'Command' : 'Control'
const commandShortcut = modifier + '+Shift+Space'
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
  const ai = new AIClient((provider) => storage.key(provider))
  const browser = new AgentBrowser(storage.root, (progress) => {
    browserProgress = progress
    publish()
  })
  const voice = new Voice(join(storage.root, 'voice'), (progress) => {
    voiceProgress = progress
    publish()
  })

  let browserReady = await browser.ready().catch(() => false)
  let browserProgress: string | undefined
  let voiceProgress: string | undefined
  let approval: Approval | undefined
  let active: Conversation | undefined
  let provider: Provider | undefined
  let enabled = storage.settings.startOn
  let status: Status = enabled ? 'ready' : 'off'
  let label = enabled ? 'Ready' : 'Off'
  let voiceOwner: number | undefined
  let recordingTimer: ReturnType<typeof setTimeout> | undefined
  let lastEscape = 0
  let escapeRegistered = false
  let commandDisplay = process.platform === 'darwin' ? '⌘⇧Space' : 'Ctrl+Shift+Space'
  let stopDisplay = process.platform === 'darwin' ? '⌘⇧Esc' : 'Ctrl+Shift+Esc'
  let history = storage.history()
  let observed: Activity[] = []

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
  const areas = new Windows(storage, snapshot, { stop, toggle: turn, newTask: () => showCommand() })
  const desktop = new Desktop(
    (run) => areas.hideForCapture(run),
    (show) => areas.border(show),
    () => storage.settings,
  )
  const runner = new Runner(
    storage,
    router,
    [...localTools(storage), ...browser.tools(), ...desktop.tools()],
    () => {
      const { width, height } = screen.getPrimaryDisplay().size
      return systemPrompt(platform() + ' ' + release(), width + '×' + height, storage.settings.memory)
    },
    (update) => {
      status = enabled ? update.status : 'off'
      label = enabled ? update.label : 'Off'
      active = update.active
      provider = update.provider
      approval = update.approval
      if (active && active.status !== 'running') history = storage.history()
      if (approval) areas.approval()
      publish()
    },
    () => browser.bringForward(),
  )

  function snapshot(): Snapshot {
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
      enabled,
      active: shownActive,
      failsafe: Boolean(provider && provider !== storage.settings.provider),
      history,
      settings: storage.settings,
      allowedFolders: storage.allowedFolders,
      scratch: storage.scratch,
      routines: storage.routines(),
      keys: { gemini: storage.masked('gemini'), openrouter: storage.masked('openrouter') },
      usage,
      browserProgress,
      voiceProgress,
      browserReady,
      voiceReady: voice.ready,
      platform: process.platform,
      onboarding: !storage.get('onboarded', false),
      permissions: permissions(),
      shortcut: commandDisplay,
      killShortcut: stopDisplay,
    }
  }

  function publish() {
    const busy =
      runner.running || status === 'working' || status === 'listening' || voiceOwner !== undefined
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

  function cancelVoice() {
    voiceOwner = undefined
    if (recordingTimer) clearTimeout(recordingTimer)
    recordingTimer = undefined
    voice.cancel()
  }

  function stop() {
    cancelVoice()
    runner.stop()
    void desktop.release()
    if (!runner.running) {
      status = enabled ? 'ready' : 'off'
      label = enabled ? 'Ready' : 'Off'
    }
    publish()
  }

  function turn() {
    enabled = !enabled
    if (!enabled) stop()
    status = enabled ? 'ready' : 'off'
    label = enabled ? 'Ready' : 'Off'
    publish()
  }

  function showCommand(toggle = false) {
    if (!enabled) turn()
    areas.showCommand(toggle)
  }

  function start(text: string) {
    if (runner.running || voiceOwner !== undefined)
      throw new Error('Stop the current activity before starting another task.')
    if (!storage.get('onboarded', false)) {
      areas.showPanel('onboarding')
      throw new Error('Finish setup before sending a command.')
    }
    if (!storage.key('gemini') && !storage.key('openrouter')) {
      areas.showPanel('settings')
      throw new Error('Add a Gemini or OpenRouter key in Settings.')
    }
    if (!enabled) turn()
    observed = []
    void runner.run(text).catch((error: unknown) => {
      status = 'error'
      label = friendlyError(error)
      publish()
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

  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(
      permission === 'media' &&
        areas.owns(contents) &&
        contents.id === voiceOwner &&
        'mediaTypes' in details &&
        details.mediaTypes?.includes('audio') === true &&
        !details.mediaTypes?.includes('video'),
    )
  })
  session.defaultSession.setPermissionCheckHandler(
    (contents, permission, _origin, details) =>
      permission === 'media' &&
      Boolean(
        contents && areas.owns(contents) && contents.id === voiceOwner && details.mediaType !== 'video',
      ),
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
          return { ok: true, snapshot: snapshot() }
        case 'toggle':
          showCommand(enabled && !runner.running)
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
          start(request.text)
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
          storage.updateSettings(request.settings)
          if (request.settings.launchAtLogin !== undefined && storage.get('onboarded', false))
            loginSetting()
          if (request.settings.appearance) colorSetting()
          if (request.settings.widgetSize !== undefined) areas.resize()
          if (request.settings.voiceEnabled === false) cancelVoice()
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
              'FreeFall will delete your saved conversations, action logs, and screenshot thumbnails.',
              'Clear history',
            )
          ) {
            storage.clearHistory()
            active = undefined
            history = []
          }
          break
        case 'open-logs': {
          const error = await shell.openPath(storage.openLogs())
          if (error) throw new Error(error)
          break
        }
        case 'install-browser':
          if (browserProgress || browserReady) break
          if (
            await confirm(
              owner,
              'Install the dedicated browser?',
              'FreeFall will download Chromium (about 150 MB) into your app data.',
              'Install Chromium',
            )
          ) {
            await browser.install()
            browserReady = await browser.ready()
          }
          break
        case 'download-voice':
          if (voiceProgress || voice.ready) break
          if (
            await confirm(
              owner,
              'Download the offline voice model?',
              'FreeFall will download the multilingual Whisper model (148 MB). Recordings are processed on this computer.',
              'Download Whisper',
            )
          ) {
            await voice.install()
          }
          break
        case 'open-permissions':
          if (process.platform === 'darwin')
            await shell.openExternal(
              'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
            )
          break
        case 'save-routine':
          storage.saveRoutine(request.name, request.text)
          break
        case 'delete-routine':
          storage.deleteRoutine(request.id)
          break
        case 'voice-start':
          if (runner.running || voiceOwner !== undefined)
            throw new Error('Stop the current activity before recording.')
          if (!storage.get('onboarded', false) || !storage.settings.voiceEnabled || !voice.ready) {
            areas.showPanel(storage.get('onboarded', false) ? 'settings' : 'onboarding')
            throw new Error('Enable offline voice and download its model in Settings.')
          }
          if (!enabled) turn()
          voiceOwner = event.sender.id
          status = 'listening'
          label = 'Listening…'
          recordingTimer = setTimeout(stop, 48000)
          break
        case 'voice-cancel':
          if (voiceOwner === event.sender.id) stop()
          break
        case 'voice-finish': {
          if (voiceOwner !== event.sender.id || status !== 'listening')
            throw new Error('The recording was stopped.')
          if (recordingTimer) clearTimeout(recordingTimer)
          voiceOwner = undefined
          status = 'working'
          label = 'Transcribing locally…'
          publish()
          try {
            const text = await voice.transcribe(request.audio)
            if (!enabled) throw new Error('FreeFall is off.')
            showCommand()
            start(text)
            return { ok: true, text }
          } catch (error) {
            status = enabled ? 'ready' : 'off'
            label = enabled ? 'Ready' : 'Off'
            publish()
            throw error
          }
        }
      }
      publish()
      return { ok: true }
    } catch (error) {
      return { ok: false, error: storage.clean(friendlyError(error)) }
    }
  })

  colorSetting()
  areas.start()
  if (!globalShortcut.register(commandShortcut, () => showCommand(true)))
    commandDisplay = 'Available from the tray'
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
  app.on('before-quit', () => {
    stop()
    areas.quit()
    void browser.close()
    globalShortcut.unregisterAll()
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
