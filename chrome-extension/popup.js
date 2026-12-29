/* global chrome */

const input = document.querySelector('#code')
const status = document.querySelector('#status')
const refresh = () =>
  chrome.runtime.sendMessage({ type: 'status' }).then((message) => {
    status.textContent = message
    if (message !== 'Connecting to FreeFall…') return
    setTimeout(() => void refresh(), 600)
  })

void chrome.storage.local.get('code').then(({ code }) => {
  if (code) input.value = code
})
void refresh()

document.querySelector('form').addEventListener('submit', async (event) => {
  event.preventDefault()
  const code = input.value.trim()
  if (!/^ff-link-[A-Za-z0-9_-]{43}$/.test(code)) {
    status.textContent = 'Copy the full pairing code from FreeFall Settings.'
    return
  }
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (!tab?.id || !tab.url || !/^https?:\/\//i.test(tab.url)) {
    status.textContent = 'Open a public website first, then open this extension from that tab.'
    return
  }
  await chrome.storage.local.set({ code })
  await chrome.runtime.sendMessage({ type: 'connect', code, tabId: tab.id })
  await refresh()
})

document.querySelector('#disconnect').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'disconnect' })
  await refresh()
})
