import type { DocumentInfo, PluginResponse } from './types.ts';
function $(id: 'connect' | 'disconnect'): HTMLButtonElement;
function $(id: 'token' | 'write'): HTMLInputElement;
function $(id: string): HTMLElement;
function $(id: string): HTMLElement { const el = document.getElementById(id); if (!el)
    throw Error('Missing UI element ' + id); return el; }
const endpoint = 'http://127.0.0.1:3055';
let session: string | null = null, token = '', connected = false, busy = false, documentInfo: DocumentInfo | null = null, requests = 0, generation = 0;
const status = (msg: string, good = false) => { $('status').textContent = msg; $('status').className = good ? 'good' : 'bad'; };
const post = (msg: Record<string, unknown>) => parent.postMessage({ pluginMessage: msg }, '*');
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function call(path: string, data: Record<string, unknown>, auth = token) { const r = await fetch(endpoint + path, { method: 'POST', headers: { Authorization: 'Bearer ' + auth, 'Content-Type': 'application/json' }, body: JSON.stringify(data), signal: AbortSignal.timeout(8000) }); const body = await r.json(); if (!r.ok)
    throw Error(body.error || r.statusText); return body; }
function display() { $('connect').disabled = connected || busy; $('disconnect').disabled = !connected; $('token').disabled = connected; $('write').disabled = !connected; $('count').textContent = String(requests); $('file').textContent = documentInfo?.name || '—'; $('selection').textContent = documentInfo?.selection?.map(n => n.name).join(', ') || 'No selection'; }
function permission() { post({ type: 'permissions', write: connected && $('write').checked }); }
async function disconnect() { const old = session, auth = token; generation++; connected = false; $('write').checked = false; permission(); display(); status('Disconnected'); if (old)
    try {
        await call('/disconnect', { sessionId: old }, auth);
    }
    catch { } session = null; token = ''; }
async function connect() { if (connected || busy)
    return; token = $('token').value.trim(); if (!/^[a-f0-9]{48}$/.test(token)) {
    status('Paste the 48-character pairing token.');
    return;
} const gen = ++generation; session = crypto.randomUUID?.() || String(Date.now()) + '-' + Math.random(); $('connect').disabled = true; try {
    await call('/connect', { sessionId: session, write: false, document: documentInfo });
    if (gen !== generation)
        return;
    connected = true;
    $('write').checked = false;
    permission();
    status('Connected · local only', true);
    display();
    void poll(gen);
}
catch (e) {
    status('Connection failed: ' + e.message);
    display();
} }
async function poll(gen) { while (connected && gen === generation) {
    try {
        const { job } = await call('/poll', { sessionId: session, write: $('write').checked, document: documentInfo, busy });
        if (gen !== generation)
            return;
        if (job) {
            busy = true;
            display();
            post({ type: 'job', ...job });
        }
        await sleep(busy ? 800 : 250);
    }
    catch (e) {
        if (gen !== generation)
            return;
        connected = false;
        $('write').checked = false;
        permission();
        status('Disconnected: ' + e.message);
        display();
        return;
    }
} }
window.addEventListener('message', async (event) => { if (event.source !== parent)
    return; const m = event.data?.pluginMessage as PluginResponse | undefined; if (!m)
    return; if (m.type === 'info') {
    documentInfo = m.document;
    display();
} if (m.type === 'result') {
    try {
        if (connected) {
            await call('/result', { sessionId: session, id: m.id, ok: m.ok, result: m.result, error: m.error });
            requests++;
        }
    }
    catch (e) {
        status('Result delivery failed: ' + e.message);
    }
    finally {
        busy = false;
        display();
    }
} });
$('connect').onclick = connect;
$('disconnect').onclick = disconnect;
$('write').onchange = () => { permission(); };
post({ type: 'info' });
display();
