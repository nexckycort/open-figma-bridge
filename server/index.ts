import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdir, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir, homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { tools, validate, type Tool } from './tools.ts';
import { generateHTML } from './codegen.ts';
if (process.argv.includes('--version')) {
    console.log('0.2.0');
    process.exit(0);
}
if (process.argv.includes('--help')) {
    console.log('Open Figma Bridge 0.2.0 — MCP over stdio. Set FIGMA_BRIDGE_PORT or FIGMA_BRIDGE_STATE_DIR to configure the local bridge.');
    process.exit(0);
}
const PORT = Number(process.env.FIGMA_BRIDGE_PORT || 3055), HOST = '127.0.0.1';
const token = randomBytes(24).toString('hex');
const stateDir = process.env.FIGMA_BRIDGE_STATE_DIR || join(homedir(), '.open-figma-bridge');
const MAX = 32 * 1024 * 1024, TIMEOUT = 120000;
type Args = Record<string, unknown>;
interface Peer {
    id: string;
    seen: number;
    write: boolean;
    document: unknown;
}
interface Job {
    id: string;
    tool: string;
    args: Args;
}
interface Pending {
    resolve: (result: any) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
}
interface RpcMessage {
    jsonrpc: string;
    id?: string | number | null;
    method: string;
    params?: any;
}
interface Asset {
    ext: string;
    base64: string;
    nodeId?: string;
    name?: string;
    kind?: string;
}
interface PluginResult {
    image?: string;
    files?: Asset[];
    tree?: import('./codegen.ts').DesignNode[];
    [key: string]: any;
}
let peer: Peer | null = null, queue: Job[] = [], pending = new Map<string, Pending>(), assetsDir: string, closed = false;
const log = (...args: unknown[]) => console.error('[figma-bridge]', ...args);
const authorized = (req: IncomingMessage) => { const got = Buffer.from(req.headers.authorization || ''); const want = Buffer.from('Bearer ' + token); return got.length === want.length && timingSafeEqual(got, want); };
function reply(res: ServerResponse, status: number, body: unknown) { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Private-Network': 'true' }); res.end(JSON.stringify(body)); }
async function read(req: IncomingMessage) { let size = 0, chunks: Buffer[] = []; for await (const c of req) {
    size += c.length;
    if (size > MAX)
        throw Error('Request too large');
    chunks.push(c);
} return JSON.parse(Buffer.concat(chunks).toString() || '{}'); }
function rejectAll(reason: string) { for (const p of pending.values()) {
    clearTimeout(p.timer);
    p.reject(Error(reason));
} pending.clear(); queue = []; }
function active() { return peer && Date.now() - peer!.seen < 15000; }
const server = http.createServer(async (req, res) => {
    try {
        if (req.headers.host !== `${HOST}:${PORT}` && req.headers.host !== `localhost:${PORT}`)
            return reply(res, 403, { error: 'Invalid host' });
        if (req.method === 'OPTIONS')
            return reply(res, 204, {});
        if (req.method !== 'POST' || !authorized(req))
            return reply(res, 403, { error: 'Invalid pairing token' });
        const b = await read(req);
        if (req.url === '/connect') {
            if (active() && peer!.id !== b.sessionId)
                return reply(res, 409, { error: 'Another plugin is connected. Disconnect it first.' });
            if (peer?.id !== b.sessionId)
                rejectAll('Plugin session replaced');
            if (typeof b.sessionId !== 'string' || b.sessionId.length > 100)
                return reply(res, 400, { error: 'Invalid session' });
            peer = { id: b.sessionId, seen: Date.now(), write: b.write === true, document: b.document };
            return reply(res, 200, { ok: true });
        }
        if (!active() || b.sessionId !== peer!.id)
            return reply(res, 409, { error: 'Session expired. Reconnect the plugin.' });
        peer!.seen = Date.now();
        if (req.url === '/disconnect') {
            rejectAll('Plugin disconnected');
            peer = null;
            return reply(res, 200, { ok: true });
        }
        if (req.url === '/poll') {
            peer!.write = b.write === true;
            peer!.document = b.document;
            let job: Job | null = null;
            while (!b.busy && queue.length && !job) {
                const next = queue.shift()!;
                if (pending.has(next.id))
                    job = next;
            }
            return reply(res, 200, { job });
        }
        if (req.url === '/result') {
            const p = pending.get(b.id);
            if (!p)
                return reply(res, 200, { ignored: true });
            clearTimeout(p.timer);
            pending.delete(b.id);
            if (b.ok === true)
                p.resolve(b.result);
            else
                p.reject(Error(String(b.error || 'Plugin error')));
            return reply(res, 200, { ok: true });
        }
        return reply(res, 404, { error: 'Unknown endpoint' });
    }
    catch (e) {
        if (!res.headersSent)
            reply(res, 400, { error: String(e.message || e) });
    }
});
function invoke(tool: Tool, args: Args): Promise<PluginResult> { if (!active())
    throw Error('No active plugin. Open Figma and pair using the token printed by the server.'); if (!tool.annotations.readOnlyHint && !peer!.write)
    throw Error('Write access disabled in Figma plugin. Enable it explicitly.'); if (pending.size >= 32)
    throw Error('Too many pending calls; retry after completion.'); return new Promise((resolve, reject) => { const id = randomUUID(); const timer = setTimeout(() => { pending.delete(id); queue = queue.filter(j => j.id !== id); reject(Error('Plugin timed out. If dispatched, an operation may still complete; inspect before retrying writes.')); }, TIMEOUT); pending.set(id, { resolve, reject, timer }); queue.push({ id, tool: tool.name, args }); }); }
const text = (t: unknown) => ({ type: 'text', text: typeof t === 'string' ? t : (JSON.stringify(t) ?? 'null') });
async function format(result: PluginResult) { if (!result || typeof result !== 'object')
    return { content: [text(result)] }; const content = []; if (result.image) {
    content.push({ type: 'image', data: result.image, mimeType: 'image/png' });
    delete result.image;
} if (Array.isArray(result.files)) {
    const files = [];
    for (const f of result.files) {
        const ext = String(f.ext).toLowerCase();
        if (!['png', 'jpg', 'jpeg', 'svg', 'pdf', 'gif', 'webp', 'mp4', 'bin'].includes(ext))
            throw Error('Invalid asset extension');
        const path = join(assetsDir, randomUUID() + '.' + ext);
        const data = Buffer.from(f.base64, 'base64');
        await writeFile(path, data, { mode: 0o600 });
        files.push({ nodeId: f.nodeId, name: f.name, path, bytes: data.length, kind: f.kind });
    }
    Object.assign(result, { files });
} if (Object.keys(result).length)
    content.unshift(text(result)); return { content: content.length ? content : [text('OK')] }; }
const supported = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
let initialized = false;
async function dispatch(msg: RpcMessage) { if (msg.jsonrpc !== '2.0' || typeof msg.method !== 'string')
    throw Object.assign(Error('Invalid request'), { code: -32600 }); switch (msg.method) {
    case 'initialize': {
        initialized = true;
        return { protocolVersion: supported.includes(msg.params?.protocolVersion) ? msg.params.protocolVersion : supported[0], capabilities: { tools: { listChanged: false }, prompts: { listChanged: false } }, serverInfo: { name: 'open-figma-bridge', version: '0.2.0' }, instructions: 'Pair the local Figma plugin. Use get_metadata, get_design_context and get_screenshot. All operations are restricted to the active file. Write tools are disabled until explicitly enabled in the plugin.' };
    }
    case 'ping': return {};
    case 'tools/list': return { tools };
    case 'prompts/list': return { prompts: [{ name: 'create_design_system_rules', description: 'Produce design-system implementation rules from the active file.' }] };
    case 'prompts/get':
        if (msg.params?.name !== 'create_design_system_rules')
            throw Object.assign(Error('Unknown prompt'), { code: -32602 });
        return { messages: [{ role: 'user', content: text('Inspect the active Figma file with get_design_tokens, get_styles, get_components and get_design_context. Produce concise rules for reusable components, typography, spacing, colors, responsive layouts, and accessible implementation. Do not invent tokens or mappings.') }] };
    case 'tools/call': {
        if (!initialized)
            throw Object.assign(Error('Initialize first'), { code: -32002 });
        const t = tools.find(t => t.name === msg.params?.name);
        if (!t)
            throw Object.assign(Error('Unknown tool'), { code: -32602 });
        try {
            const args = msg.params?.arguments ?? {};
            validate(args, t.inputSchema);
            if (t.name === 'get_bridge_status')
                return { content: [text({ connected: !!active(), writeEnabled: !!active() && peer!.write, document: active() ? peer!.document : null, port: PORT, toolCount: tools.length, queued: queue.length })] };
            const result = await invoke(t, args);
            if (t.name === 'get_design_context' && Array.isArray(result?.tree)) {
                result.code = { language: 'html', source: generateHTML(result.tree), limitations: 'Approximate HTML/CSS scaffold; images/vectors marked for export; complex paint, typography, responsive behavior and effects need review.' };
            }
            return await format(result);
        }
        catch (e) {
            return { isError: true, content: [text(e.message || String(e))] };
        }
    }
    default: throw Object.assign(Error('Method not found'), { code: -32601 });
} }
function send(msg: unknown) { process.stdout.write(JSON.stringify(msg) + '\n'); }
async function handle(line: string) { let msg; try {
    msg = JSON.parse(line);
}
catch {
    send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    return;
} if (!msg || Array.isArray(msg) || typeof msg !== 'object') {
    send({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } });
    return;
} if (!Object.hasOwn(msg, 'id'))
    return; try {
    send({ jsonrpc: '2.0', id: msg.id, result: await dispatch(msg) });
}
catch (e) {
    send({ jsonrpc: '2.0', id: msg.id, error: { code: e.code || -32603, message: e.message } });
} }
async function shutdown() { if (closed)
    return; closed = true; rejectAll('Server closed'); server.closeAllConnections(); server.close(); await rm(join(stateDir, `pairing-${PORT}.txt`), { force: true }); process.exit(0); }
await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(PORT, HOST, resolve); });
await mkdir(stateDir, { recursive: true, mode: 0o700 });
await writeFile(join(stateDir, `pairing-${PORT}.txt`), token + '\n', { mode: 0o600 });
assetsDir = await mkdtemp(join(tmpdir(), 'open-figma-bridge-'));
log(`Pairing token file: ${join(stateDir, `pairing-${PORT}.txt`)}`);
log(`Listening at http://${HOST}:${PORT}`);
const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', line => { if (line.trim())
    void handle(line); });
rl.on('close', shutdown);
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
