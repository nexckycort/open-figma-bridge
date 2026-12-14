import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
const path = resolve('dist/open-figma-bridge' + (process.platform === 'win32' ? '.exe' : ''));
const result = spawnSync(process.execPath, ['test', 'test/bridge.test.ts'], { stdio: 'inherit', env: { ...process.env, FIGMA_BRIDGE_TEST_BINARY: path } });
process.exit(result.status ?? 1);
