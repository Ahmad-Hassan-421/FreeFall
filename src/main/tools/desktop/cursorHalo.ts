import { BrowserWindow, screen } from 'electron'
import type { Point } from './coordinates'

export class CursorHalo {
  private window?: BrowserWindow
  private loaded?: Promise<void>

  async show(position: Point, space: boolean) {
    if (!this.window || this.window.isDestroyed()) {
      const window = new BrowserWindow({
        width: 44,
        height: 44,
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
      this.window = window
      window.setIgnoreMouseEvents(true)
      window.setAlwaysOnTop(true, 'screen-saver')
      if (process.platform === 'darwin')
        window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
      const html =
        '<title>FreeFall cursor</title><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'">' +
        '<style>body{margin:0;display:grid;place-items:center;height:100vh}.ring{width:30px;height:30px;box-sizing:border-box;border:3px solid #ffad59;border-radius:50%;box-shadow:0 0 0 2px #172235,0 0 0 5px #ffad5960,inset 0 0 0 1px #172235}</style>' +
        '<div class="ring" aria-hidden="true"></div>'
      this.loaded = window.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html))
    }
    const window = this.window
    await this.loaded
    if (window.isDestroyed()) return
    window.setTitle(
      space ? 'FreeFall cursor · Space to take over' : 'FreeFall cursor · Move mouse to take over',
    )
    this.move(position)
    window.showInactive()
  }

  move(position: Point) {
    if (!this.window || this.window.isDestroyed()) return
    const dip = process.platform === 'win32' ? screen.screenToDipPoint(position) : position
    this.window.setPosition(Math.round(dip.x) - 22, Math.round(dip.y) - 22)
  }

  hide() {
    if (this.window && !this.window.isDestroyed()) this.window.hide()
  }

  close() {
    if (this.window && !this.window.isDestroyed()) this.window.destroy()
    this.window = undefined
    this.loaded = undefined
  }
}
