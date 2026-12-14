import type { Args, McpResult } from './bridge.ts'
import { errorResult, text } from './execute.ts'
import { tools, validate } from './tools.ts'
import { VERSION } from './version.ts'

const SUPPORTED_VERSIONS = [
  '2025-11-25',
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
]
type Id = string | number | null

const INSTRUCTIONS = [
  'Open Figma Bridge reads and edits the Figma file where the "Open Figma Bridge" plugin is running.',
  'Typical flow: get_metadata (or the user selection) -> get_design_context on a focused node -> get_screenshot for visual truth -> download_assets for images and icons.',
  'Node IDs from Figma URLs (node-id=1-2) are accepted. fileKey is optional.',
  'Write tools stay disabled until the user enables "Allow edits" in the plugin.',
].join(' ')

const PROMPT_TEXT =
  'Inspect the active Figma file with get_design_tokens, get_styles, get_components and get_design_context. ' +
  'Produce concise rules for reusable components, typography, spacing, colors, responsive layouts, and accessible implementation. ' +
  'Do not invent tokens or mappings.'

class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string
  ) {
    super(message)
  }
}

export type Execute = (
  name: string,
  args: Args,
  signal: AbortSignal
) => Promise<McpResult>

export function createMcpServer(
  execute: Execute,
  send: (msg: unknown) => void
) {
  let initialized = false
  const inflight = new Map<Id, AbortController>()
  const running = new Set<Promise<unknown>>()

  async function dispatch(
    method: string,
    params: any,
    signal: AbortSignal
  ): Promise<unknown> {
    switch (method) {
      case 'initialize':
        initialized = true
        return {
          protocolVersion: SUPPORTED_VERSIONS.includes(params?.protocolVersion)
            ? params.protocolVersion
            : SUPPORTED_VERSIONS[0],
          capabilities: {
            tools: { listChanged: false },
            prompts: { listChanged: false },
          },
          serverInfo: {
            name: 'open-figma-bridge',
            title: 'Open Figma Bridge',
            version: VERSION,
          },
          instructions: INSTRUCTIONS,
        }
      case 'ping':
        return {}
      case 'tools/list':
        return { tools }
      case 'prompts/list':
        return {
          prompts: [
            {
              name: 'create_design_system_rules',
              description:
                'Produce design-system implementation rules from the active file.',
            },
          ],
        }
      case 'prompts/get':
        if (params?.name !== 'create_design_system_rules')
          throw new RpcError(-32602, 'Unknown prompt')
        return { messages: [{ role: 'user', content: text(PROMPT_TEXT) }] }
      case 'tools/call': {
        if (!initialized) throw new RpcError(-32002, 'Server not initialized')
        const tool = tools.find((t) => t.name === params?.name)
        if (!tool) throw new RpcError(-32602, 'Unknown tool: ' + params?.name)
        const args = params?.arguments ?? {}
        try {
          validate(args, tool.inputSchema)
        } catch (e: any) {
          return errorResult(e.message)
        }
        return execute(tool.name, args, signal)
      }
      default:
        throw new RpcError(-32601, 'Method not found: ' + method)
    }
  }

  async function handleMessage(msg: any): Promise<unknown> {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg))
      return {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Invalid request' },
      }
    const hasId = Object.hasOwn(msg, 'id')
    // Responses to server-initiated requests: nothing to do (this server sends none).
    if (typeof msg.method !== 'string') {
      if (hasId && ('result' in msg || 'error' in msg)) return undefined
      return {
        jsonrpc: '2.0',
        id: hasId ? msg.id : null,
        error: { code: -32600, message: 'Invalid request' },
      }
    }
    if (!hasId) {
      if (msg.method === 'notifications/cancelled')
        inflight.get(msg.params?.requestId)?.abort()
      return undefined
    }
    if (msg.jsonrpc !== '2.0')
      return {
        jsonrpc: '2.0',
        id: msg.id,
        error: { code: -32600, message: 'Invalid request' },
      }
    const controller = new AbortController()
    inflight.set(msg.id, controller)
    try {
      const result = await dispatch(msg.method, msg.params, controller.signal)
      // A cancelled request must not receive a response.
      if (controller.signal.aborted) return undefined
      return { jsonrpc: '2.0', id: msg.id, result }
    } catch (e: any) {
      if (controller.signal.aborted) return undefined
      return {
        jsonrpc: '2.0',
        id: msg.id,
        error: {
          code: e instanceof RpcError ? e.code : -32603,
          message: String(e?.message || e),
        },
      }
    } finally {
      inflight.delete(msg.id)
    }
  }

  async function handleLine(line: string) {
    let parsed: any
    try {
      parsed = JSON.parse(line)
    } catch {
      send({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error' },
      })
      return
    }
    if (Array.isArray(parsed)) {
      if (!parsed.length)
        return send({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32600, message: 'Invalid request' },
        })
      const replies = (await Promise.all(parsed.map(handleMessage))).filter(
        (r) => r !== undefined
      )
      if (replies.length) send(replies)
      return
    }
    const reply = await handleMessage(parsed)
    if (reply !== undefined) send(reply)
  }

  return {
    /** Processes one newline-delimited JSON-RPC message. */
    accept(line: string) {
      if (!line.trim()) return
      const p = handleLine(line).finally(() => running.delete(p))
      running.add(p)
    },
    /** Resolves once every accepted message has been answered. */
    async drain() {
      while (running.size) await Promise.allSettled(running)
    },
  }
}
