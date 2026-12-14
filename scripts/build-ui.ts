// Bundles the plugin sandbox and UI, lowers syntax to ES2017 and inlines the UI script.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = fileURLToPath(new URL('../', import.meta.url));
const dist = new URL('../plugin/dist/', import.meta.url);
await mkdir(dist, { recursive: true });

async function bundle(entry: string): Promise<string> {
  const result = await Bun.build({ entrypoints: [`${root}plugin/${entry}.ts`], target: 'browser', format: 'iife', minify: false });
  if (!result.success) {
    for (const log of result.logs) console.error(log);
    throw Error(`Plugin build failed: ${entry}`);
  }
  const code = await result.outputs[0].text();
  // Bun does not down-level syntax; Figma's sandbox may reject ?. ?? and object spread.
  return ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2017, module: ts.ModuleKind.None, removeComments: false } }).outputText;
}

const main = await bundle('main');
const ui = await bundle('ui');
await writeFile(new URL('main.js', dist), main);
const template = await readFile(new URL('../plugin/ui.template.html', import.meta.url), 'utf8');
await writeFile(new URL('ui.html', dist), template.replace('/*__SCRIPT__*/', () => ui.replace(/<\/script/gi, '<\\/script')));
console.log(`plugin/dist/main.js ${(main.length / 1024).toFixed(1)} KB, plugin/dist/ui.html ${(ui.length / 1024).toFixed(1)} KB`);
