import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import type { Args, Bridge, McpResult } from './bridge.ts'
import { generateHTML } from './codegen.ts'
import { tools, validate } from './tools.ts'

const ASSET_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'svg',
  'pdf',
  'gif',
  'webp',
  'mp4',
  'bin',
])

export const text = (t: unknown) => ({
  type: 'text',
  text: typeof t === 'string' ? t : (JSON.stringify(t, null, 0) ?? 'null'),
})
export const errorResult = (message: string): McpResult => ({
  isError: true,
  content: [text(message)],
})

let tempDir: Promise<string> | null = null
const defaultAssetDir = () =>
  (tempDir ??= mkdtemp(join(tmpdir(), 'open-figma-bridge-')))

const slug = (s: unknown) =>
  (typeof s === 'string' || typeof s === 'number' ? String(s) : '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)

async function writeAssets(files: any[], outputDir: unknown) {
  let dir: string
  if (outputDir !== undefined) {
    if (typeof outputDir !== 'string' || !isAbsolute(outputDir))
      throw Error('outputDir must be an absolute path')
    dir = resolve(outputDir)
    await mkdir(dir, { recursive: true })
  } else {
    dir = await defaultAssetDir()
  }
  const used = new Set<string>()
  const written = []
  for (const f of files) {
    const ext = String(f.ext).toLowerCase()
    if (!ASSET_EXTENSIONS.has(ext))
      throw Error('Invalid asset extension: ' + ext)
    const base = [
      slug(f.name) || 'asset',
      slug(f.nodeId),
      f.kind === 'source' ? 'source' : '',
    ]
      .filter(Boolean)
      .join('-')
    let name = `${base}.${ext}`
    for (let i = 2; used.has(name); i++) name = `${base}-${i}.${ext}`
    used.add(name)
    const path = join(dir, name)
    const data = Buffer.from(String(f.base64), 'base64')
    await writeFile(path, data, { mode: 0o600 })
    written.push({
      nodeId: f.nodeId,
      name: f.name,
      kind: f.kind,
      path,
      bytes: data.length,
    })
  }
  return written
}

/** Converts a plugin result into MCP content blocks. */
export async function format(result: any, args: Args): Promise<McpResult> {
  if (!result || typeof result !== 'object' || Array.isArray(result))
    return { content: [text(result ?? 'OK')] }
  const content: any[] = []
  if (typeof result.image === 'string') {
    content.push({ type: 'image', data: result.image, mimeType: 'image/png' })
    delete result.image
  }
  if (Array.isArray(result.files))
    result.files = await writeAssets(result.files, args.outputDir)
  let code: string | undefined
  if (result.code && typeof result.code.source === 'string') {
    code = result.code.source
    delete result.code.source
  }
  if (Object.keys(result).length) content.unshift(text(result))
  if (code) content.push(text(code))
  return { content: content.length ? content : [text('OK')] }
}

/** Executes one tool call against the connected plugin. Never throws. */
export async function execute(
  bridge: Bridge,
  name: string,
  args: Args,
  signal: AbortSignal
): Promise<McpResult> {
  const tool = tools.find((t) => t.name === name)
  if (!tool) return errorResult('Unknown tool: ' + name)
  try {
    validate(args, tool.inputSchema)
    if (name === 'get_bridge_status')
      return { content: [text(bridge.status())] }
    const result = await bridge.invoke(name, args, signal)
    if (
      name === 'get_design_context' &&
      args.includeCode !== false &&
      Array.isArray(result?.tree)
    ) {
      const hint =
        typeof args.clientFrameworks === 'string' && args.clientFrameworks
          ? ` Translate it to ${args.clientFrameworks} and reuse the project's existing components and tokens.`
          : ''
      result.code = {
        language: 'html',
        source: generateHTML(result.tree),
        notes:
          'Approximate HTML/CSS scaffold (next content block). Elements marked data-asset-needed should be exported with download_assets.' +
          hint,
      }
    }
    return await format(result, args)
  } catch (e: any) {
    return errorResult(String(e?.message || e))
  }
}
