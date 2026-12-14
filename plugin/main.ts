import type { NodeRecord, Scope, PluginMessage } from './types.ts';
// Native API is feature-detected because some tools use optional beta surfaces.
// The official PluginAPI declaration is loaded by tsconfig.plugin.json.
const api = figma as unknown as Record<string, any>;
declare const __html__: string;
/* Figma plugin sandbox. No eval, filesystem or external network access. */
const fields = 'x y width height rotation visible locked opacity blendMode fills strokes strokeWeight strokeAlign dashPattern effects cornerRadius topLeftRadius topRightRadius bottomLeftRadius bottomRightRadius clipsContent layoutMode layoutWrap primaryAxisSizingMode counterAxisSizingMode primaryAxisAlignItems counterAxisAlignItems counterAxisAlignContent itemSpacing counterAxisSpacing paddingTop paddingRight paddingBottom paddingLeft layoutAlign layoutGrow layoutPositioning layoutSizingHorizontal layoutSizingVertical minWidth minHeight maxWidth maxHeight constraints absoluteBoundingBox absoluteRenderBounds characters fontName fontSize fontWeight textAlignHorizontal textAlignVertical textAutoResize lineHeight letterSpacing textCase textDecoration paragraphSpacing paragraphIndent boundVariables explicitVariableModes resolvedVariableModes fillStyleId strokeStyleId effectStyleId textStyleId gridStyleId layoutGrids componentProperties componentPropertyDefinitions variantProperties key description reactions exportSettings'.split(' ');
function clean(value: unknown): any { return JSON.parse(JSON.stringify(value, (_k, v) => typeof v === 'symbol' ? 'MIXED' : v)); }
function pick(n: Record<string, any>, keys: string[]) { const out: Record<string, any> = {}; for (const k of keys) {
    try {
        if (k in n && n[k] !== undefined)
            out[k] = clean(n[k]);
    }
    catch { }
} return out; }
function basic(n: NodeRecord) { return { ...pick(n, ['id', 'name', 'type', 'x', 'y', 'width', 'height', 'visible']), childCount: n.children?.length || 0 }; }
function normalize(id: string) { return id.replace(/^(\d+)-(\d+)$/, '$1:$2'); }
async function byId(id: string): Promise<NodeRecord> { const n = await api.getNodeByIdAsync(normalize(id)); if (!n)
    throw Error('Node not found: ' + id); if (n.type === 'PAGE')
    await n.loadAsync(); return n; }
function fileKey() { try {
    return api.fileKey || null;
}
catch {
    return null;
} }
async function target(a: Scope, allowPage = false): Promise<NodeRecord> { if (a.fileKey) {
    if (!fileKey())
        throw Error('Cannot verify fileKey in this plugin context; open the intended file and omit fileKey.');
    if (a.fileKey !== fileKey())
        throw Error('fileKey does not match open document.');
} if (a.nodeId)
    return byId(a.nodeId); const s = api.currentPage.selection; if (s.length)
    return s[0]; if (allowPage)
    return api.currentPage; throw Error('Select a layer or provide nodeId.'); }
function documentInfo() { return { name: api.root.name, fileKey: fileKey(), editorType: api.editorType, page: basic(api.currentPage), pages: api.root.children.map(n => pick(n, ['id', 'name', 'type'])), selection: api.currentPage.selection.map(basic) }; }
function* walk(n: NodeRecord, depth = 0): Generator<[
    NodeRecord,
    number
]> { yield [n, depth]; if (n.children)
    for (const c of n.children)
        yield* walk(c, depth + 1); }
function bounded(n: NodeRecord, a: Scope = {}) { const max = a.maxNodes ?? 500, maxDepth = a.maxDepth ?? 10; const out: [
    NodeRecord,
    number
][] = []; let truncated = false; function visit(node: NodeRecord, d: number) { if (out.length >= max) {
    truncated = true;
    return;
} out.push([node, d]); if (node.children?.length) {
    if (d >= maxDepth) {
        truncated = true;
        return;
    }
    for (const child of node.children) {
        if (out.length >= max) {
            truncated = true;
            break;
        }
        visit(child, d + 1);
    }
} } visit(n, 0); return { out, truncated }; }
const xml = (s: unknown) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
function outline(n: NodeRecord, a: Scope) { const { out, truncated } = bounded(n, a); let lines: string[] = [], stack: NodeRecord[] = []; for (const [v, d] of out) {
    while (stack.length > d) {
        stack.pop();
        lines.push('  '.repeat(stack.length) + '</node>');
    }
    const attr = Object.entries(basic(v)).map(([k, x]) => `${k}="${xml(x)}"`).join(' ');
    lines.push('  '.repeat(d) + '<node ' + attr + '>');
    stack.push(v);
} while (stack.length) {
    stack.pop();
    lines.push('  '.repeat(stack.length) + '</node>');
} return { xml: lines.join('\n'), truncated }; }
async function context(n: NodeRecord, a: Scope) { const { out, truncated } = bounded(n, a); const tree: Record<string, any>[] = []; for (const [v, depth] of out) {
    const row: Record<string, any> = { ...basic(v), parentId: v.parent?.id, depth, ...pick(v, fields) };
    if (v.type === 'TEXT') {
        try {
            row.textSegments = clean(v.getStyledTextSegments(['fontName', 'fontSize', 'fills', 'lineHeight', 'letterSpacing', 'textStyleId', 'boundVariables']));
        }
        catch { }
    }
    if (v.type === 'INSTANCE') {
        try {
            const main = await v.getMainComponentAsync();
            row.mainComponent = main ? pick(main, ['id', 'name', 'key', 'description']) : null;
            if (main)
                row.codeMapping = readMapping(main);
        }
        catch { }
    }
    if (a.includeCSS && v.getCSSAsync) {
        try {
            row.css = await v.getCSSAsync();
        }
        catch (e) {
            row.cssError = String(e.message || e);
        }
    }
    tree.push(row);
} return { document: api.root.name, nodeId: n.id, tree, truncated, clientFrameworks: a.clientFrameworks, clientLanguages: a.clientLanguages, notes: 'Native geometry and style data, not Figma proprietary generated code. Fetch a screenshot and export asset nodes separately.' }; }
const b64 = (bytes: Uint8Array) => api.base64Encode(bytes);
async function screenshot(n: NodeRecord, scale = 1) { if (!n.exportAsync)
    throw Error('Node cannot be exported'); if (scale < 0.01 || scale > 4)
    throw Error('Scale must be 0.01–4'); const limit = 4096 / Math.max(n.width || 1, n.height || 1); return { nodeId: n.id, image: b64(await n.exportAsync({ format: 'PNG', constraint: { type: 'SCALE', value: Math.min(scale, limit) } })) }; }
async function styles() { const methods = ['getLocalPaintStylesAsync', 'getLocalTextStylesAsync', 'getLocalEffectStylesAsync', 'getLocalGridStylesAsync']; let out: Record<string, any>[] = []; for (const m of methods) {
    if (typeof api[m] === 'function')
        for (const s of await api[m]())
            out.push(pick(s, ['id', 'key', 'name', 'type', 'description', 'remote', 'paints', 'effects', 'layoutGrids', 'fontName', 'fontSize', 'lineHeight', 'letterSpacing', 'textCase', 'textDecoration', 'paragraphSpacing', 'boundVariables']));
} return out; }
const variableFields = ['id', 'key', 'name', 'description', 'resolvedType', 'variableCollectionId', 'valuesByMode', 'scopes', 'codeSyntax', 'remote'];
const collectionFields = ['id', 'key', 'name', 'modes', 'defaultModeId', 'variableIds', 'remote'];
async function tokens() { return { variables: (await api.variables.getLocalVariablesAsync()).map(v => pick(v, variableFields)), collections: (await api.variables.getLocalVariableCollectionsAsync()).map(v => pick(v, collectionFields)) }; }
function aliases(v: any, set: Set<string>) { if (!v || typeof v !== 'object')
    return; if (v.type === 'VARIABLE_ALIAS' && typeof v.id === 'string')
    set.add(v.id); for (const x of Object.values(v))
    aliases(x, set); }
async function defs(n: NodeRecord, a: Scope) { const { out, truncated } = bounded(n, a); const variableIds = new Set<string>(), styleIds = new Set<string>(); for (const [v] of out) {
    aliases(pick(v, ['boundVariables', 'fills', 'strokes', 'effects', 'layoutGrids']), variableIds);
    for (const k of ['fillStyleId', 'strokeStyleId', 'effectStyleId', 'textStyleId', 'gridStyleId'])
        if (typeof v[k] === 'string' && v[k])
            styleIds.add(v[k]);
    if (v.type === 'TEXT') {
        try {
            const segs = v.getStyledTextSegments(['textStyleId', 'fillStyleId', 'boundVariables', 'fills']);
            for (const s of segs) {
                if (s.textStyleId)
                    styleIds.add(s.textStyleId);
                if (s.fillStyleId)
                    styleIds.add(s.fillStyleId);
                aliases(s, variableIds);
            }
        }
        catch { }
    }
} const vars: Record<string, any>[] = [], collections = new Map<string, Record<string, any>>(), sty: Record<string, any>[] = [], missing: string[] = []; for (const id of styleIds) {
    try {
        const s = await api.getStyleByIdAsync(id);
        if (!s) {
            missing.push(id);
            continue;
        }
        const data = pick(s, ['id', 'key', 'name', 'type', 'description', 'paints', 'effects', 'layoutGrids', 'fontName', 'fontSize', 'lineHeight', 'letterSpacing', 'boundVariables']);
        sty.push(data);
        aliases(data, variableIds);
    }
    catch {
        missing.push(id);
    }
} for (const id of variableIds) {
    try {
        const v = await api.variables.getVariableByIdAsync(id);
        if (!v) {
            missing.push(id);
            continue;
        }
        const data = pick(v, variableFields);
        vars.push(data);
        aliases(data.valuesByMode, variableIds);
        if (!collections.has(v.variableCollectionId)) {
            const c = await api.variables.getVariableCollectionByIdAsync(v.variableCollectionId);
            if (c)
                collections.set(c.id, pick(c, collectionFields));
        }
    }
    catch {
        missing.push(id);
    }
    if (vars.length >= 1000)
        break;
} return { variables: vars, collections: [...collections.values()], styles: sty, missing, truncated: truncated || vars.length >= 1000 }; }
async function search(a: Scope, componentsOnly = false) { if (a.allPages || componentsOnly)
    await api.loadAllPagesAsync(); const pages = a.allPages || componentsOnly ? api.root.children : [api.currentPage]; const q = (a.query || '').toLowerCase(), limit = a.limit || 100; let nodes: Record<string, any>[] = []; for (const p of pages)
    for (const [n] of walk(p)) {
        if ((!componentsOnly || ['COMPONENT', 'COMPONENT_SET'].includes(n.type)) && (!a.nodeType || n.type === a.nodeType) && n.name.toLowerCase().includes(q)) {
            if (nodes.length === limit)
                return { nodes, truncated: true };
            nodes.push({ ...basic(n), pageId: p.id, ...(componentsOnly ? { ...pick(n, ['key', 'description', 'componentPropertyDefinitions']), codeMapping: readMapping(n) } : {}) });
        }
    } return { nodes, truncated: false }; }
async function libraries() { return { enabledVariableCollections: await api.teamLibrary.getAvailableLibraryVariableCollectionsAsync(), scope: 'Enabled variable libraries only; not the full Figma library catalog.' }; }
async function designSearch(a: any) { const q = a.query.toLowerCase(), limit = a.limit || 100; const { nodes, truncated } = await search(a, true); const t = await tokens(); const st = await styles(); let lib: Record<string, any>[] = []; if (a.includeLibraries) {
    for (const c of (await libraries()).enabledVariableCollections) {
        for (const v of await api.teamLibrary.getVariablesInLibraryCollectionAsync(c.key)) {
            if (v.name.toLowerCase().includes(q) && lib.length < limit)
                lib.push({ ...v, libraryName: c.libraryName });
        }
        if (lib.length >= limit)
            break;
    }
} return { components: nodes, variables: t.variables.filter(v => v.name.toLowerCase().includes(q)).slice(0, limit), styles: st.filter(v => v.name.toLowerCase().includes(q)).slice(0, limit), libraryVariables: lib, truncated: truncated || lib.length === limit }; }
function readMapping(n: NodeRecord) { try {
    return JSON.parse(n.getPluginData('codeMapping') || 'null');
}
catch {
    return null;
} }
async function mapping(a: any) { const n = await target(a); const value = { componentName: a.componentName, source: a.source, label: a.label || 'default', provider: 'open-figma-bridge' }; n.setPluginData('codeMapping', JSON.stringify(value)); return { nodeId: n.id, mapping: value }; }
function imageExt(bytes: Uint8Array) { if (bytes[0] === 137 && bytes[1] === 80)
    return 'png'; if (bytes[0] === 255 && bytes[1] === 216)
    return 'jpg'; if (bytes[0] === 71 && bytes[1] === 73)
    return 'gif'; if (bytes[0] === 82 && bytes[8] === 87)
    return 'webp'; return 'bin'; }
async function download(a: any) { if (a.fileKey)
    await target(a, true); const ids = a.nodeIds || [(await target(a)).id]; let files: Record<string, any>[] = [], errors: {
    nodeId: string;
    error: string;
}[] = [], hashes = new Set<string>(), rawCount = 0, rawImagesTruncated = false; let byteCount = 0; function push(n: NodeRecord, bytes: Uint8Array, ext: string, kind: string) { if (byteCount + bytes.length > 20 * 1024 * 1024)
    throw Error('Asset batch exceeds 20 MiB; request fewer nodes'); byteCount += bytes.length; files.push({ nodeId: n.id, name: n.name, ext, kind, base64: b64(bytes) }); } for (const id of ids) {
    const n = await byId(id);
    try {
        const fmt = a.defaultFormat || 'PNG', scale = a.defaultScale ?? 1;
        if (scale < .01 || scale > 4)
            throw Error('Scale must be 0.01–4');
        const opt = ['PNG', 'JPG'].includes(fmt) ? { format: fmt, constraint: { type: 'SCALE', value: Math.min(scale, 4096 / Math.max(n.width || 1, n.height || 1)) } } : { format: fmt };
        push(n, await n.exportAsync(opt), fmt.toLowerCase(), 'render');
    }
    catch (e) {
        errors.push({ nodeId: id, error: String(e.message || e) });
    }
    if (a.includeRawImages !== false) {
        for (const [v] of walk(n)) {
            const fills = v.fills;
            if (!Array.isArray(fills))
                continue;
            for (const f of fills) {
                if (f.type !== 'IMAGE' || !f.imageHash || hashes.has(f.imageHash))
                    continue;
                hashes.add(f.imageHash);
                if (rawCount >= 20) {
                    rawImagesTruncated = true;
                    continue;
                }
                try {
                    const img = api.getImageByHash(f.imageHash);
                    if (img) {
                        const bytes = await img.getBytesAsync();
                        push(v, bytes, imageExt(bytes), 'source');
                        rawCount++;
                    }
                }
                catch (e) {
                    errors.push({ nodeId: v.id, error: String(e.message || e) });
                }
            }
        }
    }
} return { files, errors, rawImagesTruncated }; }
const writable = new Set('name x y rotation visible locked opacity blendMode fills strokes strokeWeight strokeAlign dashPattern effects cornerRadius topLeftRadius topRightRadius bottomLeftRadius bottomRightRadius clipsContent layoutMode layoutWrap primaryAxisSizingMode counterAxisSizingMode primaryAxisAlignItems counterAxisAlignItems itemSpacing counterAxisSpacing paddingTop paddingRight paddingBottom paddingLeft layoutAlign layoutGrow layoutPositioning layoutSizingHorizontal layoutSizingVertical minWidth minHeight maxWidth maxHeight constraints fontSize textAlignHorizontal textAlignVertical textAutoResize lineHeight letterSpacing textCase textDecoration paragraphSpacing paragraphIndent characters fontName width height'.split(' '));
async function setText(n: NodeRecord, p: Record<string, any>) { if (n.type !== 'TEXT')
    return; const needs = ['characters', 'fontName', 'fontSize', 'lineHeight', 'letterSpacing', 'textCase', 'textDecoration', 'paragraphSpacing', 'paragraphIndent'].some(k => k in p); if (!needs)
    return; const fonts = n.characters ? n.getRangeAllFontNames(0, n.characters.length) : [n.fontName]; for (const f of fonts)
    if (typeof f === 'object')
        await api.loadFontAsync(f); if (p.fontName) {
    await api.loadFontAsync(p.fontName);
    n.fontName = p.fontName;
} }
async function update(n: NodeRecord, p: Record<string, any> = {}) { for (const k of Object.keys(p)) {
    if (!writable.has(k))
        throw Error('Unsupported writable property ' + k);
    if (k !== 'width' && k !== 'height' && !(k in n))
        throw Error(k + ' not supported on ' + n.type);
} await setText(n, p); if ('width' in p || 'height' in p) {
    const w = p.width ?? n.width, h = p.height ?? n.height;
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0 || w > 100000 || h > 100000)
        throw Error('Invalid size');
    n.resize(w, h);
} for (const k of Object.keys(p)) {
    if (['width', 'height', 'fontName'].includes(k))
        continue;
    n[k] = p[k];
} return basic(n); }
const factories: Record<string, string> = { FRAME: 'createFrame', RECTANGLE: 'createRectangle', ELLIPSE: 'createEllipse', TEXT: 'createText', COMPONENT: 'createComponent', SECTION: 'createSection', STICKY: 'createSticky' };
async function create(a: any) { const method = factories[a.type]; if (!method || typeof api[method] !== 'function')
    throw Error('Unsupported node type ' + a.type); const parent = a.parentId ? await byId(a.parentId) : api.currentPage; if (!parent.appendChild)
    throw Error('Parent cannot accept children'); const n = api[method](); try {
    parent.appendChild(n);
    await update(n, a.props);
    return basic(n);
}
catch (e) {
    n.remove();
    throw e;
} }
async function selection(a: any) { const nodes = await Promise.all(a.nodeIds.map(byId)); if (nodes.some(n => !['DOCUMENT', 'PAGE'].includes(n.type) && !isOnPage(n, api.currentPage)))
    throw Error('Selection must belong to active page'); if (nodes.some(n => ['DOCUMENT', 'PAGE'].includes(n.type)))
    throw Error('Cannot select page/document'); api.currentPage.selection = nodes; if (a.zoom && nodes.length)
    api.viewport.scrollAndZoomIntoView(nodes); return { selection: nodes.map(basic) }; }
function isOnPage(n: NodeRecord, p: NodeRecord) { for (let x: NodeRecord | null | undefined = n; x; x = x.parent)
    if (x.id === p.id)
        return true; return false; }
async function move(a: any) { const n = await byId(a.nodeId), p = await byId(a.parentId); if (['DOCUMENT', 'PAGE'].includes(n.type) || !p.appendChild || isOnPage(p, n))
    throw Error('Invalid move'); if (a.index !== undefined)
    p.insertChild(a.index, n);
else
    p.appendChild(n); return basic(n); }
async function remove(a: any) { const n = await byId(a.nodeId); if (['DOCUMENT', 'PAGE'].includes(n.type))
    throw Error('Cannot delete document/page'); n.remove(); return { deleted: a.nodeId }; }
async function batch(a: any) { const refs = new Map<string, string>(), results: any[] = []; const resolve = (id: any) => typeof id === 'string' && id.startsWith('$') ? (refs.get(id.slice(1)) || (() => { throw Error('Unknown ref ' + id); })()) : id; for (const [index, op] of a.operations.entries()) {
    try {
        const b = { ...op, nodeId: resolve(op.nodeId), parentId: resolve(op.parentId) };
        let r: any;
        switch (b.op) {
            case 'create':
                r = await create(b);
                break;
            case 'update':
                r = await update(await byId(b.nodeId), b.props);
                break;
            case 'delete':
                r = await remove(b);
                break;
            case 'move':
                r = await move(b);
                break;
            case 'select':
                r = await selection({ nodeIds: [b.nodeId] });
                break;
            case 'clone': {
                const n = await byId(b.nodeId);
                if (!n.clone || ['DOCUMENT', 'PAGE'].includes(n.type))
                    throw Error('Cannot clone node');
                const c = n.clone();
                try {
                    if (b.parentId)
                        (await byId(b.parentId)).appendChild(c);
                    await update(c, b.props);
                    r = basic(c);
                }
                catch (e) {
                    c.remove();
                    throw e;
                }
                break;
            }
            default: throw Error('Unsupported op');
        }
        if (op.ref && r.id)
            refs.set(op.ref, r.id);
        results.push(r);
    }
    catch (e) {
        return { results, failedAt: index, error: String(e.message || e), atomic: false };
    }
} return { results, atomic: false }; }
async function upload(a: any) { const results: any[] = []; for (const [index, f] of a.assets.entries()) {
    let n;
    try {
        if (!!f.svg === !!f.base64)
            throw Error('Supply exactly one of svg or base64');
        if (f.svg) {
            if (f.svg.length > 2 * 1024 * 1024 || /<!DOCTYPE|<!ENTITY|<script|<foreignObject|\bon\w+\s*=|(?:href|src)\s*=\s*["']\s*(?!#|data:image\/)/i.test(f.svg))
                throw Error('SVG contains unsupported or external content');
            n = api.createNodeFromSvg(f.svg);
        }
        else {
            const bytes = api.base64Decode(f.base64);
            if (bytes.length > 10 * 1024 * 1024)
                throw Error('Image too large');
            const image = api.createImage(bytes);
            const size = await image.getSizeAsync();
            n = api.createRectangle();
            n.resize(f.width || size.width, f.height || size.height);
            n.fills = [{ type: 'IMAGE', imageHash: image.hash, scaleMode: 'FILL' }];
        }
        n.name = f.name || 'Imported asset';
        n.x = f.x ?? api.viewport.center.x;
        n.y = f.y ?? api.viewport.center.y;
        if (f.svg && (f.width || f.height))
            n.resize(f.width || n.width, f.height || n.height);
        results.push(basic(n));
    }
    catch (e) {
        if (n)
            n.remove();
        return { results, failedAt: index, error: String(e.message || e) };
    }
} return { results }; }
async function diagram(a: any) { if (api.editorType !== 'figjam')
    throw Error('Open a FigJam file'); const map = new Map<string, any>(), created: NodeRecord[] = []; for (const n of a.nodes) {
    if (map.has(n.id))
        throw Error('Duplicate graph ID');
    map.set(n.id, null);
} for (const e of a.edges || [])
    if (!map.has(e.from) || !map.has(e.to))
        throw Error('Unknown edge endpoint'); try {
    for (const [i, v] of a.nodes.entries()) {
        const n = api.createShapeWithText();
        created.push(n);
        await api.loadFontAsync(n.text.fontName);
        n.text.characters = v.label;
        n.x = v.x ?? (i % 4) * 280;
        n.y = v.y ?? Math.floor(i / 4) * 180;
        map.set(v.id, n);
    }
    for (const e of a.edges || []) {
        const c = api.createConnector();
        created.push(c);
        c.connectorStart = { endpointNodeId: map.get(e.from).id, magnet: 'AUTO' };
        c.connectorEnd = { endpointNodeId: map.get(e.to).id, magnet: 'AUTO' };
    }
    return { nodes: created.map(basic) };
}
catch (e) {
    for (const n of created.reverse())
        n.remove();
    throw e;
} }
const writeTools = new Set('add_code_connect_map send_code_connect_mappings save_file_version upload_assets generate_diagram use_figma set_selection create_node update_node delete_node move_node undo'.split(' '));
async function shaderList() { if (typeof api.listAvailableShaders !== 'function')
    throw Error('Shader API is not available in this editor'); return clean(await api.listAvailableShaders()); }
async function motion(a: any) { const n = await target(a); if (!api.motion)
    throw Error('Motion API not available in this editor'); const { out, truncated } = bounded(n, { ...a, maxDepth: a.recursive === false ? 0 : a.maxDepth }); return { nodes: out.map(([v]): Record<string, any> => ({ ...basic(v), ...pick(v, ['animations', 'animationStyles', 'timelines']) })).filter(v => v.animations?.length || v.animationStyles?.length || v.timelines?.length), truncated, playheadPosition: api.motion.playheadPosition, availableStyles: api.motion.figmaAnimationStyles(), scope: 'Native beta motion data, not generated CSS or Motion snippets.' }; }
async function fileShaders(a: any) { if (a.fileKey)
    await target(a, true); await api.loadAllPagesAsync(); const ids = new Set(); let count = 0, truncated = false; for (const p of api.root.children) {
    for (const [n] of walk(p)) {
        if (count++ >= (a.maxNodes || 5000)) {
            truncated = true;
            break;
        }
        for (const k of ['fills', 'strokes', 'effects']) {
            const arr = n[k];
            if (Array.isArray(arr))
                for (const item of arr)
                    if (item.type === 'SHADER' && item.id)
                        ids.add(item.id);
        }
    }
    if (truncated)
        break;
} const all = await shaderList(); return { shaders: [...ids].map(id => all.find(s => s.id === id) || { id }), truncated, sourceAvailable: false }; }
async function run(t: string, a: Record<string, any>) { switch (t) {
    case 'get_motion_context': return motion(a);
    case 'list_shaders': return { shaders: await shaderList(), sourceAvailable: false };
    case 'list_file_shaders': return fileShaders(a);
    case 'get_shader': {
        const shader = (await shaderList()).find(s => s.id === a.id);
        if (!shader)
            throw Error('Shader not found');
        return { shader, sourceAvailable: false };
    }
    case 'get_document': return documentInfo();
    case 'get_selection': return { selection: api.currentPage.selection.map(basic) };
    case 'get_metadata':
        if (!a.nodeId) {
            if (a.fileKey)
                await target(a, true);
            return { pages: documentInfo().pages };
        }
        return outline(await target(a), a);
    case 'get_design_context':
    case 'get_node': return context(await target(a), a);
    case 'get_node_json': return clean(await (await target(a)).exportAsync({ format: 'JSON_REST_V1' }));
    case 'get_screenshot': return screenshot(await target(a), a.scale);
    case 'get_figjam': {
        if (api.editorType !== 'figjam')
            throw Error('Open a FigJam file');
        const n = await target(a, true);
        const o: Record<string, any> = outline(n, a);
        if (a.includeScreenshot !== false && n.exportAsync)
            try {
                Object.assign(o, await screenshot(n));
            }
            catch (e) {
                o.screenshotError = String(e.message || e);
            }
        return o;
    }
    case 'get_variable_defs': return defs(await target(a), a);
    case 'get_design_tokens': return tokens();
    case 'get_styles': return styles();
    case 'get_components': return search(a, true);
    case 'query_nodes': return search(a);
    case 'get_libraries': return libraries();
    case 'search_design_system': return designSearch(a);
    case 'get_css': return { css: await (await target(a)).getCSSAsync() };
    case 'whoami': return { user: api.currentUser ? pick(api.currentUser, ['id', 'name']) : null, editorType: api.editorType, limitations: 'No plan, seat, email or billing API' };
    case 'get_code_connect_map': {
        const { out, truncated } = bounded(await target(a));
        const mappings: Record<string, any>[] = [];
        for (const [n] of out) {
            let source = n;
            if (n.type === 'INSTANCE')
                source = await n.getMainComponentAsync() || n;
            const value = readMapping(source);
            if (value)
                mappings.push({ nodeId: n.id, componentId: source.id, ...value });
        }
        return { mappings, truncated, provider: 'independent' };
    }
    case 'get_context_for_code_connect': return context(await target(a), { maxNodes: 100, includeCSS: true });
    case 'get_code_connect_suggestions': return search(a, true);
    case 'add_code_connect_map': return mapping(a);
    case 'send_code_connect_mappings': {
        let results: any[] = [];
        for (const m of a.mappings)
            try {
                results.push(await mapping(m));
            }
            catch (e) {
                return { results, error: String(e.message || e), atomic: false };
            }
        return { results };
    }
    case 'download_assets': return download(a);
    case 'export_video': {
        const n = await target(a);
        const bytes = await n.exportAsync({ format: 'MP4' });
        if (bytes.length > 20 * 1024 * 1024)
            throw Error('Video exceeds bridge 20 MiB asset limit');
        return { files: [{ nodeId: n.id, name: n.name, ext: 'mp4', kind: 'render', base64: b64(bytes) }] };
    }
    case 'save_file_version':
        if (a.fileKey)
            await target(a, true);
        return { version: await api.saveVersionHistoryAsync(a.title, a.description) };
    case 'upload_assets': return upload(a);
    case 'generate_diagram': return diagram(a);
    case 'use_figma': return batch(a);
    case 'create_node': return create(a);
    case 'update_node': return update(await byId(a.nodeId), a.props);
    case 'delete_node': return remove(a);
    case 'move_node': return move(a);
    case 'set_selection': return selection(a);
    case 'undo':
        api.triggerUndo();
        return { ok: true };
    default: throw Error('Unsupported tool ' + t);
} }
let writeEnabled = false, busy = false;
api.showUI(__html__, { width: 360, height: 390, themeColors: true });
api.ui.onmessage = async (m: PluginMessage) => { if (m.type === 'permissions') {
    writeEnabled = m.write === true;
    return;
} if (m.type === 'info') {
    api.ui.postMessage({ type: 'info', document: documentInfo() });
    return;
} if (m.type !== 'job')
    return; if (busy) {
    api.ui.postMessage({ type: 'result', id: m.id, ok: false, error: 'Plugin busy' });
    return;
} busy = true; try {
    if (writeTools.has(m.tool) && !writeEnabled)
        throw Error('Write permission disabled');
    const result = await run(m.tool, m.args || {});
    if (writeTools.has(m.tool) && m.tool !== 'undo')
        api.commitUndo();
    api.ui.postMessage({ type: 'result', id: m.id, ok: true, result });
}
catch (e) {
    api.ui.postMessage({ type: 'result', id: m.id, ok: false, error: String(e.message || e) });
}
finally {
    busy = false;
} };
api.on('selectionchange', () => api.ui.postMessage({ type: 'info', document: documentInfo() }));
api.on('currentpagechange', () => api.ui.postMessage({ type: 'info', document: documentInfo() }));
