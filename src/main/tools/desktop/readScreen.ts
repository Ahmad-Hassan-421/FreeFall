import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { z } from 'zod'
import script from './readScreen.ps1?raw'

const result = z.object({ lines: z.array(z.string()).max(45) })

export async function readScreen(png: Buffer, signal: AbortSignal) {
  if (process.platform !== 'win32') return undefined
  const powershell = join(
    process.env.WINDIR ?? 'C:/Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  )
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(7000)])
  const output = await new Promise<string | undefined>((resolve) => {
    const child = spawn(powershell, ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true,
      signal: deadline,
      stdio: ['pipe', 'pipe', 'ignore'],
    })
    let text = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (data: string) => {
      if (text.length > 48000) child.kill()
      else text += data
    })
    child.on('error', () => resolve(undefined))
    child.on('close', (code) => resolve(code === 0 ? text : undefined))
    child.stdin.on('error', () => undefined)
    child.stdin.end(png)
  })
  signal.throwIfAborted()
  if (!output) return undefined
  try {
    return result.parse(JSON.parse(output)).lines
  } catch {
    return undefined
  }
}
