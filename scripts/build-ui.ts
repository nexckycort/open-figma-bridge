import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
const base = new URL('../plugin/', import.meta.url);
await mkdir(new URL('dist/', base), { recursive: true });
for (const entry of ['main', 'ui']) {
    const build = spawnSync(process.execPath, ['build', `plugin/${entry}.ts`, '--target=browser', '--format=iife', `--outfile=plugin/dist/${entry}.js`], { cwd: root, stdio: 'inherit' });
    if (build.status !== 0)
        throw Error(`Plugin build failed: ${entry}`);
}
const template = await readFile(new URL('ui.template.html', base), 'utf8');
const js = await readFile(new URL('dist/ui.js', base), 'utf8');
await writeFile(new URL('dist/ui.html', base), template.replace('/*__SCRIPT__*/', () => js.replace(/<\/script/gi, '<\\/script')));
