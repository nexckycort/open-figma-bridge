import { expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';

const bundle = () => readFile(new URL('../plugin/dist/main.js', import.meta.url), 'utf8');

test('plugin bundle contains only ES2017 syntax', async () => {
  const source = await bundle();
  const file = ts.createSourceFile('main.js', source, ts.ScriptTarget.Latest, true);
  const modern: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isOptionalChain(node)) modern.push('optional chaining');
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) modern.push('??');
    if (ts.isSpreadAssignment(node)) modern.push('object spread');
    if (ts.isCatchClause(node) && !node.variableDeclaration) modern.push('optional catch binding');
    ts.forEachChild(node, visit);
  };
  visit(file);
  expect(modern).toEqual([]);
});

function mockFigma() {
  const text: any = { id: '1:3', name: 'Title <x>', type: 'TEXT', characters: 'Hi', x: 2, y: 3, width: 50, height: 20, visible: true, opacity: 1, rotation: 0, fills: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 }, opacity: 1, visible: true, blendMode: 'NORMAL' }], fontName: { family: 'Inter', style: 'Regular' }, fontSize: 16, getStyledTextSegments: () => [{ characters: 'Hi', fontSize: 16 }], getRangeAllFontNames: () => [{ family: 'Inter', style: 'Regular' }], exportAsync: async () => new Uint8Array([1, 2, 3]) };
  const hidden: any = { id: '1:4', name: 'Hidden', type: 'RECTANGLE', visible: false, x: 0, y: 0, width: 1, height: 1 };
  const frame: any = { id: '1:2', name: 'Frame', type: 'FRAME', x: 0, y: 0, width: 100, height: 100, visible: true, layoutMode: 'NONE', children: [text, hidden], boundVariables: { width: { type: 'VARIABLE_ALIAS', id: 'v1' } }, exportAsync: async (o: any) => (o.format === 'PNG' ? new Uint8Array([1, 2, 3]) : new Uint8Array([4])) };
  const page: any = { id: '1:1', name: 'Page', type: 'PAGE', children: [frame], selection: [frame], loadAsync: async () => {} };
  const root: any = { id: '0:0', name: 'File', type: 'DOCUMENT', children: [page] };
  text.parent = frame;
  hidden.parent = frame;
  frame.parent = page;
  page.parent = root;
  const requested: string[] = [];
  const posted: any[] = [];
  const storage = new Map<string, unknown>();
  const variable = { id: 'v1', name: 'size/width', variableCollectionId: 'c1', valuesByMode: { m: 100 }, resolveForConsumer: () => ({ value: 120, resolvedType: 'FLOAT' }) };
  const figma: any = {
    root,
    currentPage: page,
    editorType: 'figma',
    showUI() {},
    ui: { postMessage: (m: any) => posted.push(m) },
    on() {},
    clientStorage: { getAsync: async (k: string) => storage.get(k), setAsync: async (k: string, v: unknown) => void storage.set(k, v) },
    getNodeByIdAsync: async (id: string) => {
      requested.push(id);
      return [root, page, frame, text, hidden].find(n => n.id === id) ?? null;
    },
    base64Encode: (b: Uint8Array) => Buffer.from(b).toString('base64'),
    variables: { getVariableByIdAsync: async () => variable, getVariableCollectionByIdAsync: async () => ({ id: 'c1', name: 'Sizes', defaultModeId: 'm', modes: [{ modeId: 'm', name: 'Default' }] }) },
    getStyleByIdAsync: async () => null,
    loadFontAsync: async () => {},
    commitUndo() {},
  };
  return { figma, text, requested, posted, storage };
}

test('plugin sandbox: compact context, selection, writes, screenshot, variables', async () => {
  const { figma, text, requested, posted, storage } = mockFigma();
  vm.runInNewContext(await bundle(), { figma, __html__: '', Uint8Array, JSON, Math, Object, Array, Set, Map, String, Error, Promise });
  const send = async (m: any) => {
    posted.length = 0;
    await figma.ui.onmessage(m);
    return posted[posted.length - 1];
  };
  const job = (tool: string, args: any = {}) => send({ type: 'job', id: 'test', tool, args });

  expect((await job('get_selection')).result.selection[0].id).toBe('1:2');

  const ctx = (await job('get_design_context')).result;
  expect(ctx.tree.map((n: any) => n.id)).toEqual(['1:2', '1:3']); // hidden layer skipped
  const textRow = ctx.tree[1];
  expect(textRow.opacity).toBeUndefined(); // defaults stripped
  expect(textRow.fills).toEqual([{ type: 'SOLID', color: { r: 0, g: 0, b: 0 } }]);
  expect(ctx.variables).toEqual({ v1: 'size/width' });
  expect((await job('get_design_context', { maxDepth: 0 })).result.truncated).toBe(true);
  expect((await job('get_design_context', { includeHidden: true })).result.tree).toHaveLength(3);

  expect((await job('get_metadata', { nodeId: '1-2' })).result.xml).toContain('Title &lt;x&gt;');
  await job('get_metadata', { nodeId: 'I1-2;3-4' });
  expect(requested).toContain('I1:2;3:4');

  expect((await job('get_screenshot')).result.image).toBe('AQID');
  const defs = (await job('get_variable_defs')).result;
  expect(defs.defs).toEqual({ 'size/width': 120 });

  const warned = (await job('get_selection', { fileKey: 'abc' })).result;
  expect(warned.warnings[0]).toContain('could not be verified');

  expect((await job('update_node', { nodeId: '1:3', props: { characters: 'Changed' } })).ok).toBe(false);
  await send({ type: 'permissions', write: true });
  expect((await job('update_node', { nodeId: '1:3', props: { characters: 'Changed' } })).ok).toBe(true);
  expect(text.characters).toBe('Changed');
  expect((await job('update_node', { nodeId: '1:3', props: { constructor: 'bad' } })).ok).toBe(false);
  const batch = (await job('use_figma', { operations: [{ op: 'update' }] })).result;
  expect(batch).toMatchObject({ failedAt: 0, error: '"update" requires nodeId' });

  await send({ type: 'save-token', token: 'abc' });
  expect(storage.get('pairingToken')).toBe('abc');
  expect(await send({ type: 'load-token' })).toEqual({ type: 'token', token: 'abc' });
});
