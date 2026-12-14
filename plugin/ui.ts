// Plugin UI iframe: pairs with the local bridge server and relays jobs to the sandbox.
import type { DocumentInfo, MainToUi } from './protocol.ts'

const ENDPOINT = 'http://127.0.0.1:3055'
const POLL_WAIT = 20_000
const MAX_RESULT_CHARS = 40 * 1024 * 1024
const TOKEN_PATTERN = /^[a-f0-9]{48}$/

function $(id: 'connect' | 'disconnect'): HTMLButtonElement
function $(id: 'token' | 'write'): HTMLInputElement
function $(id: string): HTMLElement
function $(id: string): HTMLElement {
  const el = document.getElementById(id)
  if (!el) throw Error('Missing UI element ' + id)
  return el
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message)
  }
}

const newSession = () =>
  crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`

let token = ''
let session = newSession()
let connected = false
let running = false // true while the connect/poll loop should keep going
let busy = false
let completed = 0
let generation = 0
let documentInfo: DocumentInfo | null = null

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const post = (msg: Record<string, unknown>) =>
  parent.postMessage({ pluginMessage: msg }, '*')

function setStatus(message: string, kind: 'good' | 'warn' | 'bad' = 'bad') {
  $('status').textContent = message
  $('status').className = kind
}

function display() {
  $('connect').disabled = running
  $('disconnect').disabled = !running
  $('token').disabled = running
  $('write').disabled = !connected
  $('count').textContent = String(completed)
  $('file').textContent = documentInfo?.name || '—'
  const selection = documentInfo?.selection || []
  $('selection').textContent = selection.length
    ? selection.map((n) => n.name).join(', ')
    : 'No selection'
}

function sendPermissions() {
  post({ type: 'permissions', write: connected && $('write').checked })
}

async function call(
  path: string,
  data: Record<string, unknown>,
  timeout = 10_000
) {
  let r: Response
  try {
    r = await fetch(ENDPOINT + path, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(timeout),
    })
  } catch (e: any) {
    throw new HttpError(
      0,
      e?.name === 'TimeoutError' ? 'timeout' : 'local server not reachable'
    )
  }
  const body = await r.json().catch(() => ({}))
  if (!r.ok) throw new HttpError(r.status, body.error || r.statusText)
  return body
}

function stop(message: string, resetWrite = true) {
  generation++
  running = false
  connected = false
  if (resetWrite) $('write').checked = false
  sendPermissions()
  setStatus(message)
  display()
}

/** Connect, then long-poll for jobs. Reconnects with backoff until stopped. */
async function loop(gen: number) {
  let backoff = 1000
  while (gen === generation) {
    try {
      if (!connected) {
        await call('/connect', {
          sessionId: session,
          write: $('write').checked,
          document: documentInfo,
        })
        if (gen !== generation) return
        connected = true
        backoff = 1000
        post({ type: 'save-token', token })
        sendPermissions()
        setStatus('Connected · local only', 'good')
        display()
      }
      const { job } = await call(
        '/poll',
        {
          sessionId: session,
          write: $('write').checked,
          document: documentInfo,
          busy,
          wait: busy ? 0 : POLL_WAIT,
        },
        POLL_WAIT + 10_000
      )
      if (gen !== generation) return
      if (job) {
        busy = true
        display()
        post({ type: 'job', ...job })
      } else if (busy) {
        await sleep(2000) // heartbeat while the sandbox works on a long job
      }
    } catch (e: any) {
      if (gen !== generation) return
      if (e instanceof HttpError && e.status === 403) {
        post({ type: 'save-token', token: '' })
        stop(
          'Invalid pairing token. Copy it again from ~/.open-figma-bridge/token.'
        )
        return
      }
      const wasConnected = connected
      connected = false
      display()
      if (e instanceof HttpError && e.status === 409 && !wasConnected) {
        setStatus(
          'Another plugin window is connected to the bridge. Retrying…',
          'warn'
        )
      } else {
        setStatus(
          `Waiting for the local MCP server (${e.message}). Retrying…`,
          'warn'
        )
      }
      await sleep(backoff)
      backoff = Math.min(backoff * 2, 10_000)
    }
  }
}

function start() {
  if (running) return
  token = $('token').value.trim()
  if (!TOKEN_PATTERN.test(token)) {
    setStatus('Paste the 48-character pairing token.')
    return
  }
  running = true
  setStatus('Connecting…', 'warn')
  display()
  void loop(++generation)
}

async function disconnect() {
  const old = session
  const wasConnected = connected
  stop('Disconnected')
  session = newSession()
  if (wasConnected) {
    try {
      await call('/disconnect', { sessionId: old })
    } catch {}
  }
}

async function deliver(m: Extract<MainToUi, { type: 'result' }>) {
  let payload = {
    sessionId: session,
    id: m.id,
    ok: m.ok,
    result: m.result,
    error: m.error,
  }
  if (JSON.stringify(payload).length > MAX_RESULT_CHARS) {
    payload = {
      sessionId: session,
      id: m.id,
      ok: false,
      result: undefined,
      error:
        'Result is too large for the bridge. Narrow the request (smaller node, lower maxNodes, scale or fewer assets).',
    }
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await call('/result', payload, 60_000)
      return true
    } catch (e: any) {
      if (e instanceof HttpError && (e.status === 403 || e.status === 409))
        return false
      await sleep(500 * (attempt + 1))
    }
  }
  return false
}

window.addEventListener('message', async (event) => {
  if (event.source !== parent) return
  const data: { pluginMessage?: MainToUi } | undefined = event.data
  const m = data?.pluginMessage
  if (!m) return
  if (m.type === 'info') {
    documentInfo = m.document
    display()
  } else if (m.type === 'token') {
    if (m.token && TOKEN_PATTERN.test(m.token) && !running) {
      $('token').value = m.token
      start()
    }
  } else if (m.type === 'result') {
    try {
      if (await deliver(m)) completed++
      else setStatus('Could not deliver a result to the MCP server.', 'warn')
    } finally {
      busy = false
      display()
    }
  }
})

$('connect').addEventListener('click', start)
$('disconnect').addEventListener('click', () => void disconnect())
$('write').addEventListener('change', sendPermissions)
$('token').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') start()
})
$('endpoint').textContent = ENDPOINT.replace('http://', '')
post({ type: 'info' })
post({ type: 'load-token' })
display()
