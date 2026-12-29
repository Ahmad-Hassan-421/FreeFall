import { createRequire } from 'node:module'

type Native = typeof import('@nut-tree-fork/libnut-win32')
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
