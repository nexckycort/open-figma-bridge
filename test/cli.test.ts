import { afterAll, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dirs: string[] = []
afterAll(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true })
})

async function cli(...args: string[]) {
  const home = await mkdtemp(join(tmpdir(), 'ofb-cli-'))
  dirs.push(home)
  const binary = process.env.FIGMA_BRIDGE_TEST_BINARY
  const r = spawnSync(
    binary || process.execPath,
    binary ? args : ['server/index.ts', ...args],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        XDG_DATA_HOME: join(home, 'data'),
        LOCALAPPDATA: join(home, 'data'),
        FIGMA_BRIDGE_STATE_DIR: join(home, 'state'),
      },
    }
  )
  return { ...r, home }
}

test('install writes the plugin files and the pairing token', async () => {
  const r = await cli('install', '--no-clients')
  expect(r.status).toBe(0)
  const plugin = join(r.home, 'data', 'open-figma-bridge', 'plugin')
  const manifest = JSON.parse(
    await readFile(join(plugin, 'manifest.json'), 'utf8')
  )
  expect(manifest.main).toBe('dist/main.js')
  expect(await readFile(join(plugin, 'dist', 'ui.html'), 'utf8')).toContain(
    'Open Figma Bridge'
  )
  expect(
    (await readFile(join(plugin, 'dist', 'main.js'), 'utf8')).length
  ).toBeGreaterThan(1000)
  const token = (await readFile(join(r.home, 'state', 'token'), 'utf8')).trim()
  expect(r.stdout).toContain(token)
  expect(r.stdout).toContain(join(plugin, 'manifest.json'))
})

test('token, version, help and unknown commands', async () => {
  const token = await cli('token')
  expect(token.stdout.trim()).toMatch(/^[a-f0-9]{48}$/)
  const pkg = JSON.parse(await readFile('package.json', 'utf8'))
  expect((await cli('version')).stdout.trim()).toBe(pkg.version)
  expect((await cli('--help')).stdout).toContain('upgrade')
  const bad = await cli('nope')
  expect(bad.status).toBe(2)
  expect(bad.stderr).toContain('Unknown command')
})
