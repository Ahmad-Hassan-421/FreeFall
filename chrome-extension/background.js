/* global chrome */

const endpoint = 'ws://127.0.0.1:17831/freefall'
let socket
let tabId
let heartbeat
let lastActivity = 0
let state = 'Disconnected'
const cancelled = new Set()

function disconnect(reason = 'Disconnected') {
  clearInterval(heartbeat)
  heartbeat = undefined
  const connection = socket
  socket = undefined
  tabId = undefined
  state = reason
  cancelled.clear()
  if (connection && connection.readyState < WebSocket.CLOSING) connection.close()
}

function pageTask(request) {
  if (location.href !== request.url) throw new Error('The tab changed. Connect and read the new page.')
  if (request.deadline && Date.now() > request.deadline) throw new Error('This action expired.')
  const credentialPage =
    /(?:^|[\/.-])(?:login|signin|sign-in|oauth|checkout|billing|payment|password)(?:[\/.-]|$)/i
  if (credentialPage.test(location.hostname + location.pathname))
    throw new Error('Sign-in, account and payment pages require user takeover.')
  const secret =
    /password|passcode|\bcc-|\bcvv\b|card.number|one-time-code|verification.code|security.code|bank.account|\botp\b|terminal|console|command.shell|ff-link-[\w-]{43}/i
  const highRisk =
    /\b(?:delete|remove|reset|trash|send|post|submit|purchase|buy|pay|checkout|transfer|order|publish|sign out|log out|logout|unsubscribe|revoke|confirm|authorize|grant access|share|install|run)\b/i
  const visible = (element) =>
    element instanceof HTMLElement &&
    element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
    !element.closest('[aria-hidden="true"],[inert]')
  const clean = (value, limit) => (value ?? '').trim().replace(/\s+/g, ' ').slice(0, limit)
  const details = (element) => {
    const label = clean(
      element.getAttribute('aria-label') ||
        (element instanceof HTMLInputElement
          ? Array.from(element.labels ?? [])
              .map((item) => item.innerText)
              .join(' ')
          : '') ||
        element.getAttribute('placeholder') ||
        element.innerText ||
        element.title ||
        element.tagName,
      140,
    )
    const href = element instanceof HTMLAnchorElement ? element.href : ''
    const fields = ['autocomplete', 'name', 'id', 'type', 'placeholder', 'aria-label']
      .map((name) => element.getAttribute(name) ?? '')
      .join(' ')
    const tag = element.tagName.toLowerCase()
    const sensitive =
      secret.test(label + ' ' + fields) ||
      (element instanceof HTMLInputElement && ['password', 'file', 'hidden'].includes(element.type))
    const submit =
      (element instanceof HTMLButtonElement && element.type === 'submit' && Boolean(element.form)) ||
      (element instanceof HTMLInputElement && ['submit', 'image'].includes(element.type))
    const typeable =
      element instanceof HTMLTextAreaElement ||
      (element instanceof HTMLInputElement &&
        ['text', 'search', 'email', 'url', 'tel', 'number'].includes(element.type)) ||
      element.isContentEditable
    const destructive = highRisk.test(
      label + ' ' + (href ? new URL(href, location.href).pathname.replace(/[-_]/g, ' ') : ''),
    )
    const download = element.hasAttribute('download')
    const role = element.getAttribute('role') || tag
    const fingerprint = JSON.stringify([
      label,
      href,
      sensitive,
      submit,
      typeable,
      destructive,
      download,
      role,
      element.type,
    ])
    return { label, href, sensitive, submit, typeable, destructive, download, role, fingerprint }
  }
  if (request.action === 'read') {
    const selector =
      'a[href],button,input,select,textarea,summary,[role="button"],[role="link"],[role="tab"],[contenteditable="true"]'
    const controls = Array.from(document.querySelectorAll(selector)).filter(visible).slice(0, 250)
    const marker = crypto.randomUUID()
    const start = Math.max(0, Math.min(224, request.offset))
    const elements = new Map()
    const items = controls.slice(start, start + 26).map((element, index) => {
      const ref = start + index + 1
      const info = details(element)
      elements.set(ref, element)
      return '[' + ref + '] ' + info.role + ' ' + (info.sensitive ? '[private control]' : info.label)
    })
    globalThis.freefallView = { marker, elements }
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    const excerpt = []
    let length = 0
    let visited = 0
    let node
    while ((node = walker.nextNode()) && length < 3400 && ++visited < 4000) {
      const parent = node.parentElement
      if (
        !parent ||
        parent.closest(
          'script,style,noscript,textarea,select,button,[contenteditable],[aria-hidden="true"]',
        ) ||
        !visible(parent)
      )
        continue
      const value = clean(node.textContent, 420)
      if (!value || secret.test(value)) continue
      excerpt.push(value)
      length += value.length
    }
    return {
      marker,
      title: clean(document.title, 160),
      excerpt: excerpt.join(' ').slice(0, 3300),
      items,
      more: controls.length > start + 26,
    }
  }
  if (request.action === 'scroll') {
    window.scrollBy({
      top: (request.direction === 'down' ? 1 : -1) * Math.max(300, window.innerHeight * 0.7),
    })
    return true
  }
  if (request.action === 'back') {
    history.back()
    return true
  }
  if (request.action === 'navigate') {
    const target = new URL(request.target)
    if (target.origin !== location.origin || target.username || target.password)
      throw new Error('Connect the new origin after it opens in Chrome.')
    setTimeout(() => {
      if (location.href === request.url) location.assign(target.href)
    }, 0)
    return true
  }
  const snapshot = globalThis.freefallView
  const element = snapshot?.marker === request.marker ? snapshot.elements.get(request.ref) : undefined
  if (!element || !visible(element) || !element.isConnected)
    throw new Error('Read the page again. That control has changed.')
  const info = details(element)
  if (request.action === 'inspect') return info
  if (request.fingerprint !== info.fingerprint || info.sensitive || info.download)
    throw new Error('The control changed or requires user takeover.')
  if (request.action === 'click') {
    if (info.href && !info.destructive && !info.submit) {
      const target = new URL(info.href)
      if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password)
        throw new Error('Only ordinary websites can be opened.')
      setTimeout(() => {
        if (location.href === request.url) location.assign(target.href)
      }, 0)
    } else {
      element.click()
    }
  } else if (request.action === 'select') {
    if (!(element instanceof HTMLSelectElement)) throw new Error('That control is not a dropdown.')
    const option = Array.from(element.options).find((item) => item.text.trim() === request.value)
    if (!option || option.disabled) throw new Error('That option is unavailable.')
    element.value = option.value
    element.dispatchEvent(new Event('change', { bubbles: true }))
  } else {
    if (!info.typeable || element.readOnly || element.disabled)
      throw new Error('That control cannot be filled.')
    element.focus()
    if (
      location.href !== request.url ||
      !element.isConnected ||
      details(element).fingerprint !== request.fingerprint
    )
      throw new Error('The field changed before text was entered.')
    if (element.isContentEditable) {
      element.textContent = request.value
    } else {
      const prototype =
        element instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype
      Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, request.value)
    }
    element.dispatchEvent(new Event('input', { bubbles: true }))
    element.dispatchEvent(new Event('change', { bubbles: true }))
  }
  globalThis.freefallView = undefined
  return true
}

async function run(message, connection) {
  const pinned = tabId
  try {
    const tab = await chrome.tabs.get(pinned)
    if (connection !== socket || cancelled.delete(message.id)) return
    let value
    if (message.data.action === 'open-tab') {
      const target = new URL(message.data.target)
      if (
        tab.incognito ||
        !['http:', 'https:'].includes(target.protocol) ||
        target.username ||
        target.password
      )
        throw new Error('Open a public site in a regular Chrome window.')
      await chrome.tabs.create({ windowId: tab.windowId, url: target.href, active: true })
      await chrome.windows.update(tab.windowId, { focused: true }).catch(() => undefined)
      value = true
    } else if (message.data.action === 'tab') {
      if (!tab.active || tab.incognito || !tab.url || !/^https?:\/\//i.test(tab.url))
        throw new Error('Choose Connect this tab from the tab you want FreeFall to read or edit.')
      value = { url: tab.url }
    } else if (message.data.action === 'focus') {
      await chrome.windows.update(tab.windowId, { focused: true })
      value = true
    } else {
      if (!tab.active || tab.incognito || !tab.url || !/^https?:\/\//i.test(tab.url))
        throw new Error('Choose Connect this tab from the tab you want FreeFall to read or edit.')
      if (tab.url !== message.data.url) throw new Error('The tab URL changed. Read the new page.')
      const results = await chrome.scripting.executeScript({
        target: { tabId: pinned },
        func: pageTask,
        args: [message.data],
      })
      value = results[0]?.result
    }
    if (connection === socket && !cancelled.delete(message.id))
      connection.send(JSON.stringify({ id: message.id, ok: true, value }))
  } catch (error) {
    if (connection === socket && !cancelled.delete(message.id))
      connection.send(
        JSON.stringify({
          id: message.id,
          ok: false,
          error: String(error.message ?? error).slice(0, 300),
        }),
      )
  }
}

function connect(code, selectedTab) {
  disconnect('Connecting to FreeFall…')
  tabId = selectedTab
  const connection = new WebSocket(endpoint)
  socket = connection
  connection.onopen = () => connection.send(JSON.stringify({ type: 'hello', code, openTab: true }))
  connection.onclose = (event) => {
    if (socket === connection) disconnect(event.reason || 'Open FreeFall and connect again.')
  }
  connection.onmessage = ({ data }) => {
    const payload = JSON.parse(data)
    if (payload.type === 'connected') {
      state = 'Connected to this tab'
      lastActivity = Date.now()
      heartbeat = setInterval(() => {
        if (Date.now() - lastActivity > 300_000) disconnect('Tab access timed out. Connect again.')
        else if (connection.readyState === WebSocket.OPEN) connection.send('{}')
      }, 18000)
    } else if (payload.abort) {
      cancelled.add(payload.abort)
    } else if (payload.id && payload.data) {
      lastActivity = Date.now()
      void run(payload, connection)
    }
  }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.url !== chrome.runtime.getURL('popup.html')) return
  if (message.type === 'status') respond(state)
  if (message.type === 'disconnect') {
    disconnect()
    respond(state)
  }
  if (
    message.type === 'connect' &&
    /^ff-link-[A-Za-z0-9_-]{43}$/.test(message.code) &&
    Number.isInteger(message.tabId)
  ) {
    connect(message.code, message.tabId)
    respond(state)
  }
})
chrome.tabs.onRemoved.addListener((id) => {
  if (tabId === id) disconnect('The connected tab was closed.')
})
