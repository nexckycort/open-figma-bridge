import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { createServer } from 'node:net';
import { tools, validate } from '../server/tools.ts';
const sleep = ms => new Promise(r => setTimeout(r, ms));
test('unique tool names and strict schema checks', () => { assert.equal(new Set(tools.map(t => t.name)).size, tools.length); const t = tools.find(t => t.name === 'update_node'); assert.throws(() => validate({}, t.inputSchema)); assert.throws(() => validate({ nodeId: '1:2', props: {}, extra: true }, t.inputSchema)); assert.doesNotThrow(() => validate({ nodeId: '1:2', props: { x: 2 } }, t.inputSchema)); });
test('MCP stdio + authenticated bridge + screenshots + write gating', async () => { const net = createServer(); await new Promise(r => net.listen(0, '127.0.0.1', r)); const port = net.address().port; await new Promise(r => net.close(r)); const dir = await mkdtemp(join(tmpdir(), 'figma-test-')); const executable = process.env.FIGMA_BRIDGE_TEST_BINARY; const child = spawn(executable || process.execPath, executable ? [] : ['server/index.ts'], { env: { ...process.env, FIGMA_BRIDGE_PORT: String(port), FIGMA_BRIDGE_STATE_DIR: dir }, stdio: ['pipe', 'pipe', 'pipe'] }); try {
    let id = 0;
    const callbacks = new Map();
    createInterface({ input: child.stdout }).on('line', l => { const m = JSON.parse(l); callbacks.get(m.id)?.(m); callbacks.delete(m.id); });
    const rpc = (method, params) => new Promise((resolve, reject) => { const i = ++id; const timer = setTimeout(() => reject(Error('RPC timeout ' + method)), 5000); callbacks.set(i, m => { clearTimeout(timer); resolve(m); }); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: i, method, params }) + '\n'); });
    let token;
    for (let i = 0; i < 100; i++) {
        try {
            token = (await readFile(join(dir, `pairing-${port}.txt`), 'utf8')).trim();
            if (/^[a-f0-9]{48}$/.test(token)) break;
        } catch {}
        await sleep(25);
    }
    assert.ok(token);
    const send = async (path, data, auth = token) => { const r = await fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', headers: { Authorization: 'Bearer ' + auth, 'Content-Type': 'application/json' }, body: JSON.stringify(data) }); return { status: r.status, body: await r.json() }; };
    const call = (name, args = {}) => rpc('tools/call', { name, arguments: args });
    assert.equal((await rpc('initialize', { protocolVersion: '2025-11-25' })).result.serverInfo.name, 'open-figma-bridge');
    assert.equal((await rpc('tools/list', {})).result.tools.length, tools.length);
    assert.equal((await rpc('prompts/list', {})).result.prompts.length, 1);
    assert.equal((await call('get_selection')).result.isError, true);
    assert.equal((await send('/connect', { sessionId: 'p' }, 'wrong')).status, 403);
    assert.equal((await send('/connect', { sessionId: 'p', write: false })).status, 200);
    assert.equal((await send('/connect', { sessionId: 'other' })).status, 409);
    assert.equal((await call('delete_node', { nodeId: '1:2' })).result.isError, true);
    async function fulfill(name, args, result, write = false) { const p = call(name, args); let job; for (let i = 0; i < 40; i++) {
        job = (await send('/poll', { sessionId: 'p', write })).body.job;
        if (job)
            break;
        await sleep(25);
    } assert.equal(job.tool, name); await send('/result', { sessionId: 'p', id: job.id, ok: true, result }); return (await p).result; }
    let r = await fulfill('get_selection', {}, { selection: [{ id: '1:2' }] });
    assert.deepEqual(JSON.parse(r.content[0].text).selection, [{ id: '1:2' }]);
    r = await fulfill('get_screenshot', { nodeId: '1:2' }, { nodeId: '1:2', image: 'aGVsbG8=' });
    assert.equal(r.content[1].type, 'image');
    r = await fulfill('download_assets', { nodeIds: ['1:2'] }, { files: [{ name: '../../bad', ext: 'svg', base64: 'aGVsbG8=' }] });
    const path = JSON.parse(r.content[0].text).files[0].path;
    assert.equal(await readFile(path, 'utf8'), 'hello');
    assert.ok(!path.includes('bad'));
    await rm(join(path, '..'), { recursive: true, force: true });
    await send('/poll', { sessionId: 'p', write: true });
    r = await fulfill('delete_node', { nodeId: '1:2' }, { deleted: '1:2' }, true);
    assert.equal(JSON.parse(r.content[0].text).deleted, '1:2');
    await send('/disconnect', { sessionId: 'p' });
    assert.equal((await call('get_selection')).result.isError, true);
}
finally {
    child.kill();
    await new Promise(r => { if (child.exitCode !== null || child.signalCode !== null)
        r();
    else
        child.once('exit', r); });
    await rm(dir, { recursive: true, force: true });
} });
