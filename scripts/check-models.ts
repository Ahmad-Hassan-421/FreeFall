import { existsSync, readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'

const file = ['.env', '.env.txt'].find(existsSync)
if (!file) {
  console.error('No local environment file found.')
  process.exit(1)
}

const env = parseEnv(readFileSync(file, 'utf8'))
const red =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAKElEQVR4nO3NsQ0AAAzCMP5/un0CNkuZ41wybXsHAAAAAAAAAAAAxR4yw/wuPL6QkAAAAABJRU5ErkJggg=='
const messages = [
  {
    role: 'user',
    content: [
      {
        type: 'text',
        text: 'Look at the image. Call record_color with its dominant color (red or blue).',
      },
      { type: 'image_url', image_url: { url: red } },
    ],
  },
]
const tools = [
  {
    type: 'function',
    function: {
      name: 'record_color',
      description: 'Record the image color',
      parameters: {
        type: 'object',
        properties: { color: { type: 'string', enum: ['red', 'blue'] } },
        required: ['color'],
      },
    },
  },
]

for (const provider of ['Gemini', 'OpenRouter']) {
  const gemini = provider === 'Gemini'
  const key = env[gemini ? 'GEMINI_API_KEY' : 'OPENROUTER_API_KEY']
  const models = [
    ...new Set(
      gemini
        ? [env.GEMINI_MODEL, env.GEMINI_FALLBACK_MODEL]
        : [env.OPENROUTER_MODEL, env.OPENROUTER_FALLBACK_MODEL],
    ),
  ]
  const base = gemini
    ? 'https://generativelanguage.googleapis.com/v1beta/openai'
    : 'https://openrouter.ai/api/v1'
  if (!key) {
    console.error(provider + ': missing key')
    process.exitCode = 1
    continue
  }
  const headers = { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }
  try {
    const list = await fetch(base + '/models', { headers, signal: AbortSignal.timeout(20000) })
    if (!list.ok) {
      console.error(provider + ': model list HTTP ' + list.status)
      process.exitCode = 1
      continue
    }
    const { data } = await list.json()
    for (const model of models) {
      const configured = data.find((item: { id: string }) =>
        [model, 'models/' + model].includes(item.id),
      )
      if (!model || !configured) {
        console.error(provider + ': configured model missing from catalog: ' + (model || '(empty)'))
        process.exitCode = 1
        continue
      }
      if (!gemini && !(model.endsWith(':free') || model === 'openrouter/free')) {
        console.error(provider + ': refusing a paid model')
        process.exitCode = 1
        continue
      }
      if (gemini && !/^gemini-[0-9][a-z0-9.-]*-flash(?:-lite)?(?:-[a-z0-9.-]+)?$/.test(model)) {
        console.error(provider + ': use a verified free-tier Flash model')
        process.exitCode = 1
        continue
      }
      try {
        const result = await fetch(base + '/chat/completions', {
          method: 'POST',
          headers,
          signal: AbortSignal.timeout(30000),
          body: JSON.stringify({
            model,
            messages,
            tools,
            tool_choice: 'required',
            ...(gemini ? {} : { provider: { data_collection: 'deny' } }),
          }),
        })
        if (!result.ok) {
          console.error(provider + ' ' + model + ': probe HTTP ' + result.status)
          process.exitCode = 1
          continue
        }
        const payload = await result.json()
        const call = payload.choices?.[0]?.message?.tool_calls?.[0]?.function
        if (call?.name !== 'record_color' || JSON.parse(call.arguments).color !== 'red') {
          console.error(provider + ' ' + model + ': image/tool check failed')
          process.exitCode = 1
          continue
        }
        console.log(provider + ' ' + model + ': image/tool check passed')
      } catch {
        console.error(provider + ' ' + model + ': probe failed')
        process.exitCode = 1
      }
    }
    if (process.exitCode) {
      const candidates = data.filter(
        (item: {
          id: string
          architecture?: { input_modalities?: string[] }
          supported_parameters?: string[]
        }) =>
          gemini
            ? /^gemini-.*flash/.test(item.id)
            : item.id.endsWith(':free') &&
              item.architecture?.input_modalities?.includes('image') &&
              item.supported_parameters?.includes('tools'),
      )
      console.log(
        provider +
          ' catalog candidates: ' +
          candidates
            .slice(0, 10)
            .map((item: { id: string }) => item.id)
            .join(', '),
      )
    }
  } catch {
    console.error(provider + ': model catalog request failed')
    process.exitCode = 1
  }
}
