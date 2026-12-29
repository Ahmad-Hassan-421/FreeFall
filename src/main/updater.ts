import { app } from 'electron'
import { createRequire } from 'node:module'
import type { AppUpdater } from 'electron-updater'
import type { UpdateState } from '../shared/contracts'

export class Updates {
  private updater?: AppUpdater
  readonly available = app.isPackaged && process.platform === 'win32'
  state: UpdateState = { version: app.getVersion(), phase: this.available ? 'idle' : 'unavailable' }

  constructor(private readonly changed: () => void) {}

  private report(update: Partial<UpdateState>) {
    this.state = { ...this.state, ...update }
    this.changed()
  }

  private async client() {
    if (!this.available) throw new Error('In-app updates are available in the installed Windows build.')
    if (this.updater) return this.updater
    // The updater singleton is a lazy CommonJS getter, so it is not a named ESM export.
    const require = createRequire(import.meta.url)
    const { autoUpdater } = require('electron-updater') as typeof import('electron-updater')
    autoUpdater.logger = null
    autoUpdater.autoDownload = false
    autoUpdater.autoInstallOnAppQuit = false
    autoUpdater.allowDowngrade = false
    autoUpdater.disableWebInstaller = true
    autoUpdater.on('error', () => undefined)
    autoUpdater.on('download-progress', ({ percent }) => {
      const progress = Math.min(100, Math.round(percent))
      if (progress !== this.state.progress) this.report({ progress })
    })
    this.updater = autoUpdater
    return autoUpdater
  }

  async check() {
    if (['checking', 'downloading', 'ready'].includes(this.state.phase)) return
    this.report({ phase: 'checking', detail: undefined, available: undefined })
    try {
      const result = await (await this.client()).checkForUpdates()
      if (result?.isUpdateAvailable)
        this.report({ phase: 'available', available: result.updateInfo.version })
      else this.report({ phase: 'current' })
    } catch {
      this.report({
        phase: 'error',
        detail: 'Could not check GitHub for updates. Try again in Settings.',
      })
    }
  }

  async download() {
    if (this.state.phase !== 'available') throw new Error('Check for an available update first.')
    this.report({ phase: 'downloading', progress: 0 })
    try {
      await (await this.client()).downloadUpdate()
      this.report({ phase: 'ready', progress: 100 })
    } catch {
      this.report({
        phase: 'error',
        detail: 'The update could not be downloaded or verified. Check for updates again.',
      })
    }
  }

  install() {
    if (!this.updater || this.state.phase !== 'ready') throw new Error('Download the update first.')
    this.updater.quitAndInstall(false, true)
  }
}
