import { existsSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { homedir } from 'node:os'

export type BrowserName = 'Google Chrome' | 'Microsoft Edge' | 'Mozilla Firefox' | 'Brave'

export function browserName(input: string): BrowserName | undefined {
  const aliases: Record<string, BrowserName> = {
    chrome: 'Google Chrome',
    'google chrome': 'Google Chrome',
    edge: 'Microsoft Edge',
    'microsoft edge': 'Microsoft Edge',
    firefox: 'Mozilla Firefox',
    'mozilla firefox': 'Mozilla Firefox',
    brave: 'Brave',
    'brave browser': 'Brave',
  }
  const key = input.trim().toLowerCase()
  return Object.hasOwn(aliases, key) ? aliases[key] : undefined
}

export function browserExecutable(name: BrowserName) {
  if (process.platform === 'win32') {
    const paths: Record<BrowserName, string[]> = {
      'Google Chrome': ['Google', 'Chrome', 'Application', 'chrome.exe'],
      'Microsoft Edge': ['Microsoft', 'Edge', 'Application', 'msedge.exe'],
      'Mozilla Firefox': ['Mozilla Firefox', 'firefox.exe'],
      Brave: ['BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'],
    }
    const roots = [
      process.env.ProgramW6432,
      process.env.ProgramFiles,
      process.env['ProgramFiles(x86)'],
      process.env.LOCALAPPDATA,
      join(homedir(), 'AppData', 'Local'),
    ]
    return roots
      .filter((root): root is string => Boolean(root))
      .map((root) => join(root, ...paths[name]))
      .find(existsSync)
  }
  if (process.platform === 'darwin') {
    const bundles: Record<BrowserName, string> = {
      'Google Chrome': 'Google Chrome',
      'Microsoft Edge': 'Microsoft Edge',
      'Mozilla Firefox': 'Firefox',
      Brave: 'Brave Browser',
    }
    const bundle = bundles[name]
    return ['/Applications', join(homedir(), 'Applications')]
      .map((root) =>
        join(
          root,
          bundle + '.app',
          'Contents',
          'MacOS',
          name === 'Mozilla Firefox' ? 'firefox' : bundle,
        ),
      )
      .find(existsSync)
  }
  const names: Record<BrowserName, string> = {
    'Google Chrome': 'google-chrome',
    'Microsoft Edge': 'microsoft-edge',
    'Mozilla Firefox': 'firefox',
    Brave: 'brave-browser',
  }
  return ['/usr/bin', '/usr/local/bin'].map((root) => join(root, names[name])).find(existsSync)
}

export async function launchChrome(url?: string) {
  const executable = browserExecutable('Google Chrome')
  if (!executable) return false
  const mac = process.platform === 'darwin'
  await new Promise<void>((resolve, reject) => {
    const child = spawn(
      mac ? '/usr/bin/open' : executable,
      [...(mac ? ['-a', 'Google Chrome'] : []), ...(url ? [url] : [])],
      {
        detached: true,
        stdio: 'ignore',
      },
    )
    child.once('error', reject)
    child.once('spawn', () => {
      child.unref()
      resolve()
    })
  })
  return true
}
