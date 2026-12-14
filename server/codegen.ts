// Deterministic HTML/CSS starting point generated from the compact design tree.
// The screenshot remains the visual source of truth.

export interface DesignNode {
  id: string
  name: string
  type: string
  parentId?: string
  [key: string]: any
}

type CSS = Record<string, string | number | undefined>

const AUTO_LAYOUT = new Set(['HORIZONTAL', 'VERTICAL'])
const GROUP_LIKE = new Set(['GROUP', 'BOOLEAN_OPERATION'])
const VECTOR_LIKE = new Set([
  'VECTOR',
  'BOOLEAN_OPERATION',
  'STAR',
  'POLYGON',
  'LINE',
])
const ALIGN: Record<string, string> = {
  MIN: 'flex-start',
  MAX: 'flex-end',
  CENTER: 'center',
  SPACE_BETWEEN: 'space-between',
  BASELINE: 'baseline',
}
const TEXT_ALIGN: Record<string, string> = {
  LEFT: 'left',
  RIGHT: 'right',
  CENTER: 'center',
  JUSTIFIED: 'justify',
}
const TEXT_CASE: Record<string, string> = {
  UPPER: 'uppercase',
  LOWER: 'lowercase',
  TITLE: 'capitalize',
}
const TEXT_DECORATION: Record<string, string> = {
  UNDERLINE: 'underline',
  STRIKETHROUGH: 'line-through',
}

export const escapeHTML = (s: unknown) =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

const round = (v: number) => Math.round(v * 100) / 100
const isNum = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v)
const px = (v: unknown) => (isNum(v) ? `${round(v)}px` : undefined)

function rgba(c: any, opacity = 1): string | undefined {
  if (!c || !isNum(c.r)) return undefined
  const a = round((c.a ?? 1) * opacity)
  const [r, g, b] = [c.r, c.g, c.b].map((x: number) => Math.round(x * 255))
  if (a >= 1)
    return `#${[r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('')}`
  return `rgba(${r}, ${g}, ${b}, ${a})`
}

function stops(p: any): string {
  return (p.gradientStops || [])
    .map(
      (s: any) => `${rgba(s.color, p.opacity ?? 1)} ${round(s.position * 100)}%`
    )
    .join(', ')
}

// gradientTransform maps node space to gradient space; invert it to find the gradient axis.
function linearAngle(p: any, w: number, h: number): number {
  const m = p.gradientTransform
  if (!Array.isArray(m) || m.length < 2) return 180
  const [[a, b, tx], [c, dd, ty]] = m
  const det = a * dd - b * c
  if (!det) return 180
  const inv = (x: number, y: number) => [
    (dd * (x - tx) - b * (y - ty)) / det,
    (-c * (x - tx) + a * (y - ty)) / det,
  ]
  const [x0, y0] = inv(0, 0.5)
  const [x1, y1] = inv(1, 0.5)
  const dx = (x1 - x0) * (w || 1)
  const dy = (y1 - y0) * (h || 1)
  return Math.round(((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360)
}

export function paintCSS(p: any, w = 0, h = 0): string | undefined {
  if (!p || p.visible === false) return undefined
  if (p.type === 'SOLID') return rgba(p.color, p.opacity ?? 1)
  if (p.type === 'GRADIENT_LINEAR')
    return `linear-gradient(${linearAngle(p, w, h)}deg, ${stops(p)})`
  if (p.type === 'GRADIENT_RADIAL')
    return `radial-gradient(circle, ${stops(p)})`
  if (p.type === 'GRADIENT_ANGULAR') return `conic-gradient(${stops(p)})`
  return undefined
}

const visiblePaints = (paints: unknown) =>
  Array.isArray(paints)
    ? paints.filter((p: any) => p && p.visible !== false)
    : []

// Figma lists paints bottom to top; CSS backgrounds are listed top to bottom.
function background(n: DesignNode): string | undefined {
  const layers = visiblePaints(n.fills)
    .reverse()
    .map((p) => paintCSS(p, n.width, n.height))
    .filter((l): l is string => !!l)
  if (!layers.length) return undefined
  // A solid color can only be the bottom background layer; wrap upper solids as flat gradients.
  return layers
    .map((l, i) =>
      i < layers.length - 1 && !l.includes('gradient(')
        ? `linear-gradient(${l}, ${l})`
        : l
    )
    .join(', ')
}

function textColor(n: DesignNode, fills = n.fills): string | undefined {
  const top = visiblePaints(fills).pop()
  return top?.type === 'SOLID' ? rgba(top.color, top.opacity ?? 1) : undefined
}

function lineHeight(v: any): string | undefined {
  if (v?.unit === 'PIXELS') return px(v.value)
  if (v?.unit === 'PERCENT') return `${round(v.value)}%`
  return undefined
}

function letterSpacing(v: any): string | undefined {
  if (!v || !v.value) return undefined
  return v.unit === 'PERCENT' ? `${round(v.value / 100)}em` : px(v.value)
}

function fontStyles(s: any): CSS {
  return {
    'font-family': s.fontName?.family
      ? `"${String(s.fontName.family).replace(/["\\;]/g, '')}"`
      : undefined,
    'font-size': px(s.fontSize),
    'font-weight': isNum(s.fontWeight) ? s.fontWeight : undefined,
    'font-style': /italic/i.test(s.fontName?.style || '')
      ? 'italic'
      : undefined,
    'line-height': lineHeight(s.lineHeight),
    'letter-spacing': letterSpacing(s.letterSpacing),
    'text-transform': TEXT_CASE[s.textCase],
    'text-decoration': TEXT_DECORATION[s.textDecoration],
  }
}

function radius(n: DesignNode): string | undefined {
  const corners = [
    n.topLeftRadius,
    n.topRightRadius,
    n.bottomRightRadius,
    n.bottomLeftRadius,
  ]
  if (corners.every(isNum) && new Set(corners).size > 1)
    return corners.map((c) => px(c)).join(' ')
  if (isNum(n.cornerRadius) && n.cornerRadius > 0) return px(n.cornerRadius)
  if (corners.every(isNum) && corners[0] > 0) return px(corners[0])
  return undefined
}

function effects(n: DesignNode, styles: CSS) {
  const shadows: string[] = []
  for (const e of visiblePaints(n.effects)) {
    if (e.type === 'DROP_SHADOW' || e.type === 'INNER_SHADOW') {
      const inset = e.type === 'INNER_SHADOW' ? 'inset ' : ''
      shadows.push(
        `${inset}${px(e.offset?.x) || '0px'} ${px(e.offset?.y) || '0px'} ${px(e.radius) || '0px'} ${px(e.spread) || '0px'} ${rgba(e.color)}`
      )
    }
    if (e.type === 'LAYER_BLUR') styles.filter = `blur(${px(e.radius)})`
    if (e.type === 'BACKGROUND_BLUR')
      styles['backdrop-filter'] = `blur(${px(e.radius)})`
  }
  if (shadows.length) styles['box-shadow'] = shadows.join(', ')
}

function stroke(n: DesignNode, styles: CSS) {
  const color = textColor(n, n.strokes)
  if (
    !color ||
    !isNum(n.strokeWeight) ||
    n.strokeWeight <= 0 ||
    n.type === 'TEXT'
  )
    return
  const dashed =
    Array.isArray(n.dashPattern) && n.dashPattern.length ? 'dashed' : 'solid'
  const value = `${px(n.strokeWeight)} ${dashed} ${color}`
  if (n.strokeAlign === 'OUTSIDE') styles.outline = value
  else styles.border = value
}

function layout(n: DesignNode, parent: DesignNode | null, styles: CSS) {
  const inFlow =
    !!parent &&
    AUTO_LAYOUT.has(parent.layoutMode) &&
    n.layoutPositioning !== 'ABSOLUTE'
  styles.position = parent && !inFlow ? 'absolute' : 'relative'
  if (styles.position === 'absolute') {
    // Children of groups are positioned relative to the nearest frame, like the group itself.
    const offset =
      parent && GROUP_LIKE.has(parent.type) ? parent : { x: 0, y: 0 }
    styles.left = px((n.x ?? 0) - (offset.x ?? 0))
    styles.top = px((n.y ?? 0) - (offset.y ?? 0))
  }
  styles.width = px(n.width)
  styles.height = px(n.height)

  if (AUTO_LAYOUT.has(n.layoutMode)) {
    styles.display = 'flex'
    styles['flex-direction'] = n.layoutMode === 'HORIZONTAL' ? 'row' : 'column'
    styles['justify-content'] = ALIGN[n.primaryAxisAlignItems]
    styles['align-items'] = ALIGN[n.counterAxisAlignItems]
    if (n.primaryAxisAlignItems !== 'SPACE_BETWEEN')
      styles.gap = px(n.itemSpacing)
    if (n.layoutWrap === 'WRAP') {
      styles['flex-wrap'] = 'wrap'
      styles['row-gap'] = px(n.counterAxisSpacing)
    }
    const pad = [n.paddingTop, n.paddingRight, n.paddingBottom, n.paddingLeft]
    if (pad.some((v) => isNum(v) && v > 0))
      styles.padding = pad.map((v) => px(v) || '0px').join(' ')
  }

  // Sizing: HUG applies to auto-layout frames and text; FILL only inside an auto-layout parent.
  const horizontalMain = parent?.layoutMode === 'HORIZONTAL'
  for (const axis of ['Horizontal', 'Vertical'] as const) {
    const sizing = n[`layoutSizing${axis}`]
    const dim = axis === 'Horizontal' ? 'width' : 'height'
    if (sizing === 'HUG') delete styles[dim]
    if (sizing === 'FILL' && inFlow) {
      delete styles[dim]
      const isMain = (axis === 'Horizontal') === horizontalMain
      if (isMain) {
        styles.flex = '1 1 0'
        styles[axis === 'Horizontal' ? 'min-width' : 'min-height'] = '0px'
      } else {
        styles['align-self'] = 'stretch'
      }
    }
  }
  if (n.type === 'TEXT') {
    if (n.textAutoResize === 'WIDTH_AND_HEIGHT') {
      delete styles.width
      delete styles.height
    }
    if (n.textAutoResize === 'HEIGHT') delete styles.height
  }
  for (const k of ['minWidth', 'maxWidth', 'minHeight', 'maxHeight']) {
    if (isNum(n[k]))
      styles[k.replace(/[A-Z]/, (m) => '-' + m.toLowerCase())] = px(n[k])
  }
}

const toCSS = (styles: CSS) =>
  Object.entries(styles)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${k}:${v}`)
    .join(';')

function textContent(n: DesignNode): string {
  const segments: any[] = Array.isArray(n.textSegments) ? n.textSegments : []
  if (segments.length <= 1)
    return escapeHTML(n.characters ?? segments[0]?.characters ?? '')
  return segments
    .map((s) => {
      const css = toCSS({ ...fontStyles(s), color: textColor(n, s.fills) })
      return `<span style="${escapeHTML(css)}">${escapeHTML(s.characters ?? '')}</span>`
    })
    .join('')
}

export function generateHTML(tree: DesignNode[]): string {
  if (!tree?.length) return ''
  const byParent = new Map<string | undefined, DesignNode[]>()
  for (const n of tree) {
    if (!byParent.has(n.parentId)) byParent.set(n.parentId, [])
    byParent.get(n.parentId)!.push(n)
  }

  function render(
    n: DesignNode,
    parent: DesignNode | null,
    depth: number
  ): string {
    if (n.visible === false) return ''
    const styles: CSS = { 'box-sizing': 'border-box' }
    layout(n, parent, styles)
    if (isNum(n.opacity) && n.opacity < 1) styles.opacity = round(n.opacity)
    if (isNum(n.rotation) && Math.abs(n.rotation) > 0.01) {
      styles.transform = `rotate(${round(-n.rotation)}deg)`
      styles['transform-origin'] = 'top left'
    }
    if (n.clipsContent) styles.overflow = 'hidden'
    styles['border-radius'] = n.type === 'ELLIPSE' ? '50%' : radius(n)
    effects(n, styles)
    stroke(n, styles)

    const isText = n.type === 'TEXT'
    if (isText) {
      const first =
        Array.isArray(n.textSegments) && n.textSegments.length === 1
          ? n.textSegments[0]
          : {}
      const merged: Record<string, any> = { ...first }
      for (const [k, v] of Object.entries(n))
        if (v !== 'MIXED' && v !== undefined) merged[k] = v
      Object.assign(styles, fontStyles(merged))
      styles.color = textColor(
        n,
        Array.isArray(n.fills) ? n.fills : first.fills
      )
      styles['text-align'] = TEXT_ALIGN[n.textAlignHorizontal]
      styles['white-space'] = 'pre-wrap'
    } else {
      styles.background = background(n)
    }

    const needsAsset =
      visiblePaints(n.fills).some((p: any) => p.type === 'IMAGE') ||
      VECTOR_LIKE.has(n.type)
    const indent = '  '.repeat(depth)
    const tag = isText ? 'p' : 'div'
    const attrs = `data-figma-id="${escapeHTML(n.id)}" data-name="${escapeHTML(n.name)}" style="${escapeHTML(toCSS(styles))}"${needsAsset ? ' data-asset-needed="true"' : ''}`
    if (isText) return `${indent}<${tag} ${attrs}>${textContent(n)}</${tag}>`
    // Vector internals are exported as a single asset, so skip their children.
    const kids = VECTOR_LIKE.has(n.type) ? [] : byParent.get(n.id) || []
    const inner = kids.map((k) => render(k, n, depth + 1)).filter(Boolean)
    return `${indent}<${tag} ${attrs}>${inner.length ? `\n${inner.join('\n')}\n${indent}` : ''}</${tag}>`
  }

  return render(tree[0], null, 0)
}
