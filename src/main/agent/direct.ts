import { browserName } from '../tools/local/browserApps'

export type DirectCommand = { name: string; input: Record<string, string> }
const sites: Readonly<Record<string, string>> = {
  youtube: 'https://www.youtube.com/',
  google: 'https://www.google.com/',
  gmail: 'https://mail.google.com/',
  'google drive': 'https://drive.google.com/',
  'google maps': 'https://maps.google.com/',
  github: 'https://github.com/',
  wikipedia: 'https://www.wikipedia.org/',
  reddit: 'https://www.reddit.com/',
}

export function directCommand(text: string): DirectCommand | undefined {
  const command = text
    .trim()
    .replace(/^(?:(?:can|could|would) you |please )+/i, '')
    .trim()
  if (
    /^(?:show me |describe |what(?: is|'s) on )?(?:my |the )?(?:screen|desktop)[?.!]*$/i.test(command) ||
    /^(?:take|capture) (?:a )?screenshot(?: of (?:my |the )?(?:screen|desktop|primary display))?(?: and (?:briefly )?describe (?:it|the screen))?[?.!]*$/i.test(
      command,
    )
  ) {
    return { name: 'screen_screenshot', input: {} }
  }
  if (
    /^(?:what(?: is|'s) (?:the )?(?:(?:current|local) )?time(?: is it)?|what time is it|tell me the time)[?.!]*$/i.test(
      command,
    )
  )
    return { name: 'get_time', input: {} }
  if (
    /^(?:clear|remove|hide) (?:the )?(?:screen )?(?:annotations?|drawings?|pointers?|notes?)[.!]*$/i.test(
      command,
    )
  )
    return { name: 'clear_annotations', input: {} }

  const search = /^search (google|youtube) for (.{1,500})$/i.exec(command)
  if (search && !/\b(?:and|then)\s+(?:open|click|read|play|download|summarize)\b/i.test(search[2]))
    return {
      name: 'browser_search',
      input: { site: search[1].toLowerCase(), query: search[2].replace(/[?.!]$/, '') },
    }

  const open = /^(?:open|launch|start) (?:up )?(?:(?:my|the) )?(.+)$/i.exec(command)
  if (!open) return
  const fullTarget = open[1]
    .replace(/(?:,? please| (?:on my laptop|for me))?[!?]+$/i, '')
    .replace(/(?:,? please| on my laptop| for me)$/i, '')
    .trim()
  const taskbarSite =
    /^(?:the )?(youtube(?:\.com)?|google chrome|chrome),? (?:from|on|via|using) (?:my |the |windows )?(?:windows )?task[\s-]*bar[.!?]*$/i.exec(
      fullTarget,
    )
  if (taskbarSite) {
    return /^youtube/i.test(taskbarSite[1])
      ? { name: 'open_url', input: { url: sites.youtube, browser: 'chrome' } }
      : { name: 'open_app', input: { name: 'Google Chrome' } }
  }
  const chromeAndSite =
    /^(?:(?:regular|main|signed-in) )?(?:google )?chrome,? (?:and(?: then)?|then)(?:,? (?:in|inside) (?:a |the )?new tab,?)? (?:open |go to |visit )(.+)$/i.exec(
      fullTarget,
    )
  if (chromeAndSite) {
    const site = chromeAndSite[1].replace(/\s+(?:in|inside) (?:a |the )?new tab[.!?]*$/i, '')
    const next = directCommand('Open ' + site + ' in Chrome')
    if (next?.name === 'open_url')
      return { name: next.name, input: { ...next.input, browser: 'chrome' } }
  }
  const browserSuffix =
    / in (?:a new |my |the )?(?:(?:main|regular|signed-in) )?(google chrome|chrome|default browser)(?: tab)?\.?$/i.exec(
      fullTarget,
    )
  const target = browserSuffix ? fullTarget.slice(0, browserSuffix.index) : fullTarget
  const name = target.replace(/\.$/, '')
  if (/^(?:(?:my |the )?(?:default|web) browser|browser)$/i.test(name))
    return { name: 'open_default_browser', input: {} }
  const installed = browserName(
    name.replace(/^(?:main |regular |signed-in )(?=(?:google )?chrome$)/i, ''),
  )
  if (installed) return { name: 'open_app', input: { name: installed } }
  if (
    /^(?:notepad|calculator|paint|file explorer|windows settings|system settings|settings|finder|textedit)$/i.test(
      name,
    )
  )
    return { name: 'open_app', input: { name } }
  const address = target.replace(/^(?:the )?(?:website|site) /i, '')
  const option = browserSuffix
    ? { browser: browserSuffix[1].toLowerCase() === 'default browser' ? 'default' : 'chrome' }
    : undefined
  const key = address.toLowerCase().replace(/\.$/, '')
  if (Object.hasOwn(sites, key)) return { name: 'open_url', input: { url: sites[key], ...option } }
  if (/^https?:\/\/[^\s]+$/i.test(address))
    return { name: 'open_url', input: { url: address, ...option } }
  const domain = address.replace(/\.$/, '')
  if (/^(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d{1,5})?(?:[/?#][^\s]*)?$/i.test(domain))
    return { name: 'open_url', input: { url: 'https://' + domain, ...option } }
}
