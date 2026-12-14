import { expect, test } from 'bun:test'
import { WRITE_TOOLS } from '../plugin/protocol.ts'
import { tools, validate, writeTools } from '../server/tools.ts'

test('tool names are unique', () => {
  expect(new Set(tools.map((t) => t.name)).size).toBe(tools.length)
})

test('server and plugin agree on write tools', () => {
  expect([...writeTools].sort()).toEqual([...WRITE_TOOLS].sort())
  for (const t of tools)
    expect(t.annotations.readOnlyHint).toBe(!writeTools.has(t.name))
})

test('only destructive tools are flagged destructive', () => {
  const destructive = tools
    .filter((t) => t.annotations.destructiveHint)
    .map((t) => t.name)
    .sort()
  expect(destructive).toEqual(['delete_node', 'undo', 'use_figma'])
})

test('strict schema validation', () => {
  const update = tools.find((t) => t.name === 'update_node')!
  expect(() => validate({}, update.inputSchema)).toThrow(
    'arguments.nodeId is required'
  )
  expect(() =>
    validate({ nodeId: '1:2', props: {}, extra: true }, update.inputSchema)
  ).toThrow('not a known parameter')
  expect(() =>
    validate({ nodeId: '1:2', props: { x: 2 } }, update.inputSchema)
  ).not.toThrow()
  const ctx = tools.find((t) => t.name === 'get_design_context')!
  expect(() => validate({ maxNodes: 0 }, ctx.inputSchema)).toThrow(
    'between 1 and 5000'
  )
  expect(() => validate({ maxNodes: 1.5 }, ctx.inputSchema)).toThrow('integer')
  const assets = tools.find((t) => t.name === 'download_assets')!
  expect(() => validate({ defaultFormat: 'GIF' }, assets.inputSchema)).toThrow(
    'one of'
  )
})
