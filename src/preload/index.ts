import { contextBridge, ipcRenderer } from 'electron'
import type { API, Snapshot, View } from '../shared/contracts'

const api: API = {
  request: (request) => ipcRenderer.invoke('freefall:request', request),
  subscribe: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, data: Snapshot) => listener(data)
    ipcRenderer.on('freefall:snapshot', handler)
    return () => ipcRenderer.removeListener('freefall:snapshot', handler)
  },
  navigate: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, view: View) => listener(view)
    ipcRenderer.on('freefall:navigate', handler)
    return () => ipcRenderer.removeListener('freefall:navigate', handler)
  },
}
contextBridge.exposeInMainWorld('api', api)
