import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
mkdirSync('dist', { recursive: true });
const outfile = 'dist/open-figma-bridge' + (process.platform === 'win32' ? '.exe' : '');
const result = spawnSync(process.execPath, ['build', '--compile', 'server/index.ts', '--outfile', outfile], { stdio: 'inherit' });
process.exit(result.status ?? 1);
