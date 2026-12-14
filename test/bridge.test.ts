import { afterAll, expect, test } from 'bun:test'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { tools } from '../server/tools.ts'
import {
  fakePlugin,
  freePort,
  readToken,
  sleep,
  startServer,
  waitFor,
  type ServerProcess,
} from './helpers.ts'

const cleanup: (() => Promise<unknown>)[] = []
afterAll(async () => {
  for (const fn of cleanup.reverse()) await fn().catch(() => {})
})

async function setup(env: Record<string, string> = {}) {
  const port = await freePort()
  const dir = await mkdtemp(join(tmpdir(), 'figma-bridge-test-'))
  cleanup.push(() => rm(dir, { recursive: true, force: true }))
  const spawn = () => {
    const s = startServer(port, dir, env)
    cleanup.push(() => s.stop())
    return s
  }
  const server = spawn()
  const token = await readToken(dir)
  await server.rpc('initialize', { protocolVersion: '2025-11-25' })
  return { port, dir, token, server, spawn }
}

const json = (r: any) => JSON.parse(r.result.content[0].text)

test('MCP handshake, pairing, screenshots, assets and write gating', async () => {
  const { port, dir, token, server } = await setup()
  if (process.platform !== 'win32')
    expect((await stat(join(dir, 'token'))).mode & 0o777).toBe(0o600)

  const list = await server.rpc('tools/list')
  expect(list.result.tools.length).toBe(tools.length)
  expect((await server.rpc('prompts/list')).result.prompts.length).toBe(1)
  expect((await server.rpc('nope')).error.code).toBe(-32601)
  expect((await server.call('not_a_tool')).error.code).toBe(-32602)
  expect((await server.call('get_selection')).result.isError).toBe(true)

  const plugin = fakePlugin(port, token)
  expect(
    (await plugin.send('/connect', {}, 'wrong'.padEnd(48, '0'))).status
  ).toBe(403)
  expect((await plugin.connect()).status).toBe(200)
  expect((await fakePlugin(port, token, 'other').connect()).status).toBe(409)
  // A reconnect from the same session is accepted.
  expect((await plugin.connect()).status).toBe(200)

  const status = json(await server.call('get_bridge_status'))
  expect(status).toMatchObject({
    connected: true,
    role: 'primary',
    writeEnabled: false,
  })

  let p = server.call('get_selection')
  await plugin.fulfill({ selection: [{ id: '1:2' }] })
  expect(json(await p).selection).toEqual([{ id: '1:2' }])

  p = server.call('get_screenshot', { nodeId: '1:2' })
  await plugin.fulfill({ nodeId: '1:2', image: 'aGVsbG8=' })
  const shot = (await p).result
  expect(shot.content[1]).toEqual({
    type: 'image',
    data: 'aGVsbG8=',
    mimeType: 'image/png',
  })

  p = server.call('get_design_context', {})
  await plugin.fulfill({
    tree: [{ id: '1:1', name: 'Frame', type: 'FRAME', width: 10, height: 10 }],
  })
  const ctx = (await p).result
  expect(ctx.content).toHaveLength(2)
  expect(ctx.content[1].text).toContain('data-figma-id="1:1"')

  const out = join(dir, 'assets')
  p = server.call('download_assets', { nodeIds: ['1:2'], outputDir: out })
  await plugin.fulfill({
    files: [
      { nodeId: '1:2', name: '../../Bad Name', ext: 'svg', base64: 'aGVsbG8=' },
    ],
  })
  const file = json(await p).files[0]
  expect(file.path).toBe(join(out, 'bad-name-1-2.svg'))
  expect(await readFile(file.path, 'utf8')).toBe('hello')

  p = server.call('download_assets', { nodeIds: ['1:2'] })
  await plugin.fulfill({
    files: [{ nodeId: '1:2', name: 'x', ext: 'exe', base64: 'aGVsbG8=' }],
  })
  expect((await p).result.isError).toBe(true)

  p = server.call('get_selection')
  await plugin.fulfill('Node not found', false, false)
  expect((await p).result).toMatchObject({
    isError: true,
    content: [{ text: 'Node not found' }],
  })

  expect(
    (await server.call('delete_node', { nodeId: '1:2' })).result.content[0].text
  ).toContain('Edits are disabled')
  await plugin.poll(true, 0)
  p = server.call('delete_node', { nodeId: '1:2' })
  await plugin.fulfill({ deleted: '1:2' }, true)
  expect(json(await p).deleted).toBe('1:2')

  await plugin.send('/disconnect', {})
  expect((await server.call('get_selection')).result.isError).toBe(true)
})

test('JSON-RPC: responses ignored, batches, notifications and cancellation', async () => {
  const { port, token, server } = await setup()
  // A response object (no method) must not be answered.
  server.raw({ jsonrpc: '2.0', id: 999, result: {} })
  server.raw([
    { jsonrpc: '2.0', id: 'a', method: 'ping' },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 'b', method: 'tools/list' },
  ])
  const batch = await server.next()
  expect(Array.isArray(batch)).toBe(true)
  expect(batch.map((r: any) => r.id)).toEqual(['a', 'b'])

  const plugin = fakePlugin(port, token)
  await plugin.connect()
  server.raw({
    jsonrpc: '2.0',
    id: 'slow',
    method: 'tools/call',
    params: { name: 'get_selection', arguments: {} },
  })
  await waitFor(
    async () => json(await server.call('get_bridge_status')).queued === 1,
    'queued job'
  )
  server.raw({
    jsonrpc: '2.0',
    method: 'notifications/cancelled',
    params: { requestId: 'slow' },
  })
  await waitFor(
    async () => json(await server.call('get_bridge_status')).queued === 0,
    'cancelled job removed'
  )
  // The cancelled job is never handed to the plugin.
  expect((await plugin.poll(false, 0)).body.job).toBeNull()
})

test('long poll hands out jobs as soon as they are queued', async () => {
  const { port, token, server } = await setup()
  const plugin = fakePlugin(port, token)
  await plugin.connect()
  const started = Date.now()
  const polling = plugin.poll(false, 3000)
  await sleep(300)
  const call = server.call('get_selection')
  const { body } = await polling
  expect(body.job.tool).toBe('get_selection')
  expect(Date.now() - started).toBeLessThan(2500)
  await plugin.send('/result', {
    id: body.job.id,
    ok: true,
    result: { selection: [] },
  })
  expect(json(await call).selection).toEqual([])
})

test('token persists across restarts; a second process proxies and takes over', async () => {
  const { port, dir, token, server, spawn } = await setup()
  const plugin = fakePlugin(port, token)
  await plugin.connect()

  const second: ServerProcess = spawn()
  await second.rpc('initialize', { protocolVersion: '2025-06-18' })
  expect(await readToken(dir)).toBe(token)
  const status = json(await second.call('get_bridge_status'))
  expect(status).toMatchObject({ role: 'proxy', connected: true })

  const p = second.call('get_selection')
  await plugin.fulfill({ selection: [{ id: '9:9' }] })
  expect(json(await p).selection).toEqual([{ id: '9:9' }])

  // Primary exits: the proxy takes over the port on its next call, with the same token.
  await server.stop()
  const after = json(await second.call('get_bridge_status'))
  expect(after).toMatchObject({ role: 'primary', connected: false })
  expect((await plugin.connect()).status).toBe(200)
  expect(json(await second.call('get_bridge_status')).connected).toBe(true)
}, 20_000)

test('a lost plugin heartbeat rejects pending calls instead of waiting for the timeout', async () => {
  const { port, token, server } = await setup({ FIGMA_BRIDGE_STALE_MS: '600' })
  const plugin = fakePlugin(port, token)
  await plugin.connect()
  const started = Date.now()
  const r = await server.call('get_selection')
  expect(r.result.content[0].text).toContain('connection lost')
  expect(Date.now() - started).toBeLessThan(5000)
})
