import { createRequire } from 'node:module'

export type Native = typeof import('@nut-tree-fork/libnut-win32')
export function openNativeInput(): Native {
  const require = createRequire(import.meta.url)
  const fromLibnut = createRequire(require.resolve('@nut-tree-fork/libnut'))
  const platform =
    process.platform === 'win32' ? 'win32' : process.platform === 'darwin' ? 'darwin' : 'linux'
  const input = fromLibnut('@nut-tree-fork/libnut-' + platform) as Native
  input.setKeyboardDelay(0)
  input.setMouseDelay(0)
  return input
}

export function tapKey(input: Pick<Native, 'keyTap'>, key: string, modifier?: string) {
  // libnut treats a second argument of undefined as an invalid modifier.
  if (modifier) input.keyTap(key, modifier)
  else input.keyTap(key)
}

let windowsSpace: (() => boolean) | undefined

export function spacePressed() {
  if (process.platform !== 'win32') return undefined
  if (windowsSpace) return windowsSpace
  try {
    const require = createRequire(import.meta.url)
    const koffi = require('koffi') as typeof import('koffi')
    const user32 = koffi.load('user32.dll')
    const state = user32.func('short __stdcall GetAsyncKeyState(int key)')
    windowsSpace = () => Number(state(0x20)) < 0
    return windowsSpace
  } catch {
    // Keep the Electron shortcut and manual mouse handoff if Windows key state is unavailable.
    return undefined
  }
}

export function focusExistingApp(name: string) {
  if (process.platform !== 'win32') return false
  const app = name.toLowerCase()
  if (/terminal|command prompt|powershell|registry editor/i.test(app)) return false
  try {
    const input = openNativeInput()
    const matches = input.getWindows().filter((handle) => {
      const title = input.getWindowTitle(handle).trim().toLowerCase()
      if (title === app) return true
      const parts = title.split(/\s+[-–—|]\s+/)
      // Browser titles can contain app names in page text. Match the final app label.
      return parts.length > 1 && parts.at(-1) === app
    })
    const active = input.getActiveWindow()
    if (matches.includes(active)) return true
    if (matches.length) {
      input.focusWindow(matches[0])
      return input.getActiveWindow() === matches[0]
    }
  } catch {
    // Use normal OS activation if native window enumeration is unavailable.
  }
  return false
}
