import { app, BrowserWindow, Menu, nativeImage, screen, Tray, type Rectangle } from 'electron'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Snapshot, View } from '../shared/contracts'
import type { Storage } from './storage'

const here = fileURLToPath(new URL('.', import.meta.url))
const edge = 12

export class Windows {
  private widget?: BrowserWindow
  private command?: BrowserWindow
  private activity?: BrowserWindow
  private hidden = 0
  private panel?: BrowserWindow
  private tray?: Tray
  private overlays: BrowserWindow[] = []
  private dragOrigin?: { x: number; y: number; bounds: Rectangle }
  private quitting = false
  private view: View = 'history'

  constructor(
    private readonly storage: Storage,
    private readonly getSnapshot: (details?: boolean) => Snapshot,
    private readonly handlers: {
      powerOff: () => void
      stop: () => void
      newTask: () => void
      clearAnnotations: () => void
      commandHidden: () => void
    },
  ) {}

  private icon(name: string) {
    const folder = app.isPackaged
      ? join(process.resourcesPath, 'branding')
      : join(app.getAppPath(), 'build')
    return nativeImage.createFromPath(join(folder, name))
  }

  private create(view: View, options: Electron.BrowserWindowConstructorOptions) {
    const window = new BrowserWindow({
      show: false,
      title: 'FreeFall',
      autoHideMenuBar: true,
      icon: this.icon('icon.png'),
      ...options,
      webPreferences: {
        preload: join(here, '../preload/index.cjs'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        spellcheck: false,
      },
    })
    window.removeMenu()
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    window.webContents.on('will-navigate', (event) => event.preventDefault())
    window.webContents.on('will-attach-webview', (event) => event.preventDefault())
    window.webContents.on('did-finish-load', () => {
      window.webContents.send('freefall:snapshot', this.getSnapshot(window === this.panel))
      if (window === this.panel) window.webContents.send('freefall:navigate', this.view)
    })
    const devUrl = process.env.ELECTRON_RENDERER_URL
    if (!app.isPackaged && devUrl) {
      const url = new URL(devUrl)
      url.searchParams.set('view', view)
      void window.loadURL(url.href)
    } else {
      void window.loadFile(join(here, '../renderer/index.html'), { query: { view } })
    }
    return window
  }

  start() {
    const size = this.storage.settings.widgetSize
    this.widget = this.create('widget', {
      width: size,
      height: size,
      frame: false,
      transparent: true,
      resizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      hasShadow: false,
      alwaysOnTop: true,
    })
    this.widget.setAlwaysOnTop(true, 'floating')
    if (process.platform === 'darwin')
      this.widget.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    const area = screen.getPrimaryDisplay().workArea
    const position = this.storage.get('widget-position', {
      x: area.x + area.width - size - edge,
      y: area.y + area.height - size - 72,
    })
    this.place(position.x, position.y, true)
    this.widget.once('ready-to-show', () => this.widget?.showInactive())

    const trayIcon = this.icon(process.platform === 'darwin' ? 'trayTemplate.png' : 'tray-32.png')
    if (process.platform === 'darwin') trayIcon.setTemplateImage(true)
    if (!trayIcon.isEmpty()) {
      this.tray = new Tray(trayIcon)
      this.tray.on('click', () => this.showWidget())
      this.refreshTray()
    }

    const reflow = () => {
      const bounds = this.widget?.getBounds()
      if (bounds) this.place(bounds.x, bounds.y, true)
    }
    screen.on('display-added', reflow)
    screen.on('display-removed', reflow)
    screen.on('display-metrics-changed', reflow)
  }

  owns(contents: Electron.WebContents) {
    return [this.widget, this.command, this.activity, this.panel].some(
      (window) => window && !window.isDestroyed() && window.webContents === contents,
    )
  }

  isPanel(contents: Electron.WebContents) {
    return Boolean(this.panel && !this.panel.isDestroyed() && this.panel.webContents === contents)
  }

  isCommand(contents: Electron.WebContents) {
    return Boolean(this.command && !this.command.isDestroyed() && this.command.webContents === contents)
  }

  showWidget() {
    this.widget?.showInactive()
    this.refreshTray()
  }

  private hideWidget() {
    this.handlers.commandHidden()
    this.widget?.hide()
    this.command?.hide()
    this.activity?.hide()
    this.refreshTray()
  }

  resize() {
    const bounds = this.widget?.getBounds()
    if (bounds) this.place(bounds.x, bounds.y, true)
  }

  private place(x: number, y: number, snap: boolean) {
    if (!this.widget) return
    const size = this.storage.settings.widgetSize
    const { workArea: area } = screen.getDisplayNearestPoint({
      x: Math.round(x + size / 2),
      y: Math.round(y + size / 2),
    })
    const minX = area.x + edge
    const minY = area.y + edge
    const maxX = area.x + area.width - size - edge
    const maxY = area.y + area.height - size - edge
    let left = Math.min(maxX, Math.max(minX, x))
    let top = Math.min(maxY, Math.max(minY, y))
    if (snap) {
      const candidates = [
        { distance: Math.abs(left - minX), x: minX, y: top },
        { distance: Math.abs(left - maxX), x: maxX, y: top },
        { distance: Math.abs(top - minY), x: left, y: minY },
        { distance: Math.abs(top - maxY), x: left, y: maxY },
      ]
      const closest = candidates.sort((a, b) => a.distance - b.distance)[0]
      left = closest.x
      top = closest.y
      this.storage.set('widget-position', { x: left, y: top })
    }
    this.widget.setBounds({ x: left, y: top, width: size, height: size })
    this.positionCommand()
    this.positionActivity()
  }

  drag(stage: 'start' | 'move' | 'end', x: number, y: number) {
    if (!this.widget) return
    if (stage === 'start') {
      this.dragOrigin = { x, y, bounds: this.widget.getBounds() }
      return
    }
    const origin = this.dragOrigin
    if (!origin) return
    const moved = Math.abs(x - origin.x) > 4 || Math.abs(y - origin.y) > 4
    if (moved || stage === 'move')
      this.place(origin.bounds.x + x - origin.x, origin.bounds.y + y - origin.y, stage === 'end')
    if (stage === 'end') this.dragOrigin = undefined
  }

  private positionCommand(state = this.getSnapshot()) {
    if (!this.widget || !this.command) return
    const widget = this.widget.getBounds()
    const { workArea: area } = screen.getDisplayMatching(widget)
    const width = Math.min(490, area.width - 2 * edge)
    const height = state.approval ? 330 : state.status === 'working' || state.active ? 280 : 214
    let x = widget.x + widget.width + 8
    if (x + width > area.x + area.width - edge) x = widget.x - width - 8
    const y = widget.y + widget.height - height
    this.command.setBounds({
      x: Math.min(area.x + area.width - width - edge, Math.max(area.x + edge, x)),
      y: Math.min(area.y + area.height - height - edge, Math.max(area.y + edge, y)),
      width,
      height,
    })
  }

  private positionActivity() {
    if (!this.widget || !this.activity) return
    const widget = this.widget.getBounds()
    const { workArea: area } = screen.getDisplayMatching(widget)
    const width = 190
    const height = 36
    const right = widget.x + widget.width + 5
    const left = right + width <= area.x + area.width - edge ? right : widget.x - width - 5
    this.activity.setBounds({
      width,
      height,
      x: Math.max(area.x + edge, left),
      y: widget.y + Math.round((widget.height - height) / 2),
    })
  }

  private showActivity(snapshot = this.getSnapshot()) {
    const working = ['working', 'listening', 'needs-you'].includes(snapshot.status)
    if (!working && this.activity) {
      this.activity.destroy()
      this.activity = undefined
    }
    if (this.hidden || !working || !this.widget?.isVisible() || this.command?.isVisible()) {
      this.activity?.hide()
      return
    }
    if (this.activity) {
      if (!this.activity.webContents.isLoadingMainFrame()) {
        this.positionActivity()
        this.activity.showInactive()
      }
      return
    }
    this.activity = this.create('status', {
      width: 190,
      height: 36,
      frame: false,
      transparent: true,
      hasShadow: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      fullscreenable: false,
    })
    this.activity.setAlwaysOnTop(true, 'floating')
    this.positionActivity()
    this.activity.once('ready-to-show', () => this.showActivity())
  }

  showCommand(toggle = false) {
    if (toggle && this.command?.isVisible()) {
      this.hideCommand()
      return
    }
    this.showWidget()
    this.activity?.hide()
    if (this.command && !this.command.isDestroyed()) {
      this.positionCommand()
      this.command.show()
      this.command.focus()
      return
    }
    this.command = this.create('command', {
      width: 490,
      height: 214,
      frame: false,
      transparent: true,
      hasShadow: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      fullscreenable: false,
    })
    this.command.setAlwaysOnTop(true, 'floating')
    this.command.on('close', (event) => {
      if (!this.quitting) {
        event.preventDefault()
        this.hideCommand()
      }
    })
    this.positionCommand()
    this.command.once('ready-to-show', () => {
      this.command?.show()
      this.command?.focus()
    })
  }

  hideCommand() {
    this.handlers.commandHidden()
    this.command?.hide()
    this.showActivity()
  }

  showPanel(view: View) {
    this.view = view
    if (this.panel && !this.panel.isDestroyed()) {
      this.panel.webContents.send('freefall:navigate', view)
      this.panel.show()
      return
    }
    this.panel = this.create(view, {
      width: 975,
      height: 690,
      minWidth: 680,
      minHeight: 520,
      backgroundColor: '#0c1524',
      titleBarStyle: 'hidden',
      ...(process.platform === 'darwin'
        ? {}
        : {
            titleBarOverlay: {
              color: '#0b1728',
              symbolColor: '#f7f9fd',
              height: 46,
            },
          }),
    })
    this.panel.on('close', (event) => {
      if (!this.quitting) {
        event.preventDefault()
        this.panel?.hide()
      }
    })
    this.panel.once('ready-to-show', () => this.panel?.show())
  }

  closePanel() {
    this.panel?.hide()
  }

  approval() {
    this.showCommand()
  }

  publish() {
    const snapshot = this.getSnapshot(this.panel?.isVisible())
    this.positionCommand(snapshot)
    this.showActivity(snapshot)
    const light = { ...snapshot, history: [], routines: [] }
    for (const window of [this.widget, this.command, this.activity, this.panel])
      if (window && !window.isDestroyed()) {
        window.webContents.send(
          'freefall:snapshot',
          window === this.panel
            ? snapshot
            : {
                ...light,
                active: light.active
                  ? {
                      ...light.active,
                      actions: light.active.actions
                        .slice(-6)
                        .map((action) => ({ ...action, image: undefined })),
                    }
                  : undefined,
              },
        )
      }
    this.refreshTray(snapshot)
  }

  private actions(state = this.getSnapshot()) {
    return [
      { label: 'Turn off FreeFall', click: this.handlers.powerOff },
      { label: 'New task', click: this.handlers.newTask },
      {
        label: 'Stop current task',
        click: this.handlers.stop,
        enabled: ['working', 'needs-you', 'listening'].includes(state.status),
      },
      { type: 'separator' as const },
      { label: 'Open history', click: () => this.showPanel('history') },
      { label: 'Settings', click: () => this.showPanel('settings') },
      { label: 'Clear screen annotations', click: this.handlers.clearAnnotations },
      {
        label: this.widget?.isVisible() ? 'Hide widget' : 'Show widget',
        click: () => (this.widget?.isVisible() ? this.hideWidget() : this.showWidget()),
      },
    ]
  }

  showMenu() {
    Menu.buildFromTemplate(this.actions()).popup({ window: this.widget })
  }

  private refreshTray(snapshot = this.getSnapshot()) {
    if (!this.tray) return
    this.tray.setToolTip(('FreeFall · ' + snapshot.label).slice(0, 120))
    this.tray.setContextMenu(Menu.buildFromTemplate(this.actions(snapshot)))
  }

  async hideForCapture<T>(run: () => Promise<T>, annotation?: BrowserWindow) {
    this.hidden++
    const windows = [
      this.widget,
      this.command,
      this.activity,
      this.panel,
      annotation,
      ...this.overlays,
    ].filter((window) => window?.isVisible())
    for (const window of windows) window?.hide()
    try {
      return await run()
    } finally {
      for (const window of windows) if (window && !window.isDestroyed()) window.showInactive()
      this.hidden--
      this.showActivity()
    }
  }

  border(show: boolean) {
    for (const window of this.overlays) window.destroy()
    this.overlays = []
    if (!show) return
    const { x, y, width, height } = screen.getPrimaryDisplay().bounds
    const rectangles = [
      { x, y, width, height: 4 },
      { x, y: y + height - 4, width, height: 4 },
      { x, y, width: 4, height },
      { x: x + width - 4, y, width: 4, height },
      { x: x + Math.round((width - 390) / 2), y: y + 4, width: 390, height: 30 },
    ]
    for (const [index, bounds] of rectangles.entries()) {
      const window = new BrowserWindow({
        ...bounds,
        show: false,
        frame: false,
        focusable: false,
        skipTaskbar: true,
        hasShadow: false,
        backgroundColor: '#ff8522',
        resizable: false,
        fullscreenable: false,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
      })
      window.setAlwaysOnTop(true, 'screen-saver')
      window.setIgnoreMouseEvents(true)
      if (index === 4) {
        const html =
          '<body style="margin:0;background:#ff8522;color:#111d33;text-align:center;font:600 13px/30px sans-serif">FreeFall is controlling your computer · Press Esc twice to stop</body>'
        void window.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html))
      }
      window.showInactive()
      this.overlays.push(window)
    }
  }

  quit() {
    this.quitting = true
    for (const window of [this.widget, this.command, this.activity, this.panel])
      if (window && !window.isDestroyed()) window.hide()
    this.border(false)
    this.tray?.destroy()
    this.tray = undefined
  }
}
