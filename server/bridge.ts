import { timingSafeEqual, randomUUID } from 'node:crypto'
import { writeTools } from './tools.ts'
import { VERSION } from './version.ts'

export type Args = Record<string, unknown>
export type McpResult = { content: any[]; isError?: boolean }
/** Runs a validated tool call on behalf of a proxy process. */
export type Executor = (
  name: string,
  args: Args,
  signal: AbortSignal
) => Promise<McpResult>

export const HOST = '127.0.0.1'
const MAX_BODY = 48 * 1024 * 1024
const JOB_TIMEOUT = 120_000
// Overridable for tests only.
const STALE_AFTER = Number(process.env.FIGMA_BRIDGE_STALE_MS) || 15_000
const MAX_POLL_WAIT = 25_000
const MAX_PENDING = 32

interface Peer {
  id: string
  seen: number
  polling: number
  write: boolean
  document: unknown
}

interface Job {
  id: string
  tool: string
  args: Args
}

interface Pending {
  resolve: (result: any) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
  cleanup: () => void
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Private-Network': 'true',
  'Cache-Control': 'no-store',
}

const json = (status: number, body: unknown) =>
  new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  })

export class Bridge {
  private peer: Peer | null = null
  private queue: Job[] = []
  private pending = new Map<string, Pending>()
  private waiters = new Set<() => void>()
  private server: ReturnType<typeof Bun.serve> | null = null
  private reaper: ReturnType<typeof setInterval> | null = null
  private readonly expected: Buffer

  constructor(
    readonly port: number,
    token: string,
    private readonly executor: Executor,
    private readonly log: (...args: unknown[]) => void = () => {}
  ) {
    this.expected = Buffer.from('Bearer ' + token)
  }

  /** Binds the loopback port. Throws an error with code EADDRINUSE when another process owns it. */
  listen() {
    this.server = Bun.serve({
      hostname: HOST,
      port: this.port,
      idleTimeout: 60,
      maxRequestBodySize: MAX_BODY,
      fetch: (req: Request) => this.handle(req),
      error: (e: Error) => json(500, { error: String(e?.message || e) }),
    })
    this.reaper = setInterval(
      () => {
        if (this.peer && !this.active()) {
          this.log('Plugin heartbeat lost')
          this.peer = null
          this.rejectAll(
            'Figma plugin connection lost. Reopen or reconnect the plugin, then retry.'
          )
        }
      },
      Math.min(2_000, STALE_AFTER / 2)
    )
    this.reaper.unref?.()
  }

  close() {
    if (this.reaper) clearInterval(this.reaper)
    this.rejectAll('Bridge server closed')
    this.wake()
    void this.server?.stop(true)
    this.server = null
  }

  active(): boolean {
    return (
      !!this.peer &&
      (this.peer.polling > 0 || Date.now() - this.peer.seen < STALE_AFTER)
    )
  }

  status() {
    const live = this.active()
    return {
      version: VERSION,
      role: 'primary',
      port: this.port,
      connected: live,
      writeEnabled: live && !!this.peer?.write,
      document: live ? (this.peer?.document ?? null) : null,
      queued: this.queue.length,
      pending: this.pending.size,
    }
  }

  /** Queues a tool call for the plugin and resolves with its raw result. */
  invoke(tool: string, args: Args, signal?: AbortSignal): Promise<any> {
    if (!this.active())
      throw Error(
        'No Figma plugin connected. Open the "Open Figma Bridge" plugin in Figma and pair it with the token in ~/.open-figma-bridge/token.'
      )
    if (writeTools.has(tool) && !this.peer!.write)
      throw Error(
        'Edits are disabled. Enable "Allow edits to this file" in the Figma plugin, then retry.'
      )
    if (this.pending.size >= MAX_PENDING)
      throw Error(
        'Too many pending calls; retry after the current ones finish.'
      )
    if (signal?.aborted) throw Error('Request cancelled')

    return new Promise((resolve, reject) => {
      const id = randomUUID()
      const drop = () => {
        const p = this.pending.get(id)
        if (!p) return
        this.pending.delete(id)
        clearTimeout(p.timer)
        p.cleanup()
        this.queue = this.queue.filter((j) => j.id !== id)
      }
      const onAbort = () => {
        drop()
        reject(Error('Request cancelled'))
      }
      const timer = setTimeout(() => {
        drop()
        reject(
          Error(
            'The Figma plugin did not answer in time. If the operation was already dispatched it may still complete; inspect the file before retrying writes.'
          )
        )
      }, JOB_TIMEOUT)
      signal?.addEventListener('abort', onAbort, { once: true })
      this.pending.set(id, {
        resolve,
        reject,
        timer,
        cleanup: () => signal?.removeEventListener('abort', onAbort),
      })
      this.queue.push({ id, tool, args })
      this.wake()
    })
  }

  private rejectAll(reason: string) {
    for (const p of this.pending.values()) {
      clearTimeout(p.timer)
      p.cleanup()
      p.reject(Error(reason))
    }
    this.pending.clear()
    this.queue = []
  }

  private wake() {
    for (const w of this.waiters) w()
    this.waiters.clear()
  }

  private nextJob(): Job | null {
    while (this.queue.length) {
      const job = this.queue.shift()!
      if (this.pending.has(job.id)) return job
    }
    return null
  }

  private authorized(req: Request) {
    const got = Buffer.from(req.headers.get('authorization') || '')
    return (
      got.length === this.expected.length && timingSafeEqual(got, this.expected)
    )
  }

  private async handle(req: Request): Promise<Response> {
    // Host allowlist blocks DNS rebinding; the bearer token blocks other local origins.
    const host = req.headers.get('host')
    if (host !== `${HOST}:${this.port}` && host !== `localhost:${this.port}`)
      return json(403, { error: 'Invalid host' })
    if (req.method === 'OPTIONS') return json(204, null)
    if (req.method !== 'POST' || !this.authorized(req))
      return json(403, { error: 'Invalid pairing token' })

    let body: any
    try {
      const text = await req.text()
      body = text ? JSON.parse(text) : {}
      if (!body || typeof body !== 'object' || Array.isArray(body))
        throw Error('Body must be a JSON object')
    } catch (e: any) {
      return json(400, { error: String(e?.message || e) })
    }

    const path = new URL(req.url).pathname
    if (path === '/mcp/call') return this.proxyCall(req, body)
    if (path === '/status') return json(200, this.status())
    if (path === '/connect') return this.connect(body)

    if (!this.active() || body.sessionId !== this.peer!.id)
      return json(409, { error: 'Session expired. Reconnect the plugin.' })
    this.peer!.seen = Date.now()

    if (path === '/disconnect') {
      this.peer = null
      this.rejectAll('Figma plugin disconnected')
      this.wake()
      return json(200, { ok: true })
    }
    if (path === '/poll') return this.poll(req, body)
    if (path === '/result') {
      const p = this.pending.get(body.id)
      if (!p) return json(200, { ignored: true })
      this.pending.delete(body.id)
      clearTimeout(p.timer)
      p.cleanup()
      if (body.ok === true) p.resolve(body.result)
      else p.reject(Error(String(body.error || 'Plugin error')))
      return json(200, { ok: true })
    }
    return json(404, { error: 'Unknown endpoint' })
  }

  private connect(body: any): Response {
    if (
      typeof body.sessionId !== 'string' ||
      !body.sessionId ||
      body.sessionId.length > 100
    )
      return json(400, { error: 'Invalid session' })
    const current = this.peer
    if (current && current.id === body.sessionId) {
      // Same plugin session reconnecting after a transient error: keep its pending work.
      Object.assign(current, {
        seen: Date.now(),
        write: body.write === true,
        document: body.document ?? current.document,
      })
      return json(200, { ok: true, version: VERSION })
    }
    if (this.active())
      return json(409, {
        error:
          'Another Figma plugin window is connected. Close it or press Disconnect there first.',
      })
    if (this.peer) this.rejectAll('Figma plugin session replaced')
    this.peer = {
      id: body.sessionId,
      seen: Date.now(),
      polling: 0,
      write: body.write === true,
      document: body.document,
    }
    this.log('Plugin connected')
    return json(200, { ok: true, version: VERSION })
  }

  private async poll(req: Request, body: any): Promise<Response> {
    const peer = this.peer!
    peer.write = body.write === true
    if (body.document !== undefined) peer.document = body.document
    if (body.busy) return json(200, { job: null })

    let job = this.nextJob()
    const wait = Math.min(Math.max(Number(body.wait) || 0, 0), MAX_POLL_WAIT)
    if (!job && wait > 0) {
      peer.polling++
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer)
          this.waiters.delete(done)
          req.signal.removeEventListener('abort', done)
          resolve()
        }
        const timer = setTimeout(done, wait)
        this.waiters.add(done)
        req.signal.addEventListener('abort', done, { once: true })
      })
      peer.polling--
      peer.seen = Date.now()
      // Never hand a job to a request whose client already went away, or to a replaced session.
      if (req.signal.aborted || this.peer !== peer)
        return json(200, { job: null })
      job = this.nextJob()
    }
    return json(200, { job })
  }

  private async proxyCall(req: Request, body: any): Promise<Response> {
    if (typeof body.tool !== 'string')
      return json(400, { error: 'Missing tool' })
    const controller = new AbortController()
    const onAbort = () => controller.abort()
    req.signal.addEventListener('abort', onAbort, { once: true })
    try {
      return json(
        200,
        await this.executor(body.tool, body.args ?? {}, controller.signal)
      )
    } finally {
      req.signal.removeEventListener('abort', onAbort)
    }
  }
}
