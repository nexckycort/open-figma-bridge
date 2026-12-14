import { expect, test } from 'bun:test'
import { generateHTML, paintCSS, type DesignNode } from '../server/codegen.ts'

const solid = (r: number, g: number, b: number, extra = {}) => ({
  type: 'SOLID',
  color: { r, g, b },
  ...extra,
})
const styleOf = (html: string, id: string) =>
  html.match(new RegExp(`data-figma-id="${id}"[^>]*style="([^"]*)"`))?.[1] ?? ''

test('escapes document text and uses flex', () => {
  const html = generateHTML([
    {
      id: '1:1',
      name: 'A',
      type: 'FRAME',
      layoutMode: 'VERTICAL',
      width: 200,
      height: 100,
      itemSpacing: 8,
    },
    {
      id: '1:2',
      parentId: '1:1',
      name: 'T',
      type: 'TEXT',
      characters: '<script>alert(1)</script>',
    },
  ])
  expect(html).toContain('flex-direction:column')
  expect(html).toContain('gap:8px')
  expect(html).toContain('&lt;script&gt;')
  expect(html).not.toContain('<script>')
})

test('FILL sizing is resolved per axis', () => {
  const tree: DesignNode[] = [
    {
      id: '1',
      name: 'Col',
      type: 'FRAME',
      layoutMode: 'VERTICAL',
      width: 300,
      height: 400,
    },
    {
      id: '2',
      parentId: '1',
      name: 'Wide',
      type: 'FRAME',
      width: 300,
      height: 40,
      layoutSizingHorizontal: 'FILL',
      layoutSizingVertical: 'FIXED',
    },
    {
      id: '3',
      parentId: '1',
      name: 'Tall',
      type: 'FRAME',
      width: 100,
      height: 40,
      layoutSizingHorizontal: 'FIXED',
      layoutSizingVertical: 'FILL',
    },
  ]
  const html = generateHTML(tree)
  const wide = styleOf(html, '2')
  expect(wide).toContain('align-self:stretch')
  expect(wide).not.toContain('flex:1 1 0')
  expect(wide).not.toContain('width:')
  expect(wide).toContain('height:40px')
  const tall = styleOf(html, '3')
  expect(tall).toContain('flex:1 1 0')
  expect(tall).toContain('width:100px')
})

test('children of groups are positioned relative to the group', () => {
  const html = generateHTML([
    { id: '1', name: 'Frame', type: 'FRAME', width: 500, height: 500 },
    {
      id: '2',
      parentId: '1',
      name: 'Group',
      type: 'GROUP',
      x: 100,
      y: 50,
      width: 200,
      height: 200,
    },
    {
      id: '3',
      parentId: '2',
      name: 'Rect',
      type: 'RECTANGLE',
      x: 120,
      y: 60,
      width: 10,
      height: 10,
    },
  ])
  expect(styleOf(html, '2')).toContain('left:100px;top:50px')
  expect(styleOf(html, '3')).toContain('left:20px;top:10px')
})

test('top paint wins, gradients, rotation, text alignment', () => {
  const html = generateHTML([
    {
      id: '1',
      name: 'Box',
      type: 'RECTANGLE',
      width: 10,
      height: 10,
      rotation: 45,
      fills: [solid(1, 0, 0), solid(0, 0, 1)],
    },
  ])
  const css = styleOf(html, '1')
  expect(css.indexOf('#0000ff')).toBeLessThan(css.indexOf('#ff0000'))
  expect(css).toContain('transform-origin:top left')
  const text = generateHTML([
    {
      id: '9',
      name: 'T',
      type: 'TEXT',
      characters: 'x',
      textAlignHorizontal: 'JUSTIFIED',
      lineHeight: { unit: 'PERCENT', value: 150 },
    },
  ])
  expect(text).toContain('text-align:justify')
  expect(text).toContain('line-height:150%')
  const gradient = paintCSS(
    {
      type: 'GRADIENT_LINEAR',
      gradientTransform: [
        [1, 0, 0],
        [0, 1, 0],
      ],
      gradientStops: [
        { position: 0, color: { r: 0, g: 0, b: 0, a: 1 } },
        { position: 1, color: { r: 1, g: 1, b: 1, a: 1 } },
      ],
    },
    100,
    100
  )
  expect(gradient).toBe('linear-gradient(90deg, #000000 0%, #ffffff 100%)')
})

test('mixed text renders one span per segment', () => {
  const html = generateHTML([
    {
      id: '1',
      name: 'T',
      type: 'TEXT',
      characters: 'Hello world',
      fills: 'MIXED',
      textSegments: [
        { characters: 'Hello ', fontSize: 12, fills: [solid(0, 0, 0)] },
        {
          characters: 'world',
          fontSize: 20,
          fontWeight: 700,
          fills: [solid(1, 0, 0)],
        },
      ],
    },
  ])
  expect(html).toContain(
    '<span style="font-size:12px;color:#000000">Hello </span>'
  )
  expect(html).toContain('font-weight:700')
  expect(html).toContain('color:#ff0000">world</span>')
})
