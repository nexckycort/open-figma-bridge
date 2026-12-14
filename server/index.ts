import { createInterface } from 'node:readline'
import { Bridge, HOST, type Args, type McpResult } from './bridge.ts'
import { errorResult, execute, text } from './execute.ts'
import { createMcpServer } from './mcp.ts'
import { loadToken, tokenPath } from './state.ts'
import { VERSION } from './version.ts'

if (process.argv.includes('--version')) {
  console.log(VERSION)
  process.exit(0)
}
if (process.argv.includes('--help')) {
  console.log(`Open Figma Bridge ${VERSION}: local MCP server (stdio) for Figma.

Register it in your MCP client, e.g.  claude mcp add figma-local -- /path/to/open-figma-bridge
Pairing token: ${tokenPath()}

  --print-token   print the pairing token and exit
  --version       print the version

Environment: FIGMA_BRIDGE_PORT (default 3055), FIGMA_BRIDGE_STATE_DIR (default ~/.open-figma-bridge)`)
  process.exit(0)
}

const PORT = Number(process.env.FIGMA_BRIDGE_PORT || 3055)
const log = (...args: unknown[]) => console.error('[figma-bridge]', ...args)

if (process.argv.includes('--print-token')) {
  console.log(await loadToken())
  process.exit(0)
}

let token = await loadToken()
let bridge: Bridge | null = null

const isAddrInUse = (e: any) =>
  e?.code === 'EADDRINUSE' ||
  /EADDRINUSE|address already in use|port \d+ in use/i.test(String(e?.message))
// Only a refused connection proves the request never reached the primary, so it is safe to re-run.
const isRefused = (e: any) =>
  ['ConnectionRefused', 'ECONNREFUSED'].includes(e?.code) ||
  /unable to connect|refused/i.test(String(e?.message))

/** Tries to own the port. Returns false when another bridge process already does. */
function becomePrimary(): boolean {
  const candidate: Bridge = new Bridge(
    PORT,
    token,
    (name, args, signal): Promise<McpResult> =>
      execute(candidate, name, args, signal),
    log
  )
  try {
    candidate.listen()
  } catch (e) {
    if (isAddrInUse(e)) return false
    throw e
  }
  bridge = candidate
  log(
    `Listening on http://${HOST}:${PORT} (primary). Pairing token: ${tokenPath()}`
  )
  return true
}

async function forward(
  name: string,
  args: Args,
  signal: AbortSignal,
  retried = false
): Promise<McpResult> {
  const r = await fetch(`http://${HOST}:${PORT}/mcp/call`, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ tool: name, args }),
    signal,
  })
  if (r.status === 403 && !retried) {
    // The token file may have been rotated by hand; reload once.
    token = await loadToken()
    return forward(name, args, signal, true)
  }
  if (!r.ok)
    throw Error(
      `Port ${PORT} is used by another program (HTTP ${r.status}). Set FIGMA_BRIDGE_PORT or free the port.`
    )
  const result: McpResult = await r.json()
  return result
}

async function run(
  name: string,
  args: Args,
  signal: AbortSignal
): Promise<McpResult> {
  if (bridge) return execute(bridge, name, args, signal)
  try {
    const result = await forward(name, args, signal)
    if (name === 'get_bridge_status' && !result.isError) {
      const status = JSON.parse(result.content[0].text)
      return {
        content: [text({ ...status, role: 'proxy', proxyVersion: VERSION })],
      }
    }
    return result
  } catch (e: any) {
    if (signal.aborted) return errorResult('Request cancelled')
    if (!isRefused(e)) return errorResult(String(e?.message || e))
    // The primary process exited: take over the port (the plugin reconnects with the same token).
    if (becomePrimary()) return execute(bridge!, name, args, signal)
    try {
      return await forward(name, args, signal)
    } catch (e2: any) {
      return errorResult(String(e2?.message || e2))
    }
  }
}

if (!becomePrimary())
  log(
    `Port ${PORT} is owned by another bridge process; forwarding tool calls to it (proxy).`
  )

const mcp = createMcpServer(run, (msg) =>
  process.stdout.write(JSON.stringify(msg) + '\n')
)
let closing = false

async function shutdown() {
  if (closing) return
  closing = true
  // Flush in-flight replies, but never hang forever on a slow plugin call.
  await Promise.race([mcp.drain(), new Promise((r) => setTimeout(r, 10_000))])
  bridge?.close()
  process.exit(0)
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity })
rl.on('line', (line) => mcp.accept(line))
rl.on('close', () => void shutdown())
process.on('SIGINT', () => void shutdown())
process.on('SIGTERM', () => void shutdown())
