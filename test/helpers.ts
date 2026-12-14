import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export async function freePort(): Promise<number> {
  const net = createServer()
  await new Promise<void>((r) => net.listen(0, '127.0.0.1', () => r()))
  const address = net.address()
  const port = address && typeof address === 'object' ? address.port : 0
  await new Promise((r) => net.close(r))
  return port
}

export interface ServerProcess {
  child: ChildProcessWithoutNullStreams
  stderr: () => string
  rpc: (method: string, params?: unknown) => Promise<any>
  raw: (msg: unknown) => void
  next: () => Promise<any>
  call: (name: string, args?: Record<string, unknown>) => Promise<any>
  stop: () => Promise<void>
}

/** Spawns the MCP server (source or compiled binary) speaking JSON-RPC over stdio. */
export function startServer(
  port: number,
  stateDir: string,
  env: Record<string, string> = {}
): ServerProcess {
  const binary = process.env.FIGMA_BRIDGE_TEST_BINARY
  const child = spawn(
    binary || process.execPath,
    binary ? [] : ['server/index.ts'],
    {
      env: {
        ...process.env,
        FIGMA_BRIDGE_PORT: String(port),
        FIGMA_BRIDGE_STATE_DIR: stateDir,
        ...env,
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    }
  )
  let err = ''
  child.stderr.on('data', (d) => (err += d))
  const callbacks = new Map<unknown, (m: any) => void>()
  const unmatched: any[] = []
  const waiters: ((m: any) => void)[] = []
  createInterface({ input: child.stdout }).on('line', (line) => {
    const m = JSON.parse(line)
    const cb = !Array.isArray(m) && callbacks.get(m.id)
    if (cb) {
      callbacks.delete(m.id)
      cb(m)
    } else if (waiters.length) waiters.shift()!(m)
    else unmatched.push(m)
  })
  let id = 0
  const raw = (msg: unknown) => child.stdin.write(JSON.stringify(msg) + '\n')
  const rpc = (method: string, params?: unknown) =>
    new Promise<any>((resolve, reject) => {
      const i = ++id
      const timer = setTimeout(
        () => reject(Error(`RPC timeout ${method}\n${err}`)),
        10_000
      )
      callbacks.set(i, (m) => {
        clearTimeout(timer)
        resolve(m)
      })
      raw({ jsonrpc: '2.0', id: i, method, params })
    })
  return {
    child,
    stderr: () => err,
    rpc,
    raw,
    next: () =>
      unmatched.length
        ? Promise.resolve(unmatched.shift())
        : new Promise((r) => waiters.push(r)),
    call: (name, args = {}) => rpc('tools/call', { name, arguments: args }),
    stop: async () => {
      if (child.exitCode !== null || child.signalCode !== null) return
      const exited = new Promise((r) => child.once('exit', r))
      child.kill()
      await exited
    },
  }
}

export async function readToken(stateDir: string): Promise<string> {
  for (let i = 0; i < 200; i++) {
    try {
      const token = (await readFile(join(stateDir, 'token'), 'utf8')).trim()
      if (/^[a-f0-9]{48}$/.test(token)) return token
    } catch {}
    await sleep(25)
  }
  throw Error('token file not created')
}

export async function waitFor(
  check: () => boolean | Promise<boolean>,
  what: string,
  ms = 5000
) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await check()) return
    await sleep(25)
  }
  throw Error('Timed out waiting for ' + what)
}

/** Minimal fake plugin: speaks the bridge HTTP protocol. */
export function fakePlugin(
  port: number,
  token: string,
  sessionId = 'plugin-1'
) {
  const send = async (
    path: string,
    data: Record<string, unknown>,
    auth = token
  ) => {
    const r = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + auth,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ sessionId, ...data }),
    })
    return { status: r.status, body: await r.json().catch(() => null) }
  }
  return {
    send,
    connect: (write = false) =>
      send('/connect', { write, document: { name: 'Test file' } }),
    poll: (write = false, wait = 2000) => send('/poll', { write, wait }),
    /** Polls until a job arrives, answers it with `result`, and returns the job. */
    async fulfill(result: unknown, write = false, ok = true) {
      for (let i = 0; i < 20; i++) {
        const { body } = await send('/poll', { write, wait: 1000 })
        if (body?.job) {
          await send(
            '/result',
            ok
              ? { id: body.job.id, ok, result }
              : { id: body.job.id, ok, error: result }
          )
          return body.job
        }
      }
      throw Error('no job received')
    },
  }
}
