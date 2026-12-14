// Bundles the plugin sandbox and UI, lowers syntax to ES2017 and inlines the UI script.
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const dist = new URL('../plugin/dist/', import.meta.url)
await mkdir(dist, { recursive: true })

async function bundle(entry: string): Promise<string> {
  const result = await Bun.build({
    entrypoints: [`${root}plugin/${entry}.ts`],
    target: 'browser',
    format: 'iife',
    minify: false,
  })
  if (!result.success) {
    for (const log of result.logs) console.error(log)
    throw Error(`Plugin build failed: ${entry}`)
  }
  return lower(await result.outputs[0].text(), entry)
}

// Bun does not down-level syntax and Figma's sandbox may reject ?. ?? and
// object spread, so the bundle goes through the TypeScript compiler (tsc).
async function lower(code: string, entry: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'ofb-lower-'))
  try {
    const input = join(dir, `${entry}.js`)
    await writeFile(input, code)
    const out = join(dir, 'out')
    const tsc = spawnSync(
      process.execPath,
      [
        `${root}node_modules/typescript/bin/tsc`,
        input,
        '--ignoreConfig',
        '--allowJs',
        '--target',
        'es2017',
        '--module',
        'esnext',
        '--skipLibCheck',
        '--types',
        '',
        '--outDir',
        out,
      ],
      { encoding: 'utf8' }
    )
    const emitted = await readFile(join(out, `${entry}.js`), 'utf8').catch(
      () => null
    )
    if (emitted === null) {
      throw Error(`tsc failed to lower ${entry}:\n${tsc.stdout}${tsc.stderr}`)
    }
    return emitted
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

const main = await bundle('main')
const ui = await bundle('ui')
await writeFile(new URL('main.js', dist), main)
const template = await readFile(
  new URL('../plugin/ui.template.html', import.meta.url),
  'utf8'
)
await writeFile(
  new URL('ui.html', dist),
  template.replace('/*__SCRIPT__*/', () =>
    ui.replace(/<\/script/gi, '<\\/script')
  )
)
console.log(
  `plugin/dist/main.js ${(main.length / 1024).toFixed(1)} KB, plugin/dist/ui.html ${(ui.length / 1024).toFixed(1)} KB`
)
