import { execFile } from 'node:child_process'
import { createRequire } from 'node:module'
import { join, normalize } from 'node:path'
import { promisify } from 'node:util'
import { z } from 'zod'
import controls from './chromeControls.ps1?raw'
import type { Point } from './coordinates'

const run = promisify(execFile)
const clickable = z.object({ x: z.number().int(), y: z.number().int(), focused: z.boolean() })
const layout = z.object({
  icon: clickable.optional(),
  newTab: clickable.optional(),
  address: clickable.optional(),
  addressMatches: z.boolean().optional(),
  valid: z.boolean().optional(),
})
export type ChromeTarget = 'icon' | 'newTab' | 'address'

export async function chromeControls(
  handle: number,
  mode: 'browser' | 'taskbar' | 'address',
  signal: AbortSignal,
  expect?: string,
  probe?: Point & { kind: ChromeTarget },
) {
  const powershell = join(
    process.env.WINDIR ?? 'C:/Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  )
  try {
    const { stdout } = await run(powershell, ['-NoProfile', '-NonInteractive', '-Command', controls], {
      env: {
        ...process.env,
        FREEFALL_CHROME_WINDOW: String(handle),
        FREEFALL_CHROME_SCAN: mode,
        FREEFALL_CHROME_EXPECT: expect ?? '',
        FREEFALL_CHROME_POINT_KIND: probe?.kind ?? '',
        FREEFALL_CHROME_POINT_X: String(probe?.x ?? 0),
        FREEFALL_CHROME_POINT_Y: String(probe?.y ?? 0),
      },
      signal,
      timeout: 3500,
      windowsHide: true,
      maxBuffer: 24000,
    })
    return layout.parse(JSON.parse(stdout))
  } catch (error) {
    signal.throwIfAborted()
    throw new Error(
      'Windows could not read the Chrome controls. Bring Chrome to the foreground and try again.',
      { cause: error },
    )
  }
}

export function chromeWindows(executable: string) {
  const require = createRequire(import.meta.url)
  const ffi = require('koffi') as typeof import('koffi')
  const user = ffi.load('user32.dll')
  const kernel = ffi.load('kernel32.dll')
  const foreground = user.func('intptr __stdcall GetForegroundWindow()')
  const findWindow = user.func('intptr __stdcall FindWindowW(str16 className, str16 title)')
  const windowPid = user.func(
    'uint32 __stdcall GetWindowThreadProcessId(intptr window, _Out_ uint32 *pid)',
  )
  const root = user.func('intptr __stdcall GetAncestor(intptr window, uint32 flags)')
  const point = ffi.struct({ x: 'int32', y: 'int32' })
  const under = user.func('WindowFromPoint', 'intptr', [point])
  const open = kernel.func('intptr __stdcall OpenProcess(uint32 access, int inherit, uint32 pid)')
  const query = kernel.func(
    'int __stdcall QueryFullProcessImageNameW(intptr process, uint32 flags, void *name, _Inout_ uint32 *size)',
  )
  const close = kernel.func('int __stdcall CloseHandle(intptr handle)')

  const wanted = normalize(executable).toLowerCase()
  const isChrome = (window: number) => {
    const pid = [0]
    if (!window || !windowPid(window, pid)) return false
    const process = open(0x1000, 0, pid[0])
    if (!process) return false
    try {
      const name = Buffer.alloc(32768 * 2)
      const size = [name.length / 2]
      return (
        Boolean(query(process, 0, name, size)) &&
        normalize(name.toString('utf16le', 0, size[0] * 2)).toLowerCase() === wanted
      )
    } finally {
      close(process)
    }
  }
  return {
    foreground: () => Number(foreground()),
    taskbar: () => Number(findWindow('Shell_TrayWnd', null)),
    at: (position: Point) => Number(root(under(position), 2)),
    isChrome,
  }
}
