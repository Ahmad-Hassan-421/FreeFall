import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { Approval, Conversation, Provider, Status } from '../../shared/contracts'
import type { Message, ModelRoute, ToolSpec } from '../ai/client'
import type { Router } from '../ai/router'
import type { Storage } from '../storage'
import {
  friendlyError,
  needsApproval,
  type Context,
  type RegisteredTool,
  type RequestApproval,
  type ToolOutput,
} from './safety'
import type { DirectCommand } from './direct'

type Decision = Awaited<ReturnType<RequestApproval>>
type RunUpdate = {
  status: Status
  label: string
  active?: Conversation
  provider?: Provider
  approval?: Approval
}
const stopped = 'Task stopped.'

function toolParameters(schema: z.ZodType) {
  const parameters = z.toJSONSchema(schema, { target: 'draft-7', io: 'input' })
  delete parameters.$schema
  return parameters
}

function compact(messages: Message[]): Message[] {
  const recent = messages.slice(-40)
  if (recent.length === messages.length) return messages
  const firstAssistant = recent.findIndex((message) => message.role === 'assistant')
  return [
    ...messages.slice(0, 2),
    {
      role: 'user',
      content: 'Earlier tool activity was omitted. The original task and recent results follow.',
    },
    ...recent.slice(firstAssistant < 0 ? recent.length : firstAssistant),
  ]
}

export class Runner {
  private controller?: AbortController
  private pending?: { id: string; resolve: (decision: Decision) => void; createdAt: number }
  private active?: Conversation
  private route?: ModelRoute
  private specs?: ToolSpec[]

  constructor(
    private readonly storage: Storage,
    private readonly router: Router,
    private readonly tools: RegisteredTool[],
    private readonly prompt: () => string,
    private readonly update: (update: RunUpdate) => void,
    private readonly bringBrowserForward: () => Promise<void>,
  ) {}

  get running() {
    return Boolean(this.controller)
  }

  stop() {
    this.controller?.abort(new Error(stopped))
  }

  decide(id: string, decision: Decision) {
    const pending = this.pending
    if (
      !pending ||
      id !== pending.id ||
      (decision.decision === 'approve' && Date.now() - pending.createdAt < 600)
    )
      return false
    this.pending = undefined
    pending.resolve(decision)
    return true
  }

  private async ask(spec: Omit<Approval, 'id' | 'createdAt'>, signal: AbortSignal): Promise<Decision> {
    signal.throwIfAborted()
    const approval = { ...spec, id: randomUUID(), createdAt: Date.now() }
    const answer = await new Promise<Decision>((resolve, reject) => {
      const abort = () => {
        this.pending = undefined
        reject(signal.reason)
      }
      signal.addEventListener('abort', abort, { once: true })
      this.pending = {
        id: approval.id,
        createdAt: approval.createdAt,
        resolve: (decision) => {
          signal.removeEventListener('abort', abort)
          resolve(decision)
        },
      }
      this.update({
        status: 'needs-you',
        label: approval.title,
        active: this.active,
        approval,
        provider: this.route?.provider,
      })
    })
    if (answer.decision === 'deny' && (spec.kind === 'risk' || spec.kind === 'takeover'))
      this.controller?.abort(new Error('Action declined. Task stopped.'))
    signal.throwIfAborted()
    this.update({
      status: 'working',
      label: 'Continuing…',
      active: this.active,
      provider: this.route?.provider,
    })
    if (answer.decision === 'takeover') {
      await this.bringBrowserForward()
      await this.ask(
        {
          kind: 'takeover',
          title: 'You’re in control',
          detail: 'Complete the action yourself, then choose Continue.',
        },
        signal,
      )
      return { decision: 'deny' }
    }
    return answer
  }

  private async invoke(
    name: string,
    args: string,
    signal: AbortSignal,
    direct = false,
  ): Promise<ToolOutput> {
    const selected = this.tools.find((tool) => tool.name === name && (direct || !tool.localOnly))
    const active = this.active!
    let action = this.storage.action(active.id, {
      tool: selected?.name ?? 'unknown_tool',
      summary: selected?.description ?? 'Unknown tool',
      provider: this.route?.provider,
      model: this.route?.model,
    })
    active.actions.push(action)
    try {
      if (!selected) throw new Error('Unknown tool.')
      const goal = selected.inspect(JSON.parse(args))
      const summary = this.storage.clean(goal.summary).slice(0, 500)
      const approve: RequestApproval = (spec) =>
        this.ask(
          {
            ...spec,
            title: this.storage.clean(spec.title),
            detail: this.storage.clean(spec.detail),
            target: spec.target ? this.storage.clean(spec.target) : undefined,
          },
          signal,
        )
      const permit: Context['permit'] = async (risk, spec) =>
        !needsApproval(risk, this.storage.settings.approvalMode) ||
        (await approve(spec)).decision === 'approve'
      this.update({ status: 'working', label: summary, active, provider: this.route?.provider })
      let output: ToolOutput
      if (goal.risk === 'deny') {
        output = { text: 'FreeFall blocked this action. Ask the user to take over if appropriate.' }
      } else if (
        needsApproval(goal.risk, this.storage.settings.approvalMode) &&
        (
          await approve({
            kind: 'risk',
            title: 'Approve this action?',
            detail: selected.description,
            target: summary,
            allowTakeover: true,
          })
        ).decision !== 'approve'
      ) {
        output = { text: 'The user declined this action. Do not retry it.', failed: true }
      } else {
        output = await goal.execute({ signal, approve, permit })
      }
      signal.throwIfAborted()
      const text = this.storage.clean(output.text).slice(0, 5000)
      action = {
        ...action,
        result: this.storage.updateAction(action.id, summary + ' — ' + text),
      }
      active.actions[active.actions.length - 1] = action
      this.update({ status: 'working', label: summary, active, provider: this.route?.provider })
      return { text, failed: output.failed, localNote: direct ? output.localNote : undefined }
    } catch (error) {
      const text = this.storage.clean(friendlyError(error))
      action.result = this.storage.updateAction(action.id, text)
      signal.throwIfAborted()
      return { text, failed: true }
    }
  }

  async run(text: string, direct?: DirectCommand) {
    if (this.controller) throw new Error('Stop the current task before starting another.')
    const settings = this.storage.settings
    const controller = new AbortController()
    const { signal } = controller
    const active = this.storage.start(text)
    this.controller = controller
    this.active = active
    this.route = undefined
    let final = ''
    let localNote: string | undefined
    let status: Conversation['status'] = 'error'
    try {
      if (direct) {
        const result = await this.invoke(direct.name, JSON.stringify(direct.input), signal, true)
        final = result.text
        localNote = result.localNote
        status = result.failed ? 'error' : 'complete'
        return
      }
      const specs = (this.specs ??= this.tools
        .filter((tool) => !tool.localOnly)
        .map((tool) => ({
          type: 'function',
          function: {
            name: tool.name,
            description: tool.description,
            parameters: toolParameters(tool.schema),
          },
        })))
      const messages: Message[] = [
        { role: 'system', content: this.prompt() },
        { role: 'user', content: active.text },
      ]
      let steps = 0
      let deadline = Date.now() + settings.maxMinutes * 60000
      const failures = new Map<string, string>()
      while (!signal.aborted) {
        if (steps >= settings.maxSteps || Date.now() >= deadline) {
          const answer = await this.ask(
            {
              kind: 'limit',
              title: 'Task limit reached',
              detail: 'Continue for another session with the same limits, or stop here.',
            },
            signal,
          )
          if (answer.decision !== 'continue') {
            final = stopped
            status = 'stopped'
            break
          }
          steps = 0
          deadline = Date.now() + settings.maxMinutes * 60000
        }
        this.update({ status: 'working', label: 'Thinking…', active, provider: this.route?.provider })
        const reply = await this.router.chat(
          settings,
          compact(messages),
          specs,
          signal,
          (text, provider) => {
            this.update({
              status: 'working',
              label: this.storage.clean(text).slice(-140),
              active,
              provider,
            })
          },
          this.route,
        )
        this.route = { provider: reply.provider, model: reply.model }
        active.actions.push(
          this.storage.action(active.id, {
            tool: 'provider',
            provider: reply.provider,
            model: reply.model,
            summary: 'Model replied',
            result: reply.calls.length ? 'Proposed actions' : 'Final answer',
          }),
        )
        if (!reply.calls.length) {
          final = this.storage.clean(reply.text).slice(0, 12000) || 'Task complete.'
          status = 'complete'
          break
        }
        const calls = reply.calls.slice(0, 6)
        messages.push({
          role: 'assistant',
          content: this.storage.clean(reply.text) || null,
          tool_calls: calls,
        })
        for (const call of calls) {
          if (this.tools.some((tool) => tool.name === call.function.name && tool.localOnly)) {
            final =
              'Screen captures and raw pointer coordinates stay local. Try a named app, website, or browser control.'
            status = 'error'
            return
          }
          const key = call.function.name + '\n' + call.function.arguments
          const failure = failures.get(key)
          if (failure) {
            final = 'Stopped a repeated action. ' + failure
            status = 'error'
            return
          }
          const output = await this.invoke(call.function.name, call.function.arguments, signal)
          messages.push({ role: 'tool', tool_call_id: call.id, content: output.text })
          if (output.failed) failures.set(key, output.text)
        }
        steps++
      }
      if (signal.aborted) throw signal.reason
    } catch (error) {
      status = signal.aborted ? 'stopped' : 'error'
      final = this.storage.clean(friendlyError(signal.aborted ? signal.reason : error))
    } finally {
      this.storage.finish(active.id, status, final)
      active.answer = localNote || final
      active.localOnly = localNote !== undefined
      active.status = status
      this.pending = undefined
      this.active = undefined
      this.controller = undefined
      this.update({
        status: status === 'error' ? 'error' : 'ready',
        label: final,
        active,
        provider: this.route?.provider,
      })
    }
  }
}
