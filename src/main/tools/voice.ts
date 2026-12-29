import { createHash } from 'node:crypto'
import { createWriteStream, existsSync } from 'node:fs'
import { mkdir, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'

const modelURL =
  'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-base.bin'
const expectedBytes = 147951465
const sha256 = '60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe'
type Whisper = Awaited<ReturnType<typeof import('@fugood/whisper.node').initWhisper>>

export class Voice {
  private readonly model: string
  private download?: Promise<void>
  private agent?: Promise<Whisper>
  private stop?: AbortController

  constructor(
    private readonly root: string,
    private readonly progress: (value?: string) => void,
  ) {
    this.model = join(root, 'ggml-base.bin')
  }

  get ready() {
    return existsSync(this.model)
  }

  async install() {
    if (this.ready) return
    this.download ??= this.fetchModel().finally(() => {
      this.download = undefined
    })
    return this.download
  }

  private async fetchModel() {
    this.progress('Preparing the offline voice download…')
    const temp = this.model + '.partial'
    try {
      await mkdir(this.root, { recursive: true, mode: 0o700 })
      const signal = AbortSignal.timeout(600000)
      const response = await fetch(modelURL, { signal, redirect: 'follow' })
      if (!response.ok || !response.body)
        throw new Error('The offline model download failed. Try again in Settings.')
      const digest = createHash('sha256')
      let length = 0
      let displayed = -1
      await pipeline(
        Readable.fromWeb(
          response.body as unknown as import('node:stream/web').ReadableStream<Uint8Array>,
        ),
        new Transform({
          transform: (chunk: Buffer, _encoding, callback) => {
            length += chunk.byteLength
            if (length > expectedBytes) {
              callback(new Error('The downloaded model size was unexpected.'))
              return
            }
            digest.update(chunk)
            const percent = Math.floor((100 * length) / expectedBytes)
            if (percent !== displayed) {
              displayed = percent
              this.progress('Downloading offline voice · ' + percent + '%')
            }
            callback(null, chunk)
          },
        }),
        createWriteStream(temp, { mode: 0o600 }),
        { signal },
      )
      if (length !== expectedBytes || digest.digest('hex') !== sha256)
        throw new Error('Offline model integrity verification failed.')
      await rename(temp, this.model)
    } finally {
      await rm(temp, { force: true }).catch(() => undefined)
      this.progress(undefined)
    }
  }

  cancel() {
    this.stop?.abort()
  }

  async transcribe(audio: ArrayBuffer) {
    if (!this.ready || (await stat(this.model)).size !== expectedBytes)
      throw new Error('Download the offline voice model from Settings.')
    if (this.stop) throw new Error('A recording is already being transcribed.')
    if (audio.byteLength < 8000 || audio.byteLength % 2)
      throw new Error('Hold the microphone while speaking, then release.')
    const controller = new AbortController()
    this.stop = controller
    try {
      this.agent ??= import('@fugood/whisper.node')
        .then(({ initWhisper }) => initWhisper({ filePath: this.model, useGpu: false }))
        .catch((error: unknown) => {
          this.agent = undefined
          throw error
        })
      const engine = await this.agent
      controller.signal.throwIfAborted()
      const job = engine.transcribeData(new Uint8Array(audio), {
        language: 'auto',
        temperature: 0,
        maxThreads: 4,
        audioCtx: 'auto',
        suppressBlank: true,
      })
      const cancel = () => {
        void job.stop()
      }
      controller.signal.addEventListener('abort', cancel, { once: true })
      try {
        const result = await job.promise
        controller.signal.throwIfAborted()
        if (!result.result.trim()) throw new Error('No speech was detected.')
        return result.result.trim()
      } finally {
        controller.signal.removeEventListener('abort', cancel)
      }
    } finally {
      this.stop = undefined
    }
  }
}
