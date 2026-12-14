// Re-runs the MCP integration tests against the compiled executable.
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'

const binary = resolve(
  'dist/open-figma-bridge' + (process.platform === 'win32' ? '.exe' : '')
)
const result = spawnSync(
  process.execPath,
  ['test', 'test/bridge.test.ts', 'test/cli.test.ts'],
  {
    stdio: 'inherit',
    env: { ...process.env, FIGMA_BRIDGE_TEST_BINARY: binary },
  }
)
process.exit(result.status ?? 1)
