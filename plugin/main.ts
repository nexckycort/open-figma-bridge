// Figma plugin sandbox: no eval, filesystem or network. Talks to the UI iframe only.
// The bundle is lowered to ES2017 by scripts/build-ui.ts because the sandbox may reject newer syntax.
import { WRITE_TOOLS, type DocumentInfo, type UiToMain } from './protocol.ts'

declare const __html__: string

// Node properties differ by type and editor version, and some tools use beta APIs, so the
// Plugin API is accessed through a dynamic handle and every optional surface is feature-detected.
type AnyNode = Record<string, any>
type Args = Record<string, any>
const api: Record<string, any> = figma

const writeTools = new Set(WRITE_TOOLS)
const SHARED_NAMESPACE = 'open_figma_bridge'
const MAX_ASSET_BYTES = 20 * 1024 * 1024

// ---------------------------------------------------------------------------
// Serialisation helpers

const round = (v: number, digits = 2) => {
  const f = Math.pow(10, digits)
  return Math.round(v * f) / f
}

/** JSON-safe deep copy: figma.mixed becomes "MIXED", floats are rounded. */
function clean(value: unknown): any {
  return JSON.parse(
    JSON.stringify(value, (_k, v) => {
      if (typeof v === 'symbol') return 'MIXED'
      if (typeof v === 'number' && !Number.isInteger(v)) return round(v, 4)
      return v
    })
  )
}

function get(n: AnyNode, key: string): any {
  try {
    return key in n ? n[key] : undefined
  } catch {
    return undefined
  }
}

function pick(n: AnyNode, keys: string[]): AnyNode {
  const out: AnyNode = {}
  for (const k of keys) {
    const v = get(n, k)
    if (v !== undefined) {
      try {
        out[k] = clean(v)
      } catch {}
    }
  }
  return out
}

function basic(n: AnyNode): AnyNode {
  const out: AnyNode = { id: n.id, name: n.name, type: n.type }
  for (const k of ['x', 'y', 'width', 'height']) {
    const v = get(n, k)
    if (typeof v === 'number') out[k] = round(v)
  }
  if (get(n, 'visible') === false) out.visible = false
  const kids = get(n, 'children')
  if (kids && kids.length) out.childCount = kids.length
  return out
}

const errorText = (e: any) => String((e && e.message) || e)

// ---------------------------------------------------------------------------
// Node lookup

/** Accepts "1:2", URL-style "1-2" and instance paths such as "I1-2;3-4". */
function normalizeId(id: string): string {
  return id.trim().replace(/(\d+)-(\d+)/g, '$1:$2')
}

async function byId(id: unknown): Promise<AnyNode> {
  if (typeof id !== 'string' || !id) throw Error('nodeId is required')
  const n = await api.getNodeByIdAsync(normalizeId(id))
  if (!n) throw Error('Node not found: ' + id)
  if (n.type === 'PAGE') await n.loadAsync()
  return n
}

function fileKey(): string | null {
  try {
    return api.fileKey || null
  } catch {
    return null
  }
}

/** Throws on a mismatching fileKey; returns a warning when it cannot be verified. */
function checkFileKey(a: Args): string | undefined {
  if (!a.fileKey) return undefined
  const actual = fileKey()
  if (!actual)
    return 'fileKey could not be verified by the plugin; using the file where the plugin is running.'
  if (a.fileKey !== actual)
    throw Error(
      `fileKey ${a.fileKey} does not match the open file (${actual}). Open that file in Figma and run the plugin there.`
    )
  return undefined
}

async function target(a: Args, allowPage = false): Promise<AnyNode> {
  if (a.nodeId) return byId(a.nodeId)
  const selection = api.currentPage.selection
  if (selection.length) return selection[0]
  if (allowPage) return api.currentPage
  throw Error('Select a layer in Figma or pass nodeId.')
}

function documentInfo(): DocumentInfo {
  return {
    name: api.root.name,
    fileKey: fileKey(),
    editorType: api.editorType,
    page: { id: api.currentPage.id, name: api.currentPage.name },
    pages: api.root.children.map((p: AnyNode) => ({ id: p.id, name: p.name })),
    selection: api.currentPage.selection
      .slice(0, 50)
      .map((n: AnyNode) => ({ id: n.id, name: n.name, type: n.type })),
    selectionCount: api.currentPage.selection.length,
  }
}

// ---------------------------------------------------------------------------
// Traversal

function* walk(n: AnyNode): Generator<AnyNode> {
  yield n
  const kids = get(n, 'children')
  if (kids) for (const c of kids) yield* walk(c)
}

interface Bounded {
  out: [AnyNode, number][]
  truncated: boolean
}

function bounded(
  root: AnyNode,
  a: Args = {},
  defaults = { maxNodes: 200, maxDepth: 8 }
): Bounded {
  const max = a.maxNodes ?? defaults.maxNodes
  const maxDepth = a.maxDepth ?? defaults.maxDepth
  const out: [AnyNode, number][] = []
  let truncated = false
  const visit = (node: AnyNode, depth: number) => {
    if (out.length >= max) {
      truncated = true
      return
    }
    out.push([node, depth])
    const kids = get(node, 'children')
    if (!kids || !kids.length) return
    if (depth >= maxDepth) {
      truncated = true
      return
    }
    for (const child of kids) {
      if (!a.includeHidden && get(child, 'visible') === false) continue
      if (out.length >= max) {
        truncated = true
        break
      }
      visit(child, depth + 1)
    }
  }
  visit(root, 0)
  return { out, truncated }
}

const xmlEscape = (s: unknown) =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')

function outline(n: AnyNode, a: Args) {
  const { out, truncated } = bounded(n, a, { maxNodes: 1000, maxDepth: 10 })
  const lines: string[] = []
  const stack: AnyNode[] = []
  const close = () => {
    stack.pop()
    lines.push('  '.repeat(stack.length) + '</node>')
  }
  for (const [v, depth] of out) {
    while (stack.length > depth) close()
    const attrs = Object.entries(basic(v))
      .map(([k, x]) => `${k}="${xmlEscape(x)}"`)
      .join(' ')
    lines.push('  '.repeat(depth) + `<node ${attrs}>`)
    stack.push(v)
  }
  while (stack.length) close()
  return { xml: lines.join('\n'), truncated }
}

// ---------------------------------------------------------------------------
// Compact design context

const STYLE_FIELDS =
  'rotation opacity blendMode fills strokes strokeWeight strokeAlign dashPattern effects cornerRadius topLeftRadius topRightRadius bottomLeftRadius bottomRightRadius clipsContent'.split(
    ' '
  )
const AUTO_LAYOUT_FIELDS =
  'layoutMode layoutWrap primaryAxisAlignItems counterAxisAlignItems counterAxisAlignContent itemSpacing counterAxisSpacing paddingTop paddingRight paddingBottom paddingLeft'.split(
    ' '
  )
const CHILD_LAYOUT_FIELDS =
  'layoutAlign layoutGrow layoutPositioning layoutSizingHorizontal layoutSizingVertical minWidth minHeight maxWidth maxHeight constraints'.split(
    ' '
  )
const TEXT_FIELDS =
  'characters fontName fontSize fontWeight textAlignHorizontal textAlignVertical textAutoResize lineHeight letterSpacing textCase textDecoration paragraphSpacing paragraphIndent'.split(
    ' '
  )
const META_FIELDS =
  'boundVariables fillStyleId strokeStyleId effectStyleId textStyleId gridStyleId layoutGrids componentProperties componentPropertyDefinitions variantProperties key description exportSettings'.split(
    ' '
  )
const SEGMENT_FIELDS = [
  'fontName',
  'fontSize',
  'fontWeight',
  'fills',
  'lineHeight',
  'letterSpacing',
  'textCase',
  'textDecoration',
  'textStyleId',
  'fillStyleId',
  'boundVariables',
]

const DEFAULTS: AnyNode = {
  rotation: 0,
  opacity: 1,
  blendMode: ['PASS_THROUGH', 'NORMAL'],
  clipsContent: false,
  cornerRadius: 0,
  layoutAlign: ['INHERIT', 'STRETCH_DISABLED'],
  layoutGrow: 0,
  layoutPositioning: 'AUTO',
  layoutSizingHorizontal: 'FIXED',
  layoutSizingVertical: 'FIXED',
  layoutWrap: 'NO_WRAP',
  counterAxisAlignContent: 'AUTO',
  textAlignHorizontal: 'LEFT',
  textAlignVertical: 'TOP',
  textCase: 'ORIGINAL',
  textDecoration: 'NONE',
  paragraphSpacing: 0,
  paragraphIndent: 0,
}

function isEmpty(v: any): boolean {
  if (v === undefined || v === null || v === '') return true
  if (Array.isArray(v)) return v.length === 0
  if (typeof v === 'object') return Object.keys(v).length === 0
  return false
}

function isDefault(key: string, v: any): boolean {
  if (isEmpty(v)) return true
  const d = DEFAULTS[key]
  if (Array.isArray(d)) return d.indexOf(v) >= 0
  if (d !== undefined) return d === v
  if (key === 'lineHeight') return v.unit === 'AUTO'
  if (key === 'letterSpacing') return !v.value
  if (key === 'constraints')
    return v.horizontal === 'MIN' && v.vertical === 'MIN'
  return false
}

/** Drops default sub-properties of paints and effects. */
function compactPaint(p: AnyNode): AnyNode {
  const out: AnyNode = {}
  for (const [k, v] of Object.entries(p)) {
    if (
      (k === 'visible' && v === true) ||
      (k === 'opacity' && v === 1) ||
      (k === 'blendMode' && v === 'NORMAL') ||
      (k === 'showShadowBehindNode' && v === false)
    )
      continue
    if (isEmpty(v)) continue
    out[k] = v
  }
  return out
}

function compactNode(v: AnyNode, depth: number, isRoot: boolean): AnyNode {
  const row = basic(v)
  delete row.childCount
  if (!isRoot && v.parent) row.parentId = v.parent.id
  if (depth) row.depth = depth
  const parentAutoLayout =
    !isRoot &&
    v.parent &&
    ['HORIZONTAL', 'VERTICAL'].indexOf(get(v.parent, 'layoutMode')) >= 0
  const autoLayout =
    ['HORIZONTAL', 'VERTICAL'].indexOf(get(v, 'layoutMode')) >= 0

  const keys = [...STYLE_FIELDS, ...META_FIELDS]
  if (autoLayout) keys.push(...AUTO_LAYOUT_FIELDS)
  if (parentAutoLayout || autoLayout || v.type === 'TEXT')
    keys.push(...CHILD_LAYOUT_FIELDS.filter((k) => k !== 'constraints'))
  if (!parentAutoLayout && !isRoot) keys.push('constraints')
  if (v.type === 'TEXT') keys.push(...TEXT_FIELDS)

  for (const k of keys) {
    const raw = get(v, k)
    if (raw === undefined) continue
    let value: any
    try {
      value = clean(raw)
    } catch {
      continue
    }
    if (isDefault(k, value)) continue
    if (
      (k === 'fills' || k === 'strokes' || k === 'effects') &&
      Array.isArray(value)
    ) {
      value = value
        .filter((p: AnyNode) => p.visible !== false)
        .map(compactPaint)
      if (!value.length) continue
    }
    row[k] = value
  }
  if (!row.strokes) {
    delete row.strokeWeight
    delete row.strokeAlign
    delete row.dashPattern
  }
  if (typeof row.cornerRadius === 'number') {
    delete row.topLeftRadius
    delete row.topRightRadius
    delete row.bottomLeftRadius
    delete row.bottomRightRadius
  }
  if (isRoot) {
    const box = get(v, 'absoluteBoundingBox')
    if (box) row.absoluteBoundingBox = clean(box)
  }
  return row
}

function collectAliases(v: any, ids: Set<string>) {
  if (!v || typeof v !== 'object') return
  if (v.type === 'VARIABLE_ALIAS' && typeof v.id === 'string') ids.add(v.id)
  for (const x of Object.values(v)) collectAliases(x, ids)
}

const STYLE_KEYS = [
  'fillStyleId',
  'strokeStyleId',
  'effectStyleId',
  'textStyleId',
  'gridStyleId',
]

async function nameDictionaries(rows: AnyNode[]) {
  const variableIds = new Set<string>()
  const styleIds = new Set<string>()
  for (const row of rows) {
    collectAliases(row, variableIds)
    for (const k of STYLE_KEYS)
      if (typeof row[k] === 'string' && row[k]) styleIds.add(row[k])
    for (const s of row.textSegments || []) {
      if (s.textStyleId) styleIds.add(s.textStyleId)
      if (s.fillStyleId) styleIds.add(s.fillStyleId)
    }
  }
  const variables: AnyNode = {}
  for (const id of variableIds) {
    try {
      const v = await api.variables.getVariableByIdAsync(id)
      if (v) variables[id] = v.name
    } catch {}
  }
  const styleNames: AnyNode = {}
  for (const id of styleIds) {
    try {
      const s = await api.getStyleByIdAsync(id)
      if (s) styleNames[id] = s.name
    } catch {}
  }
  return { variables, styles: styleNames }
}

async function context(n: AnyNode, a: Args) {
  const { out, truncated } = bounded(n, a)
  const tree: AnyNode[] = []
  for (const [v, depth] of out) {
    const row = compactNode(v, depth, v === n)
    if (v.type === 'TEXT' && typeof v.getStyledTextSegments === 'function') {
      try {
        const segments = clean(v.getStyledTextSegments(SEGMENT_FIELDS))
        if (segments.length > 1) row.textSegments = segments.map(compactSegment)
        else if (segments.length === 1 && !Array.isArray(row.fills))
          row.fills = segments[0].fills
      } catch {}
    }
    if (
      v.type === 'INSTANCE' &&
      typeof v.getMainComponentAsync === 'function'
    ) {
      try {
        const main = await v.getMainComponentAsync()
        if (main) {
          row.mainComponent = { id: main.id, name: main.name }
          if (main.parent && main.parent.type === 'COMPONENT_SET')
            row.mainComponent.set = main.parent.name
          if (main.key) row.mainComponent.key = main.key
          const mapping = readMapping(main)
          if (mapping) row.codeMapping = mapping
        }
      } catch {}
    }
    if (a.includeCSS && typeof v.getCSSAsync === 'function') {
      try {
        row.css = await v.getCSSAsync()
      } catch (e) {
        row.cssError = errorText(e)
      }
    }
    tree.push(row)
  }
  const names = await nameDictionaries(tree)
  return {
    file: api.root.name,
    nodeId: n.id,
    tree,
    variables: names.variables,
    styles: names.styles,
    truncated,
    notes:
      'Compact native data: default values and hidden layers are omitted. `variables` and `styles` map IDs to names. Use get_screenshot for visual truth and download_assets for images and vectors.',
  }
}

function compactSegment(s: AnyNode): AnyNode {
  const out: AnyNode = { characters: s.characters }
  for (const k of SEGMENT_FIELDS) {
    const v = s[k]
    if (isEmpty(v) || isDefault(k, v)) continue
    out[k] =
      k === 'fills' && Array.isArray(v)
        ? v.filter((p: AnyNode) => p.visible !== false).map(compactPaint)
        : v
  }
  return out
}

// ---------------------------------------------------------------------------
// Screenshots and assets

function exportSize(n: AnyNode): { width: number; height: number } {
  if (typeof n.width === 'number') return { width: n.width, height: n.height }
  // Pages have no size: use the union of their children's bounds.
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity
  for (const c of get(n, 'children') || []) {
    const b = get(c, 'absoluteBoundingBox')
    if (!b) continue
    minX = Math.min(minX, b.x)
    minY = Math.min(minY, b.y)
    maxX = Math.max(maxX, b.x + b.width)
    maxY = Math.max(maxY, b.y + b.height)
  }
  return maxX > minX
    ? { width: maxX - minX, height: maxY - minY }
    : { width: 1, height: 1 }
}

const b64 = (bytes: Uint8Array) => api.base64Encode(bytes)

function rasterScale(n: AnyNode, scale: number, maxDimension: number) {
  if (!(scale >= 0.01 && scale <= 4))
    throw Error('scale must be between 0.01 and 4')
  const { width, height } = exportSize(n)
  return Math.min(scale, maxDimension / Math.max(width || 1, height || 1))
}

async function screenshot(n: AnyNode, a: Args = {}) {
  if (typeof n.exportAsync !== 'function')
    throw Error('This node cannot be exported')
  const value = rasterScale(n, a.scale ?? 1, a.maxDimension ?? 2048)
  const bytes = await n.exportAsync({
    format: 'PNG',
    constraint: { type: 'SCALE', value },
  })
  return {
    nodeId: n.id,
    name: n.name,
    scale: round(value, 3),
    image: b64(bytes),
  }
}

function imageExt(bytes: Uint8Array) {
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return 'png'
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'jpg'
  if (bytes[0] === 0x47 && bytes[1] === 0x49) return 'gif'
  if (bytes[0] === 0x52 && bytes[8] === 0x57) return 'webp'
  return 'bin'
}

async function download(a: Args) {
  const ids: string[] =
    a.nodeIds && a.nodeIds.length ? a.nodeIds : [(await target(a)).id]
  const format = a.defaultFormat || 'PNG'
  const files: AnyNode[] = []
  const errors: { nodeId: string; error: string }[] = []
  const hashes = new Set<string>()
  let bytesTotal = 0
  let rawCount = 0
  let rawImagesTruncated = false
  const push = (n: AnyNode, bytes: Uint8Array, ext: string, kind: string) => {
    if (bytesTotal + bytes.length > MAX_ASSET_BYTES)
      throw Error(
        'Asset batch exceeds 20 MiB; request fewer nodes or a smaller scale'
      )
    bytesTotal += bytes.length
    files.push({ nodeId: n.id, name: n.name, ext, kind, base64: b64(bytes) })
  }
  for (const id of ids) {
    let n: AnyNode
    try {
      n = await byId(id)
      if (typeof n.exportAsync !== 'function')
        throw Error('Node cannot be exported')
      const settings =
        format === 'PNG' || format === 'JPG'
          ? {
              format,
              constraint: {
                type: 'SCALE',
                value: rasterScale(n, a.defaultScale ?? 2, 4096),
              },
            }
          : { format }
      push(n, await n.exportAsync(settings), format.toLowerCase(), 'render')
    } catch (e) {
      errors.push({ nodeId: id, error: errorText(e) })
      continue
    }
    if (!a.includeRawImages) continue
    for (const v of walk(n)) {
      const fills = get(v, 'fills')
      if (!Array.isArray(fills)) continue
      for (const f of fills) {
        if (f.type !== 'IMAGE' || !f.imageHash || hashes.has(f.imageHash))
          continue
        hashes.add(f.imageHash)
        if (rawCount >= 20) {
          rawImagesTruncated = true
          continue
        }
        try {
          const image = api.getImageByHash(f.imageHash)
          if (!image) continue
          const bytes = await image.getBytesAsync()
          push(v, bytes, imageExt(bytes), 'source')
          rawCount++
        } catch (e) {
          errors.push({ nodeId: v.id, error: errorText(e) })
        }
      }
    }
  }
  return { files, errors, rawImagesTruncated }
}

// ---------------------------------------------------------------------------
// Variables, styles and tokens

const VARIABLE_FIELDS = [
  'id',
  'key',
  'name',
  'description',
  'resolvedType',
  'variableCollectionId',
  'valuesByMode',
  'scopes',
  'codeSyntax',
  'remote',
]
const COLLECTION_FIELDS = [
  'id',
  'key',
  'name',
  'modes',
  'defaultModeId',
  'remote',
]
const STYLE_FIELDS_OUT = [
  'id',
  'key',
  'name',
  'type',
  'description',
  'remote',
  'paints',
  'effects',
  'layoutGrids',
  'fontName',
  'fontSize',
  'lineHeight',
  'letterSpacing',
  'textCase',
  'textDecoration',
  'paragraphSpacing',
  'boundVariables',
]

const hexByte = (x: number) =>
  Math.round(x * 255)
    .toString(16)
    .padStart(2, '0')

function hex(c: AnyNode): string {
  const alpha = c.a === undefined || c.a >= 1 ? '' : hexByte(c.a)
  return `#${hexByte(c.r)}${hexByte(c.g)}${hexByte(c.b)}${alpha}`.toUpperCase()
}

function formatValue(v: any): any {
  if (v && typeof v === 'object' && typeof v.r === 'number') return hex(v)
  if (typeof v === 'number') return round(v, 4)
  return v
}

function describeStyle(s: AnyNode): string | undefined {
  if (s.type === 'PAINT') {
    const p = (s.paints || []).filter((x: AnyNode) => x.visible !== false)
    if (p.length === 1 && p[0].type === 'SOLID')
      return hex({ ...p[0].color, a: p[0].opacity ?? 1 })
    return p.map((x: AnyNode) => x.type).join(', ') || undefined
  }
  if (s.type === 'TEXT') {
    const lh =
      s.lineHeight && s.lineHeight.unit !== 'AUTO'
        ? `${round(s.lineHeight.value)}${s.lineHeight.unit === 'PERCENT' ? '%' : ''}`
        : 'auto'
    return `Font(family: "${s.fontName?.family}", style: ${s.fontName?.style}, size: ${s.fontSize}, lineHeight: ${lh})`
  }
  if (s.type === 'EFFECT') {
    return (s.effects || [])
      .map(
        (e: AnyNode) =>
          `Effect(type: ${e.type}${e.color ? `, color: ${hex(e.color)}` : ''}${e.offset ? `, offset: (${e.offset.x}, ${e.offset.y})` : ''}, radius: ${e.radius}${e.spread ? `, spread: ${e.spread}` : ''})`
      )
      .join(', ')
  }
  return undefined
}

async function styles() {
  const out: AnyNode[] = []
  for (const m of [
    'getLocalPaintStylesAsync',
    'getLocalTextStylesAsync',
    'getLocalEffectStylesAsync',
    'getLocalGridStylesAsync',
  ]) {
    if (typeof api[m] === 'function')
      for (const s of await api[m]()) out.push(pick(s, STYLE_FIELDS_OUT))
  }
  return out
}

async function tokens() {
  return {
    variables: (await api.variables.getLocalVariablesAsync()).map(
      (v: AnyNode) => pick(v, VARIABLE_FIELDS)
    ),
    collections: (await api.variables.getLocalVariableCollectionsAsync()).map(
      (c: AnyNode) => pick(c, [...COLLECTION_FIELDS, 'variableIds'])
    ),
  }
}

async function defs(n: AnyNode, a: Args) {
  const { out, truncated } = bounded(n, a, { maxNodes: 2000, maxDepth: 30 })
  const variableIds = new Set<string>()
  const styleIds = new Set<string>()
  for (const [v] of out) {
    collectAliases(
      pick(v, ['boundVariables', 'fills', 'strokes', 'effects', 'layoutGrids']),
      variableIds
    )
    for (const k of STYLE_KEYS) {
      const id = get(v, k)
      if (typeof id === 'string' && id) styleIds.add(id)
    }
    if (v.type === 'TEXT') {
      try {
        for (const s of v.getStyledTextSegments([
          'textStyleId',
          'fillStyleId',
          'boundVariables',
          'fills',
        ])) {
          if (s.textStyleId) styleIds.add(s.textStyleId)
          if (s.fillStyleId) styleIds.add(s.fillStyleId)
          collectAliases(s, variableIds)
        }
      } catch {}
    }
  }

  const resolved: AnyNode = {}
  const variables: AnyNode[] = []
  const collections = new Map<string, AnyNode>()
  const styleList: AnyNode[] = []
  const missing: string[] = []
  const consumer = n.type !== 'PAGE' && n.type !== 'DOCUMENT' ? n : null

  for (const id of styleIds) {
    try {
      const s = await api.getStyleByIdAsync(id)
      if (!s) {
        missing.push(id)
        continue
      }
      const data = pick(s, STYLE_FIELDS_OUT)
      styleList.push(data)
      const description = describeStyle(data)
      if (description) resolved[s.name] = description
      collectAliases(data, variableIds)
    } catch {
      missing.push(id)
    }
  }

  // Aliases discovered while resolving are appended to the set and visited in the same loop.
  for (const id of variableIds) {
    if (variables.length >= 1000) break
    try {
      const v = await api.variables.getVariableByIdAsync(id)
      if (!v) {
        missing.push(id)
        continue
      }
      const data = pick(v, VARIABLE_FIELDS)
      variables.push(data)
      collectAliases(data.valuesByMode, variableIds)
      let collection = collections.get(v.variableCollectionId)
      if (!collection) {
        const c = await api.variables.getVariableCollectionByIdAsync(
          v.variableCollectionId
        )
        if (c) {
          collection = pick(c, COLLECTION_FIELDS)
          collections.set(c.id, collection)
        }
      }
      let value: any
      try {
        if (consumer && typeof v.resolveForConsumer === 'function')
          value = v.resolveForConsumer(consumer).value
      } catch {}
      if (value === undefined && collection)
        value = v.valuesByMode[collection.defaultModeId]
      if (value && value.type === 'VARIABLE_ALIAS') {
        const aliased = await api.variables.getVariableByIdAsync(value.id)
        value = aliased ? `{${aliased.name}}` : value
      }
      resolved[v.name] = formatValue(clean(value))
    } catch {
      missing.push(id)
    }
  }
  return {
    defs: resolved,
    variables,
    collections: [...collections.values()],
    styles: styleList,
    missing,
    truncated: truncated || variables.length >= 1000,
  }
}

// ---------------------------------------------------------------------------
// Search

async function withFastTraversal<T>(fn: () => Promise<T>): Promise<T> {
  const previous = api.skipInvisibleInstanceChildren
  api.skipInvisibleInstanceChildren = true
  try {
    return await fn()
  } finally {
    api.skipInvisibleInstanceChildren = previous
  }
}

async function search(a: Args, componentsOnly = false) {
  const allPages = !!a.allPages || componentsOnly
  if (allPages) await api.loadAllPagesAsync()
  const pages: AnyNode[] = allPages ? api.root.children : [api.currentPage]
  const q = String(a.query || '').toLowerCase()
  const limit = a.limit || 100
  const types = componentsOnly
    ? ['COMPONENT', 'COMPONENT_SET']
    : a.nodeType
      ? [a.nodeType]
      : null
  return withFastTraversal(async () => {
    const nodes: AnyNode[] = []
    for (const page of pages) {
      const found: AnyNode[] =
        types && typeof page.findAllWithCriteria === 'function'
          ? page.findAllWithCriteria({ types })
          : page.findAll
            ? page.findAll(() => true)
            : [...walk(page)]
      for (const n of found) {
        // Variants are listed through their component set.
        if (
          componentsOnly &&
          n.type === 'COMPONENT' &&
          n.parent &&
          n.parent.type === 'COMPONENT_SET'
        )
          continue
        if (!String(n.name).toLowerCase().includes(q)) continue
        if (nodes.length >= limit) return { nodes, truncated: true }
        const row: AnyNode = {
          ...basic(n),
          pageId: page.id,
          pageName: page.name,
        }
        if (componentsOnly) {
          Object.assign(row, pick(n, ['key', 'description']))
          const props = get(n, 'componentPropertyDefinitions')
          if (props) row.properties = clean(props)
          const mapping = readMapping(n)
          if (mapping) row.codeMapping = mapping
        }
        nodes.push(row)
      }
    }
    return { nodes, truncated: false }
  })
}

async function libraries() {
  if (!api.teamLibrary)
    throw Error('Team library API is not available in this editor')
  return {
    enabledVariableCollections: clean(
      await api.teamLibrary.getAvailableLibraryVariableCollectionsAsync()
    ),
    scope:
      'Enabled variable libraries only; not the full Figma library catalog.',
  }
}

async function designSearch(a: Args) {
  const q = String(a.query).toLowerCase()
  const limit = a.limit || 50
  const { nodes, truncated } = await search(a, true)
  const t = await tokens()
  const st = await styles()
  const lib: AnyNode[] = []
  if (a.includeLibraries) {
    for (const c of (await libraries()).enabledVariableCollections) {
      for (const v of await api.teamLibrary.getVariablesInLibraryCollectionAsync(
        c.key
      )) {
        if (lib.length >= limit) break
        if (v.name.toLowerCase().includes(q))
          lib.push({ ...clean(v), libraryName: c.libraryName })
      }
      if (lib.length >= limit) break
    }
  }
  return {
    components: nodes,
    variables: t.variables
      .filter((v: AnyNode) => v.name.toLowerCase().includes(q))
      .slice(0, limit),
    styles: st
      .filter((s: AnyNode) => s.name.toLowerCase().includes(q))
      .slice(0, limit),
    libraryVariables: lib,
    truncated: truncated || lib.length >= limit,
  }
}

// ---------------------------------------------------------------------------
// Code mappings (stored as shared plugin data so every bridge install can read them)

function readMapping(n: AnyNode): AnyNode | null {
  try {
    const raw =
      (n.getSharedPluginData &&
        n.getSharedPluginData(SHARED_NAMESPACE, 'codeMapping')) ||
      (n.getPluginData && n.getPluginData('codeMapping'))
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

async function saveMapping(a: Args) {
  let n = await target(a)
  if (n.type === 'INSTANCE') n = (await n.getMainComponentAsync()) || n
  const value = {
    componentName: a.componentName,
    source: a.source,
    label: a.label || 'default',
    provider: 'open-figma-bridge',
  }
  n.setSharedPluginData(SHARED_NAMESPACE, 'codeMapping', JSON.stringify(value))
  return { nodeId: n.id, mapping: value }
}

async function codeConnectMap(a: Args) {
  const { out, truncated } = bounded(
    await target(a),
    {},
    { maxNodes: 500, maxDepth: 30 }
  )
  const mappings: AnyNode[] = []
  for (const [n] of out) {
    let source = n
    if (n.type === 'INSTANCE') source = (await n.getMainComponentAsync()) || n
    const value = readMapping(source)
    if (value)
      mappings.push({
        nodeId: n.id,
        componentId: source.id,
        componentName: source.name,
        ...value,
      })
  }
  return { mappings, truncated, provider: 'open-figma-bridge' }
}

// ---------------------------------------------------------------------------
// Writes

const WRITABLE =
  'name x y rotation visible locked opacity blendMode fills strokes strokeWeight strokeAlign dashPattern effects cornerRadius topLeftRadius topRightRadius bottomLeftRadius bottomRightRadius clipsContent layoutMode layoutWrap primaryAxisSizingMode counterAxisSizingMode primaryAxisAlignItems counterAxisAlignItems itemSpacing counterAxisSpacing paddingTop paddingRight paddingBottom paddingLeft layoutAlign layoutGrow layoutPositioning layoutSizingHorizontal layoutSizingVertical minWidth minHeight maxWidth maxHeight constraints fontSize textAlignHorizontal textAlignVertical textAutoResize lineHeight letterSpacing textCase textDecoration paragraphSpacing paragraphIndent characters fontName width height'.split(
    ' '
  )
const writable = new Set(WRITABLE)
// Properties that others depend on are applied first; sizing modes last.
const FIRST = ['layoutMode', 'layoutWrap', 'fontName']
const LAST = ['layoutSizingHorizontal', 'layoutSizingVertical']
const TEXT_PROPS = [
  'characters',
  'fontName',
  'fontSize',
  'lineHeight',
  'letterSpacing',
  'textCase',
  'textDecoration',
  'paragraphSpacing',
  'paragraphIndent',
]

const rank = (k: string) =>
  FIRST.indexOf(k) >= 0 ? 0 : LAST.indexOf(k) >= 0 ? 2 : 1

function ordered(keys: string[]) {
  return keys.slice().sort((x, y) => rank(x) - rank(y))
}

async function loadFonts(n: AnyNode, p: AnyNode) {
  if (n.type !== 'TEXT' || !TEXT_PROPS.some((k) => k in p)) return
  const fonts = n.characters
    ? n.getRangeAllFontNames(0, n.characters.length)
    : [n.fontName]
  for (const f of fonts)
    if (f && typeof f === 'object') await api.loadFontAsync(f)
  if (p.fontName) await api.loadFontAsync(p.fontName)
}

async function update(n: AnyNode, p: AnyNode = {}) {
  if (!p || typeof p !== 'object' || Array.isArray(p))
    throw Error('props must be an object')
  const keys = Object.keys(p)
  for (const k of keys) {
    if (!writable.has(k))
      throw Error(
        `Unsupported property "${k}". Writable: ${WRITABLE.join(', ')}`
      )
    if (k !== 'width' && k !== 'height' && !(k in n))
      throw Error(`${k} is not supported on ${n.type}`)
  }
  await loadFonts(n, p)
  if ('width' in p || 'height' in p) {
    const w = p.width ?? n.width
    const h = p.height ?? n.height
    if (
      ![w, h].every(
        (x) =>
          typeof x === 'number' && Number.isFinite(x) && x > 0 && x <= 100000
      )
    )
      throw Error('width and height must be between 0 and 100000')
    n.resize(w, h)
  }
  for (const k of ordered(keys)) {
    if (k === 'width' || k === 'height') continue
    n[k] = p[k]
  }
  return basic(n)
}

const FACTORIES: Record<string, string> = {
  FRAME: 'createFrame',
  RECTANGLE: 'createRectangle',
  ELLIPSE: 'createEllipse',
  TEXT: 'createText',
  COMPONENT: 'createComponent',
  SECTION: 'createSection',
  STICKY: 'createSticky',
}

async function create(a: Args) {
  const method = FACTORIES[a.type]
  if (!method || typeof api[method] !== 'function')
    throw Error(`Cannot create ${a.type} in this editor`)
  const parent = a.parentId ? await byId(a.parentId) : api.currentPage
  if (typeof parent.appendChild !== 'function')
    throw Error('Parent cannot contain children')
  const n = api[method]()
  try {
    parent.appendChild(n)
    await update(n, a.props || {})
    return basic(n)
  } catch (e) {
    n.remove()
    throw e
  }
}

const isPageLike = (n: AnyNode) => n.type === 'DOCUMENT' || n.type === 'PAGE'

function contains(ancestor: AnyNode, n: AnyNode) {
  for (let x: AnyNode | null = n; x; x = x.parent)
    if (x.id === ancestor.id) return true
  return false
}

async function select(a: Args) {
  const nodes = await Promise.all(a.nodeIds.map(byId))
  if (nodes.some(isPageLike))
    throw Error('Pages and the document cannot be selected')
  if (nodes.some((n) => !contains(api.currentPage, n)))
    throw Error('All nodes must be on the current page')
  api.currentPage.selection = nodes
  if (a.zoom && nodes.length) api.viewport.scrollAndZoomIntoView(nodes)
  return { selection: nodes.map(basic) }
}

async function move(a: Args) {
  const n = await byId(a.nodeId)
  const parent = await byId(a.parentId)
  if (
    isPageLike(n) ||
    typeof parent.appendChild !== 'function' ||
    contains(n, parent)
  )
    throw Error('Invalid move')
  if (a.index !== undefined)
    parent.insertChild(Math.min(a.index, parent.children.length), n)
  else parent.appendChild(n)
  return basic(n)
}

async function remove(a: Args) {
  const n = await byId(a.nodeId)
  if (isPageLike(n)) throw Error('Pages and the document cannot be deleted')
  n.remove()
  return { deleted: n.id }
}

async function clone(a: Args) {
  const n = await byId(a.nodeId)
  if (isPageLike(n) || typeof n.clone !== 'function')
    throw Error('Cannot clone this node')
  const c = n.clone()
  try {
    if (a.parentId) (await byId(a.parentId)).appendChild(c)
    await update(c, a.props || {})
    return basic(c)
  } catch (e) {
    c.remove()
    throw e
  }
}

const OP_REQUIREMENTS: Record<string, string[]> = {
  create: ['type'],
  update: ['nodeId', 'props'],
  delete: ['nodeId'],
  move: ['nodeId', 'parentId'],
  select: ['nodeId'],
  clone: ['nodeId'],
}

async function batch(a: Args) {
  const refs = new Map<string, string>()
  const results: AnyNode[] = []
  const resolve = (id: unknown) => {
    if (typeof id !== 'string' || id[0] !== '$') return id
    const real = refs.get(id.slice(1))
    if (!real) throw Error('Unknown ref ' + id)
    return real
  }
  for (let index = 0; index < a.operations.length; index++) {
    const op = a.operations[index]
    try {
      for (const field of OP_REQUIREMENTS[op.op] || [])
        if (op[field] === undefined) throw Error(`"${op.op}" requires ${field}`)
      const b = {
        ...op,
        nodeId: resolve(op.nodeId),
        parentId: resolve(op.parentId),
      }
      let r: AnyNode
      if (b.op === 'create') r = await create(b)
      else if (b.op === 'update')
        r = await update(await byId(b.nodeId), b.props)
      else if (b.op === 'delete') r = await remove(b)
      else if (b.op === 'move') r = await move(b)
      else if (b.op === 'select') r = await select({ nodeIds: [b.nodeId] })
      else if (b.op === 'clone') r = await clone(b)
      else throw Error('Unsupported op ' + b.op)
      if (op.ref && r.id) refs.set(op.ref, r.id)
      results.push(r)
    } catch (e) {
      return { results, failedAt: index, error: errorText(e), atomic: false }
    }
  }
  const refMap: AnyNode = {}
  refs.forEach((id, name) => (refMap[name] = id))
  return { results, refs: refMap, atomic: false }
}

const UNSAFE_SVG =
  /<!DOCTYPE|<!ENTITY|<script|<foreignObject|\bon\w+\s*=|(?:href|src)\s*=\s*["']\s*(?!#|data:image\/)/i

async function upload(a: Args) {
  const results: AnyNode[] = []
  for (let index = 0; index < a.assets.length; index++) {
    const f = a.assets[index]
    let n: AnyNode | undefined
    try {
      if (!!f.svg === !!f.base64)
        throw Error('Supply exactly one of svg or base64')
      if (f.svg) {
        if (f.svg.length > 2 * 1024 * 1024 || UNSAFE_SVG.test(f.svg))
          throw Error(
            'SVG is too large or contains scripts or external references'
          )
        const svgNode: AnyNode = api.createNodeFromSvg(f.svg)
        n = svgNode
        if (f.width || f.height)
          svgNode.resize(f.width || svgNode.width, f.height || svgNode.height)
      } else {
        const bytes = api.base64Decode(f.base64)
        if (bytes.length > 10 * 1024 * 1024)
          throw Error('Image larger than 10 MiB')
        const image = api.createImage(bytes)
        const size = await image.getSizeAsync()
        const rect: AnyNode = api.createRectangle()
        n = rect
        rect.resize(f.width || size.width, f.height || size.height)
        rect.fills = [
          { type: 'IMAGE', imageHash: image.hash, scaleMode: 'FILL' },
        ]
      }
      const node: AnyNode = n
      if (f.parentId) (await byId(f.parentId)).appendChild(node)
      node.name = f.name || 'Imported asset'
      node.x = f.x ?? Math.round(api.viewport.center.x)
      node.y = f.y ?? Math.round(api.viewport.center.y)
      results.push(basic(node))
    } catch (e) {
      if (n) n.remove()
      return { results, failedAt: index, error: errorText(e) }
    }
  }
  return { results }
}

async function diagram(a: Args) {
  if (api.editorType !== 'figjam')
    throw Error('generate_diagram requires a FigJam file')
  const map = new Map<string, AnyNode | null>()
  for (const n of a.nodes) {
    if (map.has(n.id)) throw Error('Duplicate node id ' + n.id)
    map.set(n.id, null)
  }
  for (const e of a.edges || [])
    if (!map.has(e.from) || !map.has(e.to))
      throw Error(`Unknown edge endpoint ${e.from} -> ${e.to}`)
  const created: AnyNode[] = []
  try {
    for (let i = 0; i < a.nodes.length; i++) {
      const v = a.nodes[i]
      const shape = api.createShapeWithText()
      created.push(shape)
      await api.loadFontAsync(shape.text.fontName)
      shape.text.characters = v.label
      shape.x = v.x ?? (i % 4) * 280
      shape.y = v.y ?? Math.floor(i / 4) * 180
      map.set(v.id, shape)
    }
    for (const e of a.edges || []) {
      const c = api.createConnector()
      created.push(c)
      c.connectorStart = { endpointNodeId: map.get(e.from)!.id, magnet: 'AUTO' }
      c.connectorEnd = { endpointNodeId: map.get(e.to)!.id, magnet: 'AUTO' }
      if (e.label) {
        await api.loadFontAsync(c.text.fontName)
        c.text.characters = e.label
      }
    }
    return { nodes: created.map(basic) }
  } catch (e) {
    for (const n of created.reverse()) n.remove()
    throw e
  }
}

// ---------------------------------------------------------------------------
// Motion and shaders (beta APIs)

async function shaderList() {
  if (typeof api.listAvailableShaders !== 'function')
    throw Error('Shader API is not available in this editor')
  return clean(await api.listAvailableShaders())
}

async function motion(a: Args) {
  if (!api.motion) throw Error('Motion API is not available in this editor')
  const n = await target(a)
  const { out, truncated } = bounded(n, {
    ...a,
    maxDepth: a.recursive === false ? 0 : a.maxDepth,
  })
  const nodes = out
    .map(([v]) => ({
      ...basic(v),
      ...pick(v, ['animations', 'animationStyles', 'timelines']),
    }))
    .filter(
      (v: AnyNode) =>
        (v.animations && v.animations.length) ||
        (v.animationStyles && v.animationStyles.length) ||
        (v.timelines && v.timelines.length)
    )
  return {
    nodes,
    truncated,
    playheadPosition: api.motion.playheadPosition,
    availableStyles: clean(api.motion.figmaAnimationStyles()),
    scope: 'Native beta motion data, not generated CSS or Motion snippets.',
  }
}

async function fileShaders(a: Args) {
  await api.loadAllPagesAsync()
  const ids = new Set<string>()
  const max = a.maxNodes || 5000
  let count = 0
  let truncated = false
  outer: for (const page of api.root.children) {
    for (const n of walk(page)) {
      if (count++ >= max) {
        truncated = true
        break outer
      }
      for (const k of ['fills', 'strokes', 'effects']) {
        const list = get(n, k)
        if (Array.isArray(list))
          for (const item of list)
            if (item.type === 'SHADER' && item.id) ids.add(item.id)
      }
    }
  }
  const all = await shaderList()
  return {
    shaders: [...ids].map(
      (id) => all.find((s: AnyNode) => s.id === id) || { id }
    ),
    truncated,
    sourceAvailable: false,
  }
}

// ---------------------------------------------------------------------------
// Dispatcher

async function run(tool: string, a: Args): Promise<any> {
  switch (tool) {
    case 'get_document':
      return documentInfo()
    case 'get_selection':
      return { selection: api.currentPage.selection.map(basic) }
    case 'get_metadata': {
      if (!a.nodeId && !api.currentPage.selection.length)
        return {
          pages: documentInfo().pages,
          hint: 'Select a layer or pass nodeId for an outline.',
        }
      const n = await target(a)
      if (a.nodeId || api.currentPage.selection.length === 1)
        return outline(n, a)
      return {
        outlines: api.currentPage.selection
          .slice(0, 20)
          .map((s: AnyNode) => outline(s, a)),
      }
    }
    case 'get_design_context':
    case 'get_node':
      return context(await target(a), a)
    case 'get_node_json':
      return clean(
        await (await target(a)).exportAsync({ format: 'JSON_REST_V1' })
      )
    case 'get_screenshot':
      return screenshot(await target(a), a)
    case 'get_figjam': {
      if (api.editorType !== 'figjam')
        throw Error('get_figjam requires a FigJam file')
      const n = await target(a, true)
      const result: AnyNode = outline(n, a)
      if (a.includeScreenshot !== false) {
        try {
          Object.assign(result, await screenshot(n))
        } catch (e) {
          result.screenshotError = errorText(e)
        }
      }
      return result
    }
    case 'get_variable_defs':
      return defs(await target(a), a)
    case 'get_design_tokens':
      return tokens()
    case 'get_styles':
      return { styles: await styles() }
    case 'get_components':
    case 'get_code_connect_suggestions':
      return search(a, true)
    case 'query_nodes':
      return search(a)
    case 'get_libraries':
      return libraries()
    case 'search_design_system':
      return designSearch(a)
    case 'get_css':
      return { css: await (await target(a)).getCSSAsync() }
    case 'whoami':
      return {
        user: api.currentUser ? pick(api.currentUser, ['id', 'name']) : null,
        editorType: api.editorType,
        limitations: 'No plan, seat, email or billing API',
      }
    case 'get_code_connect_map':
      return codeConnectMap(a)
    case 'get_context_for_code_connect':
      return context(await target(a), {
        maxNodes: 100,
        maxDepth: 3,
        includeCSS: false,
      })
    case 'add_code_connect_map':
      return saveMapping(a)
    case 'send_code_connect_mappings': {
      const results: AnyNode[] = []
      for (let i = 0; i < a.mappings.length; i++) {
        try {
          results.push(await saveMapping(a.mappings[i]))
        } catch (e) {
          return { results, failedAt: i, error: errorText(e), atomic: false }
        }
      }
      return { results }
    }
    case 'download_assets':
      return download(a)
    case 'export_video': {
      const n = await target(a)
      const bytes = await n.exportAsync({ format: 'MP4' })
      if (bytes.length > MAX_ASSET_BYTES)
        throw Error('Video exceeds the 20 MiB bridge limit')
      return {
        files: [
          {
            nodeId: n.id,
            name: n.name,
            ext: 'mp4',
            kind: 'render',
            base64: b64(bytes),
          },
        ],
      }
    }
    case 'get_motion_context':
      return motion(a)
    case 'list_shaders':
      return { shaders: await shaderList(), sourceAvailable: false }
    case 'list_file_shaders':
      return fileShaders(a)
    case 'get_shader': {
      const shader = (await shaderList()).find((s: AnyNode) => s.id === a.id)
      if (!shader) throw Error('Shader not found: ' + a.id)
      return { shader, sourceAvailable: false }
    }
    case 'save_file_version':
      return {
        version: clean(
          await api.saveVersionHistoryAsync(a.title, a.description)
        ),
      }
    case 'upload_assets':
      return upload(a)
    case 'generate_diagram':
      return diagram(a)
    case 'use_figma':
      return batch(a)
    case 'create_node':
      return create(a)
    case 'update_node':
      return update(await byId(a.nodeId), a.props)
    case 'delete_node':
      return remove(a)
    case 'move_node':
      return move(a)
    case 'set_selection':
      return select(a)
    case 'undo':
      api.triggerUndo()
      return { ok: true }
    default:
      throw Error('Unsupported tool ' + tool)
  }
}

// ---------------------------------------------------------------------------
// UI wiring

let writeEnabled = false
let busy = false
// figma.ui.postMessage has no targetOrigin parameter.
// oxlint-disable-next-line unicorn/require-post-message-target-origin
const post = (m: unknown) => api.ui.postMessage(m)
const sendInfo = () => post({ type: 'info', document: documentInfo() })

api.showUI(__html__, { width: 360, height: 420, themeColors: true })

async function handleJob(m: Extract<UiToMain, { type: 'job' }>) {
  if (busy) {
    post({ type: 'result', id: m.id, ok: false, error: 'Plugin busy' })
    return
  }
  busy = true
  try {
    if (writeTools.has(m.tool) && !writeEnabled)
      throw Error('Edits are disabled in the Figma plugin')
    const args = m.args || {}
    const warning = checkFileKey(args)
    const result = await run(m.tool, args)
    if (
      warning &&
      result &&
      typeof result === 'object' &&
      !Array.isArray(result)
    )
      result.warnings = [warning]
    if (writeTools.has(m.tool) && m.tool !== 'undo') api.commitUndo()
    post({ type: 'result', id: m.id, ok: true, result })
  } catch (e) {
    post({ type: 'result', id: m.id, ok: false, error: errorText(e) })
  } finally {
    busy = false
  }
}

async function handleMessage(m: UiToMain) {
  if (m.type === 'permissions') writeEnabled = m.write
  else if (m.type === 'info') sendInfo()
  else if (m.type === 'load-token') {
    let token = ''
    try {
      token = (await api.clientStorage.getAsync('pairingToken')) || ''
    } catch {}
    post({ type: 'token', token })
  } else if (m.type === 'save-token') {
    try {
      await api.clientStorage.setAsync('pairingToken', m.token || '')
    } catch {}
  } else if (m.type === 'job') await handleJob(m)
}

api.ui.on('message', handleMessage)
api.on('selectionchange', sendInfo)
api.on('currentpagechange', sendInfo)
