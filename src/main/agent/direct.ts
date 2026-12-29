import { browserName } from '../tools/local/browserApps'

export type DirectCommand = { name: string; input: Record<string, string> }

export function directCommand(text: string): DirectCommand | undefined {
  const command = text
    .trim()
    .replace(/^(?:(?:can|could|would) you |please )+/i, '')
    .trim()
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

  const open = /^(?:open|launch|start) (?:up )?(?:(?:my|the) )?(.+)$/i.exec(command)
  if (!open) return
  const target = open[1]
    .replace(/(?:,? please| (?:on my laptop|for me))?[!?]+$/i, '')
    .replace(/(?:,? please| on my laptop| for me)$/i, '')
    .trim()
  const name = target.replace(/\.$/, '')
  if (/^(?:(?:my |the )?(?:default|web) browser|browser)$/i.test(name))
    return { name: 'open_default_browser', input: {} }
  const installed = browserName(name)
  if (installed) return { name: 'open_app', input: { name: installed } }
  if (
    /^(?:notepad|calculator|paint|file explorer|windows settings|system settings|settings|finder|textedit)$/i.test(
      name,
    )
  )
    return { name: 'open_app', input: { name } }
  const address = target.replace(/^(?:the )?(?:website|site) /i, '')
  if (/^https?:\/\/[^\s]+$/i.test(address)) return { name: 'open_url', input: { url: address } }
  if (/^(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d{1,5})?(?:[/?#][^\s]*)?$/i.test(address))
    return { name: 'open_url', input: { url: 'https://' + address } }
}
